# Propuesta: componente de memoria del agente Nova

**Fecha:** 2026-12-13 · **Estado:** fases 1 a 4 implementadas (rama `memoria-fase-1` del agente); falta medir con el modelo de producción. Los resúmenes los arma el código, no el modelo. La memoria vence a los 90 días (`MEMORY_RETENTION_DAYS`). Otro pedido solo se abre si el cliente lo pide («por separado», «dejemos eso para después»)
**Base:** la especificación «Conversation Memory Manager», contrastada con el agente actual (`larzekao9/Agente`, Python).

## 1. Objetivo

Que el agente sepa en todo momento **de qué se habla, qué se decidió, qué falta y qué pasó**, con cualquier modelo de IA.

## 2. Principios

1. **El código guarda el estado; el modelo solo interpreta.** Cambiar de modelo no cambia lo que se recuerda.
2. **Un solo dueño de la memoria.** Los especialistas la reciben y devuelven lo que pasó; no escriben en sus tablas.
3. **Lo comercial se verifica en el ARM.** La memoria nunca decide precios, stock, pedidos ni pagos.
4. **Ante dos candidatos, se pregunta.**
5. **Todo separado por negocio y cliente.**

## 3. Cómo encaja

### 3.1 El agente hoy

```mermaid
flowchart TD
    W["WhatsApp (Kapso) o simulador"] --> I["Entrada: firma, sin duplicados,<br/>junta mensajes seguidos"]
    I --> L["Turno único por conversación<br/>(si hay una persona atendiendo, calla)"]
    L --> P["Preparar: audio a texto, recuerdos del cliente,<br/>historial y fragmentos relacionados"]
    P --> G

    subgraph G["Grafo LangGraph (guarda su estado: carrito y acción pendiente)"]
        X["Filtro de entrada y modo de emergencia"] --> S["Supervisor:<br/>foto, reglas, flujo, pregunta abierta, modelo"]
        S --> E["Especialistas: atención, ventas, pagos,<br/>postventa, persona"]
        E --> R["Redactor"]
        R --> V["Revisión de salida"]
    end

    E <--> K["Caché"] <--> A["ARM: catálogo, pedidos, políticas"]
    V --> O["Guardar: recuerdos, traza, pase a persona,<br/>bandeja de salida"]
    O --> Y["Respuesta al cliente"]
    A -. "eventos firmados" .-> N["Avisos: limpia caché y notifica"]
    N --> O
    P <--> D[("PostgreSQL + pgvector")]
    O --> D
```

### 3.2 El agente con el componente de memoria

Lo marcado como **NUEVO** es lo único que se agrega; el resto queda igual.

```mermaid
flowchart TD
    W["WhatsApp (Kapso) o simulador"] --> I["Entrada"]
    I --> L["Turno único por conversación"]
    L --> C["NUEVO: memoria.cargar<br/>temas, decisiones, preguntas pendientes,<br/>resumen, recuerdos, historial y fragmentos"]
    C --> G

    subgraph G["Grafo LangGraph"]
        X["Filtro de entrada"] --> S["Supervisor"]
        S --> T["NUEVO: elegir el tema<br/>(código, vectores; si hay duda, preguntar)"]
        T --> E["Especialistas (los de hoy)"]
        E --> R["Redactor"]
        R --> V["Revisión de salida"]
    end

    E <--> K["Caché"] <--> A["ARM: la verdad comercial"]
    V --> M["NUEVO: memoria.guardar<br/>decisiones, preguntas, estado del tema, eventos"]
    M --> O["Bandeja de salida (misma transacción)"]
    O --> Y["Respuesta al cliente"]
    A -. "eventos firmados" .-> N["Avisos"]
    N --> M
    C <--> D[("PostgreSQL + pgvector")]
    M --> D
    D -. "NUEVO" .-> Q["Resúmenes, vencimiento, borrado y métricas"]
```

### 3.3 El módulo

`src/nova/memory/`, con dos entradas:

| Entrada | Qué hace | Dónde se llama |
|---|---|---|
| `cargar(turno)` | Reúne en un solo paquete lo que hoy se carga por partes, más temas, decisiones y preguntas | `turn_service`, antes del grafo |
| `guardar(turno, resultado)` | Registra decisiones, preguntas, estado del tema y eventos | `turn_service`, en la misma transacción que la bandeja de salida |

`guardar` no va dentro del grafo: el checkpointer confirma por su cuenta, así que un fallo posterior dejaría la memoria a medias. Los avisos del ARM (pago aprobado, pedido enviado) también pasan por `guardar` y actualizan el tema.

### 3.4 Qué pasa con el estado que hoy guarda el grafo

| Hoy en el grafo | Pasa a ser |
|---|---|
| `pending_cart` | Carrito del tema activo (`conversation_topics`) |
| `pending_cart.disambiguation`, `pending_action` | `pending_questions` |
| `last_products`, `seen_products`, `saved_interest`, `ancla` | Datos del tema |

Las tablas son la única fuente; el grafo las recibe al empezar el turno y devuelve los cambios.

## 4. Qué se reutiliza y qué se crea

| Pieza | Hoy | Propuesta |
|---|---|---|
| Historial | `inbox_messages`, `outbox_messages` | Igual |
| Búsqueda por sentido | `conversation_vectors` | Igual |
| Estado del grafo | checkpointer de LangGraph | Igual, sin duplicarlo |
| Turno único por conversación | bloqueo de turno | Igual |
| Temas | no existe | `conversation_topics` |
| Decisiones | solo el carrito vigente | `topic_decisions` |
| Preguntas pendientes | se deducen de la última respuesta | `pending_questions` |
| Eventos | repartidos (`turn_traces`, `audit_logs`) | `conversation_events`, solo se agrega |
| Resúmenes | tabla sin uso | `conversation_summaries`, en uso |
| Memoria del cliente | `customer_memories`, parcial | Completarla, con vencimiento y borrado |

No se usa el SQL de la especificación: repite tablas que ya existen con otra estructura.

## 5. Las piezas

### 5.1 Temas

Solo tienen tema los asuntos con **algo que continuar**: compra o cotización, devolución y envío. Preguntar el horario no crea un tema; queda como evento.

Cada tema tiene dos datos separados, porque un tema en pausa también puede estar esperando respuesta:

| `estado` | Significa |
|---|---|
| `activo` | Es lo que se está tratando (uno por conversación) |
| `en_pausa` | Se cambió de asunto y se puede retomar |
| `completado` | Se resolvió; no se reabre solo |
| `cancelado` | El cliente lo dejó; no se reabre sin que lo pida |

| `espera` | Significa |
|---|---|
| `nada` | Se puede avanzar |
| `cliente` | Hay una pregunta sin responder |
| `negocio` | Falta una persona o el ARM |

Cada tema guarda su propio carrito. Así se puede pausar «el televisor» y ver «la lavadora» sin mezclar.

**Cómo se reconoce un retorno:** primero por código (nombra un producto o pedido del tema), después por vectores (propone candidatos) y el modelo solo si queda duda. Con dos candidatos parecidos, se pregunta.

### 5.2 Decisiones

Cada cambio de producto, cantidad o entrega es una fila del tema: campo, valor anterior, valor nuevo, mensaje que lo originó y estado (`vigente`, `reemplazada`, `anulada`). Nada se borra.

Resuelve el fallo medido hoy: tras «mejor la de 4», el mensaje «no, finalmente la de 3» dejó la de 4. Con el registro, ventas puede reconocer «la de 3» como la opción reemplazada y restituirla. Registrar solo no alcanza: ventas tiene que leer el registro.

### 5.3 Preguntas pendientes

Tipo (`elegir_opcion`, `entrega`, `confirmar`, `direccion`), opciones ofrecidas, tema y estado (`abierta`, `respondida`, `vencida`, `reemplazada`). La respuesta se asocia a su pregunta aunque haya habido otro tema en medio.

### 5.4 Resúmenes

Al pausar o cerrar un tema se guarda un resumen **armado por código** a partir de las decisiones y preguntas. El modelo puede redactarlo mejor, pero nunca es la fuente de cifras.

### 5.5 Memoria del cliente

Preferencias estables (entrega, dirección, forma de trato), con origen y vencimiento. Lo que dice el cliente nunca vale para fijar precios. El cliente puede pedir que se borre: se eliminan recuerdos, resúmenes, fragmentos, temas, decisiones y preguntas.

### 5.6 Eventos y métricas

Eventos: `tema_abierto`, `tema_pausado`, `tema_retomado`, `decision`, `pregunta`, `respuesta`, `consulta_arm`, `pedido_creado`, `pase_a_persona`.

| Métrica | Qué dice |
|---|---|
| Retornos bien resueltos | Si retoma el tema correcto |
| Preguntas repetidas | Si olvida lo ya respondido |
| Aclaraciones pedidas | Si pregunta demasiado |
| Estado distinto al del ARM | Si la memoria se desalinea |
| Demora y tokens por turno | Costo del modelo |
| Consultas evitadas | Efecto de la caché |

Salen en `/ops/metrics` (clave `memoria`); más adelante, en el panel del ARM. «Retornos bien resueltos» solo se mide con `scripts/eval_memory.py`; «estado distinto al del ARM» todavía no se mide.

**Medición del 2026-12-13** (`scripts/eval_memory.py --repetir 3`, 51 turnos etiquetados): qwen3:8b y llama3.2 aciertan todos. Son casos escritos por nosotros: sirven para detectar retrocesos, no para prometer un porcentaje con clientes reales.

## 6. Preparado para otro modelo en producción

- El agente ya admite un proveedor en la nube para el chat.
- **Los vectores siguen en Ollama** (`bge-m3`): en producción hay que desplegarlo o elegir otro proveedor. Cambiarlo obliga a volver a calcular los vectores guardados.
- Un conjunto de conversaciones etiquetadas permite comparar modelos antes de cambiar.

## 7. Fases

| Fase | Contenido | Se acepta cuando |
|---|---|---|
| 1 | Un tema activo por conversación, decisiones, preguntas pendientes y eventos | El caso «de 3 → de 4 → de 3» queda bien y ningún cambio se pierde |
| 2 | Varios temas: pausar y retomar | «Televisor, horario, envío, volvamos al televisor» recupera carrito y pregunta; con dos candidatos, pregunta |
| 3 | Resúmenes, memoria del cliente, borrado y vencimiento | Un cliente que vuelve otro día es reconocido; el borrado no deja rastro |
| 4 | Métricas y conjunto de evaluación; prueba con el modelo de producción | Hay cifras comparables entre modelos |

Cada fase termina con pruebas sin modelo y una conversación en vivo.

**Obligatorio en todas:** cero mezcla entre negocios o clientes, cero productos descartados en un pedido confirmado y cero operaciones duplicadas por reintentos. Los porcentajes de acierto se fijan después de medir.

## 8. Riesgos

- **Dos fuentes de verdad** (grafo y tablas): el traslado del punto 3.4 debe hacerse completo en la fase 1; cada fila lleva versión.
- **Reintentos:** si un turno falla después de crear un pedido, la clave de idempotencia del ARM evita duplicarlo y `guardar` debe aceptar repetirse.
- **Más latencia:** cargar y guardar son consultas locales; no se agrega ninguna llamada al modelo en el camino normal.
- **Romper lo que funciona:** la fase 1 registra sin cambiar respuestas, salvo el cambio de opinión; las demás se activan por configuración.
- **Trabajo sin guardar:** hay muchos cambios del agente sin commit; conviene guardarlos antes de empezar.

## 9. Por decidir

1. Cuánto tiempo se conservan mensajes y recuerdos.
2. Si se permiten dos compras abiertas a la vez (propuesta: sí, como máximo tres temas en pausa).
3. Qué modelo se usará en producción.
