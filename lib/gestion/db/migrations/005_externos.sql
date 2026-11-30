-- Claves externas para fuentes que se sincronizan más de una vez (hoja de prospectos).
ALTER TABLE involucrados ADD COLUMN IF NOT EXISTS externo_id text UNIQUE;
ALTER TABLE actividades  ADD COLUMN IF NOT EXISTS externo_id text UNIQUE;
ALTER TABLE actividades  ADD COLUMN IF NOT EXISTS responsable_texto text;
ALTER TABLE clientes     ADD COLUMN IF NOT EXISTS responsable_texto text;
