-- Una factura (y un costo) puede repartirse entre varios proyectos, cada uno con su parte del monto.
CREATE TABLE IF NOT EXISTS factura_proyectos (
  factura_id  bigint NOT NULL REFERENCES facturas(id) ON DELETE CASCADE,
  proyecto_id bigint NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
  monto       bigint NOT NULL CHECK (monto >= 0),   -- en la moneda de la factura
  PRIMARY KEY (factura_id, proyecto_id)
);
CREATE TABLE IF NOT EXISTS movimiento_proyectos (
  movimiento_id bigint NOT NULL REFERENCES movimientos(id) ON DELETE CASCADE,
  proyecto_id   bigint NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
  monto         bigint NOT NULL CHECK (monto >= 0), -- USD
  PRIMARY KEY (movimiento_id, proyecto_id)
);
-- De dónde viene la asignación (manual · notion · kai): la sincronización con Kai solo reescribe las suyas.
ALTER TABLE asignaciones ADD COLUMN IF NOT EXISTS fuente text NOT NULL DEFAULT 'manual';
UPDATE asignaciones SET fuente = 'notion' WHERE fuente = 'manual' AND proyecto_id IN (SELECT id FROM proyectos WHERE fuente = 'notion');
