-- Nombres alternativos de un cliente (cómo aparece en la hoja de prospectos, en el banco, etc.).
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS alias text[] NOT NULL DEFAULT '{}';
UPDATE clientes SET alias = array_append(alias, 'JUSTGO CHILE') WHERE codigo = 'CLI-0009' AND NOT ('JUSTGO CHILE' = ANY(alias));
UPDATE clientes SET alias = array_append(alias, 'GETJUSTO') WHERE codigo = 'CLI-0014' AND NOT ('GETJUSTO' = ANY(alias));
