-- Cada pago guarda con cuánto quedó debiendo el cliente justo después de pagarlo
-- (para el comprobante y el aviso por Telegram). Los pagos anteriores quedan en NULL.
ALTER TABLE pagos ADD COLUMN saldo_centavos INTEGER;
ALTER TABLE pagos ADD COLUMN meses_pendientes INTEGER;
