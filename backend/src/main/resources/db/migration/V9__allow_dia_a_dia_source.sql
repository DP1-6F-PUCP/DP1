-- Permitir el origen 'DIA_A_DIA' para pedidos y bloqueos creados en vivo en modo Día a Día.

ALTER TABLE orders DROP CONSTRAINT chk_orders_source;
ALTER TABLE orders ADD CONSTRAINT chk_orders_source CHECK (source IN ('OFFICIAL', 'MANUAL', 'DIA_A_DIA'));

ALTER TABLE street_blockages DROP CONSTRAINT chk_street_blockages_source;
ALTER TABLE street_blockages ADD CONSTRAINT chk_street_blockages_source CHECK (source IN ('OFFICIAL', 'MANUAL', 'DIA_A_DIA'));
