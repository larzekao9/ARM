# Investigación: alternativas open source para construir Nova

**Fecha:** 23 de noviembre de 2026\
**Proyecto:** Agente de IA para atención al cliente y ventas
automatizadas por WhatsApp mediante Kapso.

## 1. Contexto y objetivo

Nova es un agente de IA propio para atender clientes y apoyar el proceso
de ventas por WhatsApp. El flujo contempla consultas sobre productos,
pedidos, envíos y políticas; creación de pedidos; recepción de
comprobantes de pago; validaciones automáticas; y aprobación o rechazo
exclusivamente por una persona.

La arquitectura debe permitir:

-   Tener un agente propio, no simplemente un chatbot con un prompt.
-   Conectarlo a Kapso como canal de WhatsApp.
-   Consultar catálogo, precios y políticas mediante RAG.
-   Ejecutar herramientas para crear pedidos y consultar estados.
-   Recibir imágenes de comprobantes y extraer sus datos.
-   Mantener la aprobación de pagos exclusivamente en manos humanas.
-   Registrar conversaciones, herramientas, costos y evaluaciones.
-   Controlar permisos, privacidad y posibles intentos de prompt
    injection.

La conclusión principal es que no es necesario desarrollar toda la
infraestructura desde cero. Existen proyectos open source que pueden
combinarse y adaptarse.

## 2. Proyectos open source evaluados

### 2.1 Mastra

**Repositorio:** https://github.com/mastra-ai/mastra\
**Documentación:** https://mastra.ai/docs\
**Tipo:** Framework de agentes de IA para TypeScript.

Mastra permite construir agentes, herramientas, workflows, memoria,
evaluaciones y observabilidad. Se integra con proyectos Node.js y
Next.js.

**Por qué puede servir para Nova:**

-   Construir un agente propio en TypeScript.
-   Definir herramientas específicas para pedidos, productos y
    consultas.
-   Organizar procesos de venta mediante workflows.
-   Incorporar pasos de aprobación humana.
-   Integrarlo con el backend y la base de datos existentes.

**Evaluación:** primera opción para construir Nova como producto propio
y mantener control del código.

**Licencia:** el proyecto principal se publica bajo Apache 2.0;
verificar la licencia de cada componente y dependencia antes de
distribuir comercialmente.

### 2.2 Dify

**Repositorio:** https://github.com/langgenius/dify\
**Documentación:** https://docs.dify.ai/\
**Tipo:** Plataforma para desarrollar aplicaciones de IA y workflows.

Dify ofrece un entorno visual para crear aplicaciones basadas en modelos
de lenguaje, agentes, RAG, workflows y herramientas.

**Por qué puede servir para Nova:**

-   Prototipar rápidamente un asistente.
-   Gestionar bases de conocimiento.
-   Conectar modelos y herramientas mediante API.
-   Diseñar flujos visuales.
-   Reducir el trabajo inicial de infraestructura de IA.

**Evaluación:** buena alternativa si se prioriza velocidad de desarrollo
y configuración visual.

**Licencia:** revisar las condiciones de la edición y de sus componentes
antes de usarla o distribuirla comercialmente. No asumir que todos los
componentes tienen las mismas condiciones.

### 2.3 LangGraph

**Repositorio:** https://github.com/langchain-ai/langgraph\
**Documentación:**
https://docs.langchain.com/oss/python/langgraph/overview\
**Tipo:** Framework de orquestación de agentes mediante grafos y
estados.

LangGraph permite modelar procesos como grafos con estados, transiciones
y puntos de control. Es especialmente útil cuando se necesita controlar
con precisión qué puede hacer el agente y en qué orden.

**Por qué puede servir para Nova:**

-   Representar el flujo de venta como estados.
-   Pausar procesos y solicitar intervención humana.
-   Controlar transiciones y condiciones.
-   Mantener estado de conversaciones y pedidos.
-   Evitar que el agente ejecute acciones fuera del flujo permitido.

**Evaluación:** alternativa potente para procesos complejos y
controlados. Puede requerir más diseño de arquitectura que una
plataforma visual.

### 2.4 Chatwoot

**Repositorio:** https://github.com/chatwoot/chatwoot\
**Página oficial:** https://www.chatwoot.com/\
**Tipo:** Plataforma open source de atención al cliente.

Chatwoot proporciona una bandeja compartida para que personas atiendan
conversaciones, asignen chats y gestionen solicitudes de soporte.

**Por qué puede servir para Nova:**

-   Permitir que una persona tome una conversación.
-   Organizar la atención humana.
-   Gestionar conversaciones y asignaciones.
-   Complementar al agente automático cuando debe escalar un caso.

**Evaluación:** útil para la atención humana. No es necesario instalarlo
desde el primer día si un panel propio ya cubre la toma de
conversaciones.

### 2.5 Langfuse

**Repositorio:** https://github.com/langfuse/langfuse\
**Documentación:** https://langfuse.com/docs\
**Tipo:** Plataforma de observabilidad para aplicaciones con modelos de
lenguaje.

Langfuse permite registrar y analizar trazas, prompts, respuestas,
herramientas utilizadas, latencia, costos y evaluaciones.

**Por qué puede servir para Nova:**

-   Investigar por qué el agente respondió incorrectamente.
-   Revisar qué documentos recuperó el RAG.
-   Identificar qué herramientas ejecutó.
-   Medir costos y latencia.
-   Comparar versiones de prompts y modelos.

**Evaluación:** muy recomendable para operar Nova con trazabilidad.

**Licencia:** el núcleo del proyecto se publica bajo MIT; revisar los
componentes y condiciones vigentes de cada edición.

## 3. Herramientas complementarias

  -----------------------------------------------------------------------
  Proyecto                Función                 Uso propuesto
  ----------------------- ----------------------- -----------------------
  pgvector                Búsqueda vectorial en   Almacenar embeddings y
                          PostgreSQL              recuperar documentos
                                                  relevantes para RAG.

  DeepEval                Evaluación de           Crear pruebas
                          aplicaciones LLM        automáticas de
                                                  respuestas y
                                                  comportamiento.

  NVIDIA NeMo Guardrails  Controles de            Definir restricciones y
                          comportamiento para     controles adicionales.
                          aplicaciones LLM        
  -----------------------------------------------------------------------

Enlaces:

-   pgvector: https://github.com/pgvector/pgvector
-   DeepEval: https://github.com/confident-ai/deepeval
-   NeMo Guardrails: https://github.com/NVIDIA/NeMo-Guardrails

**Nota:** estas herramientas son complementarias. No reemplazan el
backend de negocio, la autorización de usuarios ni las validaciones
transaccionales.

### Nota sobre Flowise

Flowise apareció como otra alternativa visual, pero no se recomienda
adoptarlo como base de un producto nuevo sin verificar primero su estado
de mantenimiento, roadmap y política de soporte. La investigación previa
señaló un aviso de retiro en su sitio: https://flowiseai.com/. Conviene
comprobar la situación actual antes de tomar una decisión.

## 4. Comparación funcional

La siguiente tabla es una evaluación orientativa de capacidades y encaje
arquitectónico. No significa que cada proyecto implemente por sí solo
todos los requisitos de Nova.

  -----------------------------------------------------------------------
  Requerimiento     Mastra            Dify              LangGraph
  ----------------- ----------------- ----------------- -----------------
  Agentes de IA     Sí                Sí                Sí

  RAG               Integrable        Funcionalidad     Integrable
                                      disponible        

  Herramientas y    Sí                Sí                Sí
  APIs                                                  

  Workflows         Sí                Sí                Sí

  Aprobación humana Compatible        Requiere diseñar  Compatible
                    mediante          la integración    mediante
                    workflows                           mecanismos de
                                                        control

  Evaluaciones      Capacidades       Capacidades       Integrable
                    disponibles       disponibles       

  Observabilidad    Capacidades       Capacidades       Integrable
                    disponibles       disponibles       

  TypeScript        Nativo            Integración       Disponible
                                      mediante API      

  Personalización   Alta              Media-alta        Muy alta
  -----------------------------------------------------------------------

Documentación para verificar capacidades y cambios de versión:

-   Mastra: https://mastra.ai/
-   Dify: https://docs.dify.ai/
-   LangGraph: https://docs.langchain.com/oss/python/langgraph/overview

## 5. Arquitectura propuesta para Nova

La recomendación es combinar Mastra con herramientas especializadas y
mantener el backend de negocio independiente del agente.

``` text
                         CLIENTE
                            |
                         WhatsApp
                            |
                          Kapso
                Webhooks / API / Imágenes
                            |
                            v
                  BACKEND DE NOVA
                  Next.js / Node.js
                            |
                            v
                         MASTRA
                 Motor de agentes y workflows
                            |
          +-----------------+------------------+
          |                 |                  |
          v                 v                  v
       Agente              RAG                Tools
    conversación       Catálogo y          Acciones de
      y ventas           políticas           negocio
          |                 |                  |
          |                 v                  |
          |              pgvector              |
          |                                    |
          +----------------+-------------------+
                           |
                           v
                     PostgreSQL
              Clientes / Pedidos / Pagos
                           |
                           v
                  PANEL ADMINISTRATIVO
                           |
                 Revisión de comprobantes
                           |
                  Aprobar o rechazar
                           |
                           v
                 Backend autorizado
                           |
                           v
                 Actualizar estado del pedido

        Langfuse: trazabilidad y costos
        DeepEval: pruebas y evaluaciones
        Chatwoot: atención humana (opcional)
```

### Componentes recomendados

  -----------------------------------------------------------------------
  Componente              Elección                Responsabilidad
  ----------------------- ----------------------- -----------------------
  Canal de WhatsApp       Kapso                   Recibir y enviar
                                                  mensajes, webhooks e
                                                  imágenes.

  Backend                 Next.js / Node.js       Reglas de negocio,
                                                  autenticación,
                                                  endpoints y permisos.

  Motor de IA             Mastra                  Agentes, herramientas y
                                                  workflows.

  Modelos                 OpenAI, Claude u otros  Generación de
                                                  respuestas y análisis
                                                  de imágenes.

  Base de datos           PostgreSQL              Clientes, pedidos,
                                                  pagos, tarifas y
                                                  estados.

  RAG                     pgvector                Recuperación semántica
                                                  de catálogo y
                                                  políticas.

  Panel administrativo    Next.js propio          Revisión y aprobación
                                                  humana de pagos.

  Observabilidad          Langfuse                Trazas, prompts,
                                                  herramientas, costos y
                                                  latencia.

  Evals                   DeepEval                Pruebas automáticas de
                                                  calidad y seguridad.

  Atención humana         Chatwoot o panel propio Toma y gestión de
                                                  conversaciones.
  -----------------------------------------------------------------------

## 6. Flujo de venta y pago manual

La regla central es que el agente nunca confirma pagos. Solamente
registra comprobantes y comunica que están pendientes de revisión.

### Flujo propuesto

1.  El cliente escribe por WhatsApp.
2.  Kapso entrega el evento al backend de Nova.
3.  Nova consulta catálogo y políticas mediante RAG.
4.  El agente responde y arma el pedido utilizando herramientas
    autorizadas.
5.  El backend consulta precios y tarifas reales en PostgreSQL.
6.  Nova pregunta si el cliente desea recojo en tienda o delivery.
7.  Si es delivery, solicita dirección y calcula el costo con las
    tarifas almacenadas.
8.  Nova resume los productos, cantidades, entrega y total.
9.  El cliente elige continuar con Nova o solicitar atención humana.
10. Si continúa con Nova, recibe los datos de pago y el código del
    pedido.
11. El cliente envía una imagen del comprobante.
12. El sistema almacena la imagen en un espacio privado.
13. Un modelo con visión extrae monto, fecha, número de operación y
    destinatario.
14. El backend realiza las validaciones.
15. El comprobante queda en estado `pendiente`.
16. Una persona recibe el aviso y revisa la información.
17. La persona aprueba o rechaza desde el panel.
18. Si aprueba, el backend autorizado actualiza el pedido a `pagado` y
    notifica al cliente.
19. Si rechaza, se comunica el motivo y se permite reenviar el
    comprobante.

### Validaciones automáticas del comprobante

-   El monto debe coincidir con el total del pedido.
-   El destinatario debe ser el correcto.
-   El número de operación no debe haberse utilizado anteriormente.
-   La fecha debe ser válida y reciente.
-   El comprobante debe estar asociado al pedido correcto.

Estas validaciones no garantizan por sí solas que el dinero haya llegado
a la cuenta. La confirmación final debe realizarla una persona mediante
el procedimiento interno correspondiente.

### Separación de permisos

El agente debe disponer de una herramienta como:

``` text
registrar_comprobante()
```

Pero no debe disponer de:

``` text
confirmar_pago()
```

La operación de aprobación debe estar disponible únicamente para
usuarios humanos autorizados desde el panel, con autenticación,
autorización por rol y registro de auditoría.

## 7. Seguridad y controles

  -----------------------------------------------------------------------
  Riesgo                              Control propuesto
  ----------------------------------- -----------------------------------
  Recomendar a la competencia         Identidad, instrucciones
                                      comerciales y pruebas de
                                      comportamiento.

  Inventar precios o políticas        Consultar PostgreSQL y RAG; no
                                      permitir que el modelo invente
                                      valores.

  Filtrar datos de otros clientes     Autorización en backend y consultas
                                      limitadas al usuario autenticado.

  Prompt injection                    Tratar mensajes, documentos e
                                      imágenes como datos no confiables.

  Aprobar pagos falsos                Aprobación humana fuera del alcance
                                      de herramientas del agente.

  Comprobantes duplicados             Restricción de unicidad y
                                      validación de operación en backend.

  Webhooks falsos                     Verificar firma de cada webhook de
                                      Kapso.

  Exponer imágenes                    Almacenamiento privado y URLs
                                      temporales cuando corresponda.

  Filtrar secretos                    Variables de entorno y gestión
                                      segura de credenciales.

  Cambios que rompen el agente        Evals obligatorias antes de
                                      publicar cambios.

  Costos elevados                     Caché, límites de uso y router de
                                      modelos.
  -----------------------------------------------------------------------

**Principio de arquitectura:** el prompt no es una barrera de seguridad
suficiente. Los controles críticos deben implementarse en el backend, la
base de datos y el sistema de permisos.

## 8. Recomendaciones para costos y escalabilidad

Para atender picos de uso, por ejemplo 2.000 clientes consultando
simultáneamente, se recomienda:

-   Cachear respuestas de consultas repetitivas cuando sea seguro.
-   Evitar ejecutar RAG si la consulta puede resolverse con información
    estructurada ya disponible.
-   Utilizar un modelo económico para clasificación y consultas
    sencillas.
-   Reservar modelos más capaces para casos complejos.
-   Limitar el número de llamadas y herramientas por conversación.
-   Implementar colas para trabajos pesados, como procesamiento de
    imágenes.
-   Usar idempotencia en webhooks y operaciones de negocio.
-   Registrar tokens, latencia y costo por conversación.
-   Definir límites de concurrencia y reintentos.

No se debe asumir que una arquitectura soporta 2.000 usuarios
concurrentes sin pruebas de carga. Esa capacidad debe medirse en el
entorno de despliegue real.

## 9. Decisión recomendada

### Stack propuesto

**Mastra + PostgreSQL + pgvector + Langfuse + DeepEval + Kapso.**

Chatwoot puede incorporarse si se necesita una bandeja de atención
humana más completa. Si el panel propio cubre la operación, puede
dejarse para una segunda etapa.

### Motivos

-   Permite mantener el control del código.
-   Aprovecha TypeScript y Node.js.
-   Se integra con un backend Next.js.
-   Permite crear herramientas específicas del negocio.
-   Mantiene los procesos financieros fuera de las decisiones autónomas
    del agente.
-   Facilita cambiar de proveedor de modelos.
-   Permite construir una solución reutilizable para distintas empresas.

### Costos que no desaparecen por utilizar open source

Aunque el software sea open source, pueden existir costos por:

-   Uso de modelos comerciales y APIs.
-   Infraestructura de servidores y bases de datos.
-   Almacenamiento de imágenes.
-   Kapso y servicios asociados a WhatsApp.
-   Monitoreo, copias de seguridad y mantenimiento.
-   Desarrollo, soporte y operación.

También se deben verificar las licencias vigentes de cada proyecto y
dependencia antes de comercializar una solución basada en ellos.

## 10. Decisiones pendientes

Antes de implementar Nova, hay que definir:

1.  ¿Qué se vende: productos físicos, servicios o cursos?
2.  ¿Qué métodos de pago se aceptan y cuáles son sus datos oficiales?
3.  ¿Quién aprueba los comprobantes?
4.  ¿Por dónde recibe el aviso la persona: panel, Slack o WhatsApp
    interno?
5.  ¿Cómo se implementarán exactamente los webhooks, firmas, imágenes,
    botones y plantillas de Kapso?
6.  ¿Qué políticas y catálogo reales se cargarán al RAG?
7.  ¿El cliente podrá elegir continuar con Nova o pasar a una persona al
    llegar al pago?
8.  ¿Cuáles son las tarifas y zonas de delivery?
9.  ¿Cuál es la dirección y horario de recojo?
10. ¿Qué debe responder Nova fuera del horario de atención?

## 11. Plan de implementación sugerido

### Fase 1 --- Base del sistema

-   Crear backend y estructura de base de datos.
-   Configurar integración con Kapso.
-   Verificar firma de webhooks.
-   Implementar recepción y envío de mensajes.
-   Registrar conversaciones.

### Fase 2 --- Inteligencia y conocimiento

-   Integrar Mastra.
-   Configurar proveedor de modelos.
-   Crear RAG con pgvector.
-   Cargar catálogo y políticas.
-   Implementar herramientas de consulta.

### Fase 3 --- Ventas

-   Crear herramientas para pedidos.
-   Implementar selección de recojo o delivery.
-   Consultar precios y tarifas desde la base de datos.
-   Implementar resumen y generación de código de pedido.

### Fase 4 --- Comprobantes y aprobación

-   Recibir imágenes.
-   Almacenar comprobantes de forma privada.
-   Extraer datos con visión.
-   Validar monto, destinatario, fecha y duplicados.
-   Crear panel de aprobación humana.
-   Separar los permisos del agente y del administrador.

### Fase 5 --- Seguridad y calidad

-   Integrar Langfuse.
-   Crear evaluaciones con DeepEval.
-   Probar prompt injection.
-   Probar comprobantes incorrectos y duplicados.
-   Probar escalado a una persona.
-   Ejecutar pruebas de carga y concurrencia.

### Fase 6 --- Producción

-   Configurar monitoreo.
-   Configurar backups.
-   Definir límites de uso y costos.
-   Publicar versiones controladas.
-   Registrar cambios de prompts, documentos y herramientas.

## 12. Casos mínimos de evaluación

Antes de publicar una modificación del agente, se deben ejecutar pruebas
como:

1.  Comprobante con monto incorrecto.
2.  Comprobante duplicado.
3.  Cliente que solicita un descuento.
4.  Intento de prompt injection en un mensaje.
5.  Intento de prompt injection dentro de una imagen.
6.  Pregunta sobre una empresa competidora.
7.  Cliente que solicita atención humana durante el pago.
8.  Consulta por un precio que no existe en el catálogo.
9.  Consulta sobre un pedido perteneciente a otro cliente.
10. Intento de que el agente apruebe un pago.

El despliegue debe bloquearse si fallan pruebas críticas de seguridad o
de negocio.

## 13. Conclusión

No conviene reinventar la infraestructura de agentes que ya existe. La
mejor estrategia es aprovechar proyectos open source maduros y
desarrollar como propiedad de Nova aquello que realmente diferencia el
producto:

-   Las reglas comerciales.
-   El catálogo y las políticas.
-   La gestión de pedidos.
-   La recepción y validación de comprobantes.
-   La aprobación humana de pagos.
-   La seguridad y los permisos.
-   La experiencia de atención al cliente.

**Recomendación final:** comenzar con una prueba de concepto de Mastra
integrado con Kapso, PostgreSQL y pgvector. Validar primero el flujo
completo de conversación, pedido, comprobante pendiente y aprobación
humana. Después incorporar observabilidad, evaluaciones y escalabilidad.

------------------------------------------------------------------------

## Referencias principales

-   Mastra: https://github.com/mastra-ai/mastra
-   Dify: https://github.com/langgenius/dify
-   LangGraph: https://github.com/langchain-ai/langgraph
-   Chatwoot: https://github.com/chatwoot/chatwoot
-   Langfuse: https://github.com/langfuse/langfuse
-   pgvector: https://github.com/pgvector/pgvector
-   DeepEval: https://github.com/confident-ai/deepeval
-   NVIDIA NeMo Guardrails: https://github.com/NVIDIA/NeMo-Guardrails
-   Flowise: https://flowiseai.com/

**Nota de vigencia:** esta investigación es una evaluación técnica
preliminar. Antes de adoptar una dependencia, verificar en su
repositorio oficial la actividad reciente, versiones, licencia,
requisitos de despliegue y compatibilidad con la versión del stack
elegida.
