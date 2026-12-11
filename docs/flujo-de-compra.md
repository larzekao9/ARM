# Flujo de compra de Nova + ARM (detallado)

Trazado del código al 2026-12-07 (rama `f1-api-arm`): `agente/src/nova/pipeline.ts`, `entrada.ts`, `tools/crear-pedido.ts`,
`arm/src/models/pedidos.ts`, `pagos.ts`, `cotizaciones.ts`, `entregas.ts`. Es lo que dice el código, no una corrida real.

## Reglas que mandan en todo el flujo
- Los montos los calcula el ARM; Nova solo manda `{productoId, cantidad}`.
- Solo una persona aprueba pagos, desde `/panel`. Nova no tiene herramienta para confirmar pagos.
- El pedido no se crea hasta que el cliente diga recojo o delivery (`entregaDicha`, calculado en código).
- El carrito lo arma el código con lo que escribió el cliente. Si algo es ambiguo, pregunta. PDF o fotos nunca arman el carrito.
- `tenantId` lo fija el servidor, nunca el modelo.

## Parte 1: del mensaje al pedido creado

```mermaid
flowchart TD
  A["1 · Cliente escribe<br/>«quiero 2 licuadoras Oster»"]:::cli
  B["2 · Entrada: procesarMensaje<br/>libera reservas vencidas · guarda nombre y dirección"]:::nova
  C["3 · Filtros por código (sin modelo)<br/>pase a humano · atajos · tema ajeno · «ya pagué»"]:::nova
  C2(["Mayoreo, reclamo, descuento, pedir persona<br/>→ tarea humana y Nova se calla"]):::nova
  D["4 · Contexto del turno<br/>catálogo + carrito + políticas + estado del pedido"]:::nova
  E["5 · Router y modelo<br/>especialista catálogo / pedido / seguimiento"]:::nova
  F["6 · Cliente confirma productos y recojo o delivery"]:::cli
  F2(["Si no dijo recojo o delivery: Nova pregunta"]):::nova
  G["7 · Herramienta crear_pedido<br/>stock · marca · id real · mayoreo · delivery habilitado"]:::nova
  H["8 · ARM crearPedido<br/>calcula montos · reserva stock · P-000X en pendiente_pago"]:::arm
  I["9 · Guardia de salida y respuesta<br/>resumen, total, cómo pagar, QR, plazo de reserva"]:::nova
  A --> B --> C --> D --> E --> F --> G --> H --> I
  C -.-> C2
  F -.-> F2
  classDef cli fill:#F1EFE8,stroke:#5F5E5A,color:#2C2C2A
  classDef nova fill:#EEEDFE,stroke:#534AB7,color:#26215C
  classDef arm fill:#E1F5EE,stroke:#0F6E56,color:#04342C
```

Detalle por paso:
1. Canal: chat web hoy, Kapso después.
2. Se libera el stock de pedidos sin pagar vencidos (24 h, 1 vez por minuto) y se guarda lo que el cliente dijo de su nombre y dirección.
3. Todo antes del modelo: pase a humano (mayoreo, descuento, reclamo, «quiero una persona»), atajos (horario, ubicación, formas de pago, saludo),
   plantilla para temas ajenos, y «ya pagué» sin imagen respondido según el estado real del pedido.
4. El código busca catálogo, carrito, políticas y estado del pedido. El carrito sale de lo que escribió el cliente.
5. El modelo solo redacta y llama herramientas; no calcula montos ni confirma pagos.
7. El carrito del código manda sobre la lista del modelo. Un cliente tiene un solo pedido sin pagar: repetir el mismo devuelve ese;
   pedir otro lo reemplaza y devuelve el stock del anterior.
9. La guardia bloquea «pago confirmado», montos o enlaces inventados, datos de otros y notas internas; rehace hasta 2 veces.

## Parte 2: pago y entrega

```mermaid
flowchart TD
  J["10 · Cliente envía comprobante (captura)"]:::cli
  K["11 · Nova lee la imagen con visión<br/>el modelo del chat nunca la ve"]:::nova
  L["12 · ARM registrarComprobante<br/>pago por_validar · valida monto, destinatario, fecha, operación · tarea validar_pago"]:::arm
  M["13 · Dueño aprueba en /panel<br/>pagado y confirmado"]:::per
  M2(["Rechaza: vuelve a pendiente_pago"]):::per
  J --> K --> L --> M
  M -.-> M2
  M --> R1 & D1

  subgraph Recojo
    R1["Preparando"]:::per --> R2["Listo para recoger"]:::per --> R3["Entregado"]:::per
  end
  subgraph Delivery
    D1["Nova pide ubicación y teléfono"]:::nova --> D2["Dueño cotiza el envío (empresa externa)"]:::per
    D2 --> D3["Cliente elige quién paga: directo o por la tienda"]:::cli
    D3 --> D4["Dueño: «Ya pedí el delivery»<br/>si paga la tienda: 2.º comprobante validado por persona"]:::per
    D4 --> D5["En camino"]:::per --> D6["Entregado"]:::per
  end
  classDef cli fill:#F1EFE8,stroke:#5F5E5A,color:#2C2C2A
  classDef nova fill:#EEEDFE,stroke:#534AB7,color:#26215C
  classDef arm fill:#E1F5EE,stroke:#0F6E56,color:#04342C
  classDef per fill:#FAEEDA,stroke:#854F0B,color:#412402
```

Notas:
- Recojo: el cliente pasa en el horario de la tienda y dice su número de pedido.
- Delivery: «en camino» solo se permite cuando el delivery ya fue pedido a la empresa y hay dirección.
- Cada cambio de estado emite un evento en `eventos_arm` (pago_aprobado, pedido_en_camino, etc.); el envío al cliente espera a Kapso (F4).

Leyenda: gris = cliente · violeta = Nova · verde = ARM · ámbar = persona (dueño).
