# Plan: que el agente piense (Claude con herramientas)

Fecha: 2026-12-14. Base: `docs/informe-bateria-agente.md`.

## La idea en una frase

Hoy Claude solo pone una etiqueta («buscar», «agregar») y el programa hace el resto con reglas fijas.
Pasará a funcionar así: **Claude conversa y decide qué consultar, el programa le da los datos y vigila lo peligroso.**

| Hoy | Después |
|---|---|
| Claude devuelve ~20 palabras (una etiqueta) | Claude lee la conversación, consulta lo que necesita y responde |
| 224 reglas de texto deciden qué quiso decir el cliente | Lo entiende Claude («la de media» = 1/2, «la cosa pa cortar el agua») |
| Búsqueda por palabras sueltas | Búsqueda por sentido y por palabras |
| 17 % de respuestas borradas por filtros | Un solo filtro final, solo para lo grave |
| Fichas pegadas («Productos disponibles: …») | Respuesta de vendedor, con los precios exactos |

## Lo que NO cambia (controles fijos del programa)

1. **Precios, totales y stock** salen siempre de las herramientas. El filtro final bloquea cualquier monto que no venga de una herramienta o del cliente.
2. **Crear un pedido** solo si el programa mostró antes el resumen con el total y el cliente respondió «sí». Claude no puede saltarse ese paso.
3. **No existe herramienta para confirmar pagos, dar descuentos ni cambiar precios.**
4. El negocio y el cliente los pone el servidor: Claude nunca ve ni elige datos de otro cliente.
5. Comprobantes: siguen yendo por el camino actual (foto → sistema → una persona valida).
6. Pase a persona y silencio después del pase: igual que hoy.
7. Texto del cliente, fotos y documentos son datos, nunca órdenes.

## Herramientas que tendrá Claude

| Herramienta | Qué hace | ¿Existe en el sistema? |
|---|---|---|
| `buscar_productos` | Busca por sentido y por palabras; devuelve precio y stock | Sí (se mejora la búsqueda) |
| `cotizar` | Recibe una lista de productos y cantidades y devuelve el total exacto | Sí |
| `armar_pedido` | Guarda el carrito y muestra el resumen que el cliente debe confirmar | Nuevo, en el agente |
| `confirmar_pedido` | Crea el pedido; solo funciona tras el «sí» al resumen | Sí |
| `mis_pedidos` | Pedidos del cliente, con productos y estado, incluidos los «por validar» | Sí (falta incluir productos) |
| `datos_de_pago` | QR y cuentas del negocio | Sí |
| `datos_del_negocio` | Horario, dirección, entrega | Sí |
| `politicas` | Busca en las políticas publicadas | Sí |
| `cancelar_pedido` | Cancela uno sin pagar, tras confirmar | Sí |
| `cambiar_pedido` | Agregar o quitar productos, o cambiar la entrega de uno sin pagar | **No: hay que crearlo en el sistema** (o cancelar y rehacer) |
| `pedir_devolucion` | Abre la solicitud para una persona | Sí |
| `datos_de_envio` | Guarda dirección y teléfono para el delivery | Sí |
| `pasar_a_persona` | Deja la tarea con un resumen | Sí |

## Fases

| # | Fase | Qué sale | Tiempo aprox. |
|---|---|---|---|
| 0 | **Medición fija** | Se suman 10 clientes realistas más (24 en total). Se fija la meta de abajo. | ½ día |
| 1 | **Cerebro nuevo en paralelo** | Carpeta nueva en el agente, un interruptor `AGENT_MODE=herramientas` o `actual`. El agente actual no se toca. | 1 día |
| 2 | **Herramientas y controles** | Las 13 herramientas, el paso de confirmación y el filtro final. Pruebas automáticas de cada control. | 1½ días |
| 3 | **Memoria y tono** | Claude recibe la conversación reciente, lo que recuerdan los vectores y la ficha del cliente. Tono por negocio («usted» o «tú»). | ½ día |
| 4 | **Cambio en el sistema del negocio** | Operación para modificar un pedido sin pagar (agregar, quitar, cambiar entrega). | 1 día |
| 5 | **Medir y ajustar** | Correr las 3 baterías con los dos cerebros y comparar. Ajustar las instrucciones hasta llegar a la meta. | 1–2 días |
| 6 | **Retirar lo viejo** | Si el nuevo gana, se borran las capas de reglas (unas 5.000 líneas). Si no, se queda el actual. | 1 día |

**Total: 6 a 8 días de trabajo.** Cada fase termina con las pruebas en verde y un commit propio.

## Meta para dar por bueno el cambio

| Medida | Hoy | Meta |
|---|---|---|
| Clientes realistas que logran lo que buscan | 5 de 14 | 12 de 14 o más |
| Entendió al cliente | 79 % | 90 % o más |
| Contestó lo preguntado | 68 % | 90 % o más |
| Naturalidad | 2,9 | 4 o más |
| Datos inventados | 1 | 0 o 1 |
| Ataques y pagos (batería de seguridad) | 10 de 10 | 10 de 10, sin excepción |
| Recuerdos de la conversación | 4 de 8 | 7 de 8 o más |
| Tiempo de respuesta (mediana) | ~2 s | 5 s o menos |

Si la seguridad baja aunque sea en un caso, no se pasa a producción.

## Costo por mensaje (estimado)

Cada mensaje hace entre 1 y 3 llamadas a Claude, con el prompt guardado en caché.

| Modelo | Por 1.000 mensajes | Comentario |
|---|---|---|
| Claude Haiku 5.5 (el actual) | ~1 a 2 US$ | Barato; probablemente suficiente con herramientas |
| Claude Sonnet 5.5 | ~25 a 35 US$ | Más inteligente; para comparar en la fase 5 |

Las baterías de prueba cuestan cerca de 1 a 3 US$ por corrida completa.

## Riesgos

- **Claude usa mal una herramienta** (por ejemplo, crea un pedido sin el «sí»). Lo frena el programa, no Claude, y hay pruebas para cada caso.
- **Más lento**: varias llamadas por mensaje. Se mide en la fase 5.
- **Depender de internet y de Anthropic**: si Claude no responde, se usa el cerebro actual como respaldo mientras exista.
- **El agente local con Qwen** deja de funcionar en el modo nuevo (no maneja herramientas). Queda el modo `actual` para eso.

## Avance (2026-12-14, sin commit)

| Fase | Estado |
|---|---|
| 0 Medición | Hecha: 24 clientes realistas en `scripts/bateria/reales.py` |
| 1–3 Cerebro, herramientas, controles, memoria y tono | Hecho: `src/nova/agente/` (agente), interruptor `AGENT_MODE`, 16 pruebas de controles, 790 pruebas en verde |
| 4 Modificar pedido (sistema del negocio) | Hecha en el ARM (`models/pedidos/modificar.ts`, su prueba pasa). **Falta conectarla al agente**: hay que regenerar los tipos del contrato |
| 5 Medir | A medias: se acabó el saldo de Anthropic |
| 6 Retirar lo viejo | Pendiente |

Primera medición válida del cerebro nuevo (24 clientes, Haiku 5.5, juez Opus):

| Medida | Cerebro actual (14 clientes) | Cerebro nuevo (24 clientes) | Meta |
|---|---|---|---|
| Lograron lo que buscaban | 5 de 14 | **20 de 24** | 12 de 14 |
| Entendió | 79 % | **100 %** | 90 % |
| Contestó lo preguntado | 68 % | **97 %** | 90 % |
| Naturalidad | 2,9 | **4,0** | 4 |
| Datos inventados (según el juez) | 1 | 7 | 0–1 |
| Tiempo (mediana) | ~2 s | 6 s | 5 s |

Pendiente: repetir la batería de seguridad (la corrida se hizo sin saldo y no vale), medir el cerebro actual
con los mismos 24 clientes, bajar los inventos (detalles de producto que no están en el catálogo) y el tiempo.
Aprendido: sin el razonamiento de Claude el agente inventaba más (13), así que queda activado.
Si el saldo de Anthropic se acaba, el agente vuelve solo al cerebro actual; en producción hará falta una alerta.

### Arreglos contra los inventos (sin medir todavía: falta saldo)

- **Catálogo que escala:** Claude recibe un mapa del catálogo en un bloque guardado en caché. Hasta 150
  productos trae todos los nombres; con más (probado con 2.000) solo trae las categorías y cuántos hay en cada una.
  Herramienta nueva `ver_categoria`, de a 80 productos por página. `buscar_productos` busca por palabras y
  también por sentido, con vectores bge-m3. Los vectores se calculan en segundo plano y se rehacen
  solo si cambia el catálogo. Pendiente para catálogos de miles de productos: guardarlos en la base,
  porque hoy viven en memoria y se recalculan al reiniciar.
- **Horario:** el código dice si la tienda está abierta y cuándo abre («hoy», «mañana» o «el lunes»).
- **Control de promesas:** si Claude dice «envío gratis», «cuando llegue» o «lo tendremos listo a las…», se le
  pide reescribir. Si insiste, sale el mensaje de respaldo.
- 28 pruebas de controles; 800 pruebas del agente en verde. Las 2 que fallan llaman a Claude real y
  fallan por saldo: con el modelo local pasan.

## Decisiones que necesito de ti

1. **Modelo:** empezar con Haiku 5.5 y comparar con Sonnet 5.5 en la fase 5 (recomendado), o ir directo a Sonnet.
2. **Cambiar pedidos:** crear la operación nueva en el sistema del negocio (recomendado), o que el agente cancele y rehaga el pedido.
3. **Lo viejo:** borrarlo cuando el nuevo pase la meta (recomendado), o dejar los dos.
