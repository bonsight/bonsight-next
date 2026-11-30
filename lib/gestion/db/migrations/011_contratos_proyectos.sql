-- Proyecto ↔ contrato (spec 3.3) y actividades con fecha de seguimiento pendiente.
ALTER TABLE proyectos   ADD COLUMN IF NOT EXISTS contrato_id bigint REFERENCES contratos(id);
ALTER TABLE contratos   ADD COLUMN IF NOT EXISTS notas text;
ALTER TABLE actividades ADD COLUMN IF NOT EXISTS actualizado_en timestamptz NOT NULL DEFAULT now();
