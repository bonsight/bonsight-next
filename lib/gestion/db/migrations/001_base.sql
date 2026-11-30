-- Kai Gestión · base transversal: usuarios, roles, auditoría, códigos legibles, líneas de negocio.
-- Los maestros y finanzas vienen en migraciones siguientes (después de las pruebas con Wave,
-- el extracto de BofA y el respaldo de Notion).

CREATE TABLE IF NOT EXISTS roles (
  id          text PRIMARY KEY,                -- founder · comercial · lider · contador
  nombre      text NOT NULL,
  activo      boolean NOT NULL DEFAULT false   -- Fase 1: solo founder activo
);

INSERT INTO roles (id, nombre, activo) VALUES
  ('founder',   'Founder',             true),
  ('comercial', 'Comercial',           false),
  ('lider',     'Líder / Agile Coach', false),
  ('contador',  'Contador',            false)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS usuarios (
  id               bigserial PRIMARY KEY,
  email            text NOT NULL UNIQUE,
  nombre           text NOT NULL,
  rol_id           text NOT NULL REFERENCES roles(id),
  password_hash    text,
  reset_token      text,
  reset_expira     timestamptz,
  activo           boolean NOT NULL DEFAULT true,
  ultimo_acceso    timestamptz,
  creado_en        timestamptz NOT NULL DEFAULT now(),
  actualizado_en   timestamptz NOT NULL DEFAULT now()
);

-- Regla 7: todo cambio queda registrado, con valor anterior y nuevo.
CREATE TABLE IF NOT EXISTS auditoria (
  id          bigserial PRIMARY KEY,
  usuario_id  bigint REFERENCES usuarios(id),
  entidad     text NOT NULL,
  entidad_id  text NOT NULL,
  accion      text NOT NULL,                   -- crear · editar · borrar · revelar · cerrar · importar
  antes       jsonb,
  despues     jsonb,
  creado_en   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auditoria_entidad_idx ON auditoria (entidad, entidad_id);

-- Contador por prefijo para CLI-0004, OPO-0012, etc. (ver nextCode en lib/gestion/db.js).
CREATE TABLE IF NOT EXISTS codigos (
  prefijo  text PRIMARY KEY,
  ultimo   integer NOT NULL
);

CREATE TABLE IF NOT EXISTS lineas_negocio (
  id      text PRIMARY KEY,
  nombre  text NOT NULL
);
INSERT INTO lineas_negocio (id, nombre) VALUES
  ('analytics', 'Analytics'), ('tech', 'Tech'), ('people', 'People')
ON CONFLICT (id) DO NOTHING;
