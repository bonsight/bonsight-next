-- Detalle de líneas de cada factura (viene de Wave) y reparto sugerido vs confirmado.
ALTER TABLE facturas          ADD COLUMN IF NOT EXISTS items jsonb;
ALTER TABLE factura_proyectos ADD COLUMN IF NOT EXISTS confirmado boolean NOT NULL DEFAULT false;
ALTER TABLE movimiento_proyectos ADD COLUMN IF NOT EXISTS confirmado boolean NOT NULL DEFAULT false;
-- Alias para reconocer el proyecto en textos (líneas de factura, descripciones): «El Dorado», «Area TI».
ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS alias text[] NOT NULL DEFAULT '{}';
