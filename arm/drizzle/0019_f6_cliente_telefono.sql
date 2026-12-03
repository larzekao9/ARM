-- El cliente que entra por el chat se registra con nombre y teléfono (el teléfono también va en su resource_id).

ALTER TABLE "clientes" ADD COLUMN "telefono" text;
