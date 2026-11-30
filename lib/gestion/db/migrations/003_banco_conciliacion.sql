-- Conciliación: varios movimientos pueden salir de una misma línea del banco (un depósito que paga
-- tres cobros de Wave). Y lo que propone una regla queda como SUGERENCIA hasta que la persona
-- confirma (categoria_id sigue NULL → bandeja «Por clasificar»).
ALTER TABLE movimientos ADD COLUMN IF NOT EXISTS banco_linea_id bigint REFERENCES banco_lineas(id);
ALTER TABLE movimientos ADD COLUMN IF NOT EXISTS categoria_sugerida text REFERENCES categorias(id);
ALTER TABLE movimientos ADD COLUMN IF NOT EXISTS regla_id bigint REFERENCES reglas_clasificacion(id);
CREATE INDEX IF NOT EXISTS movimientos_banco_linea_idx ON movimientos (banco_linea_id);
