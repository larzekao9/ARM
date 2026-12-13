# Plan: tienda web y enlaces del agente

Estado: **propuesta, sin implementar** (2026-12-13).

## 1. Qué queremos

Una página web pública por negocio, **solo para mirar**, con sus productos. Cuando el cliente pregunta algo en WhatsApp,
el agente responde y añade el enlace exacto (tienda, categoría o producto). WhatsApp muestra la miniatura con la foto.
Desde la página, el botón «Pedir por WhatsApp» devuelve al cliente al chat con el código del producto ya escrito.

```
WhatsApp ──► el agente responde + enlace ──► tienda web ──► «Pedir por WhatsApp» ──► WhatsApp: "Quiero el TAL-001"
```

No entra en este plan: cuenta de cliente, carrito, pago en la web ni pedido creado desde la web.
El pedido y el pago siguen en el chat, y el pago lo sigue validando una persona.

## 2. Lo que ve el cliente

| Pregunta en el chat | Enlace | Miniatura |
|---|---|---|
| «¿qué venden?» | `/tienda/<negocio>` | foto del primer producto con foto |
| «¿tienen bisagras?» | `/tienda/<negocio>/c/<categoria>` | foto de un producto de la categoría |
| «¿cuánto el taladro?» | `/tienda/<negocio>/p/<codigo>` | foto del producto |

Diseño (primero para celular):

- Nombre del negocio, buscador y categorías como botones.
- Cuadrícula de dos columnas: foto grande, nombre, precio y «Disponible» o «Agotado».
- Ficha del producto: fotos, descripción, atributos, precio y un solo botón principal.
- Pie con horario, dirección y enlace al mapa (salen de Configuración).

## 3. Reglas

1. Solo productos `activo = true` y `visible_clientes = true`.
2. Nunca se muestra la cantidad exacta de stock, ni datos de clientes, pedidos o cuentas.
3. El enlace lo arma el sistema (ARM + código del agente), nunca el modelo.
4. Solo se sirven fotos registradas como foto de producto (ya lo hace `/api/publico/fotos/...`).
5. La tienda se puede apagar: apagada, todas sus páginas responden 404.
6. El enlace usa un nombre legible elegido por el negocio, no el `tenant_id`.

## 4. Etapas

### Etapa 1: la tienda web (ARM)

Base de datos (una migración en `arm/drizzle`):

- `negocios.tienda_slug` (texto, único, nulo), `negocios.tienda_activa` (booleano, `false`).
- Número de WhatsApp público en `config.tienda.whatsapp`.

Código:

- `models/tienda.ts`: lecturas públicas (negocio por slug, categorías, productos visibles, producto). Devuelve solo los campos públicos.
- `controllers/tienda.ts` y `views/tienda/`: las páginas no tocan la base (regla de `prueba:modulos`).
- Rutas `app/tienda/[negocio]/`, `.../c/[categoria]` y `.../p/[producto]`, cada una con `generateMetadata` (título, descripción, `og:image`).
- Configuración: bloque «Tienda web» (encender, nombre del enlace, WhatsApp, copiar enlace).

Hecho cuando:

- Con la tienda encendida, las tres páginas abren sin iniciar sesión y se ven bien a 375 px de ancho.
- Un producto oculto o dado de baja no aparece ni abre por enlace directo.
- Un negocio no puede ver productos de otro cambiando la dirección.
- `prueba:tienda` cubre lo anterior y entra en `npm run pruebas`.

### Etapa 2: los enlaces en el agente (ARM y repositorio del agente)

El agente rechaza campos desconocidos (`extra="forbid"`), así que el orden importa:

1. Agente: aceptar los campos nuevos como **opcionales** y desplegar.
2. ARM: añadir `enlace` a cada producto y `enlaceTienda` a la información del negocio en `packages/contrato`, y regenerar el JSON Schema.
   Los enlaces solo se envían si la tienda está encendida.
3. Agente: el código (no el modelo) añade el enlace al final de la respuesta según lo que devolvió la herramienta:
   un producto, el enlace del producto; varios de una categoría, el de la categoría; pregunta general, el de la tienda.
4. Agente: revisar que el verificador de salida permita solo enlaces que vengan del ARM en ese turno.
5. Agente: entender el mensaje «Quiero el TAL-001» y seguir el flujo de pedido normal.

Hecho cuando: en una conversación de prueba, cada una de las tres preguntas de la tabla trae el enlace correcto, y con la tienda apagada no se envía ninguno.

### Etapa 3: publicar en internet

- Desplegar el ARM con dirección pública y `https`; sin eso el enlace no abre en el celular del cliente ni sale la miniatura.
- Variable `ARM_URL_PUBLICA` para construir los enlaces (añadirla a `.env.example` sin valor).
- Las fotos hoy están en disco local: moverlas a un almacenamiento que sobreviva al despliegue.
- Base de datos en la nube y `npm run db:migrate`.

Hecho cuando: desde un celular, el mensaje de WhatsApp muestra la miniatura y la página abre.

## 5. Riesgos

| Riesgo | Qué hacer |
|---|---|
| Productos sin foto: la tienda se ve vacía | Mostrar un marcador y avisar en el panel cuántos faltan |
| Los competidores ven los precios | La tienda se puede apagar; decidir si se oculta de buscadores (`noindex`) |
| Mucho tráfico o robots | Caché de las páginas y límite de peticiones al desplegar |
| La miniatura queda desactualizada | WhatsApp la guarda en caché; el precio válido es el de la página |

## 6. Decisiones pendientes

1. ¿Se muestran los precios, o algún negocio prefiere «consultar»?
2. ¿Los productos agotados se muestran o se ocultan?
3. ¿La tienda aparece en Google o solo se abre con el enlace?
4. ¿Dónde se despliega (por ejemplo Vercel) y con qué dominio?

Propuesta por defecto: mostrar precios, mostrar agotados marcados, `noindex` al principio.

## 7. Más adelante

Elegir varios productos y mandarlos en un solo mensaje de WhatsApp; logo y color del negocio; contar visitas por producto.
