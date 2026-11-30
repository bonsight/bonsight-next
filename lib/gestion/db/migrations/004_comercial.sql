-- Kai Gestión · Comercial (Fase 2 del spec, se crea ahora para recibir el histórico de Notion).

CREATE TABLE IF NOT EXISTS etapas (
  id           text PRIMARY KEY,
  nombre       text NOT NULL,
  probabilidad smallint NOT NULL CHECK (probabilidad BETWEEN 0 AND 100),
  orden        smallint NOT NULL,
  cerrada      boolean NOT NULL DEFAULT false
);
INSERT INTO etapas (id, nombre, probabilidad, orden, cerrada) VALUES
  ('detectada', 'Detectada', 10, 1, false), ('en_definicion', 'En definición', 30, 2, false),
  ('en_preparacion', 'En preparación', 50, 3, false), ('presentada', 'Presentada', 60, 4, false),
  ('negociacion', 'Negociación', 80, 5, false), ('ganada', 'Ganada', 100, 6, true), ('perdida', 'Perdida', 0, 7, true)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS oportunidades (
  id                    bigserial PRIMARY KEY,
  codigo                text NOT NULL UNIQUE,              -- OPO-0001
  cliente_id            bigint REFERENCES clientes(id),
  nombre                text NOT NULL,
  linea_negocio_id      text REFERENCES lineas_negocio(id),
  etapa_id              text NOT NULL REFERENCES etapas(id),
  probabilidad          smallint,                          -- NULL = la de la etapa
  monto_estimado        bigint,
  moneda                text NOT NULL DEFAULT 'USD',
  tipo                  text CHECK (tipo IN ('recurrente', 'proyecto', 'unico')),
  fecha_creacion        date,
  fecha_cierre_estimada date,
  duracion              text,
  responsable_id        bigint REFERENCES usuarios(id),
  siguiente_paso        text,
  fecha_siguiente_paso  date,
  motivo_perdida        text,
  comentarios           text,
  fuente                text NOT NULL DEFAULT 'manual',
  notion_url            text,
  notion_id             text UNIQUE,
  creado_por            bigint REFERENCES usuarios(id),
  creado_en             timestamptz NOT NULL DEFAULT now(),
  actualizado_en        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS propuestas (
  id              bigserial PRIMARY KEY,
  oportunidad_id  bigint NOT NULL REFERENCES oportunidades(id) ON DELETE CASCADE,
  version         integer NOT NULL DEFAULT 1,
  monto           bigint,
  moneda          text NOT NULL DEFAULT 'USD',
  estado          text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'enviada', 'aceptada', 'rechazada')),
  archivo_url     text,
  fecha_envio     date,
  creado_en       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS contratos (
  id              bigserial PRIMARY KEY,
  codigo          text NOT NULL UNIQUE,                    -- CTR-0001
  cliente_id      bigint REFERENCES clientes(id),
  oportunidad_id  bigint REFERENCES oportunidades(id),
  propuesta_id    bigint REFERENCES propuestas(id),
  nombre          text NOT NULL,
  tipo            text CHECK (tipo IN ('mensual', 'cerrado', 'hitos')),
  monto_mensual   bigint,
  monto_total     bigint,
  moneda          text NOT NULL DEFAULT 'USD',
  fecha_inicio    date,
  fecha_fin       date,
  estado          text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'pausado', 'terminado')),
  archivo_url     text,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS actividades (
  id              bigserial PRIMARY KEY,
  cliente_id      bigint REFERENCES clientes(id) ON DELETE CASCADE,
  oportunidad_id  bigint REFERENCES oportunidades(id) ON DELETE CASCADE,
  tipo            text CHECK (tipo IN ('llamada', 'reunion', 'correo', 'whatsapp', 'nota', 'otro')),
  fecha           date NOT NULL,
  descripcion     text,
  responsable_id  bigint REFERENCES usuarios(id),
  hecha           boolean NOT NULL DEFAULT true,
  fuente          text NOT NULL DEFAULT 'manual',
  creado_en       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS biblioteca (
  id              bigserial PRIMARY KEY,
  titulo          text NOT NULL,
  tipo            text,
  linea_negocio_id text REFERENCES lineas_negocio(id),
  archivo_url     text,
  contenido       text,
  version         text,
  vigente         boolean NOT NULL DEFAULT true,
  fuente          text NOT NULL DEFAULT 'manual',
  notion_url      text,
  creado_en       timestamptz NOT NULL DEFAULT now()
);

-- Documentos y enlaces de cada proyecto («Repositorio de Proyectos» de Notion).
CREATE TABLE IF NOT EXISTS repositorio (
  id              bigserial PRIMARY KEY,
  proyecto_id     bigint REFERENCES proyectos(id) ON DELETE CASCADE,
  cliente_id      bigint REFERENCES clientes(id),
  descripcion     text NOT NULL,
  url             text,
  fecha           date,
  responsable     text,
  owner           text,
  contenido       text,
  fuente          text NOT NULL DEFAULT 'manual',
  notion_id       text UNIQUE,
  creado_en       timestamptz NOT NULL DEFAULT now()
);

-- Adjuntos de cualquier registro. `archivo_local` mientras no se suban a un almacenamiento propio.
CREATE TABLE IF NOT EXISTS adjuntos (
  id             bigserial PRIMARY KEY,
  entidad        text NOT NULL,
  entidad_id     bigint NOT NULL,
  campo          text,                                      -- propuesta · contrato · tarifario · documento
  nombre         text NOT NULL,
  url            text,
  archivo_local  text,
  creado_en      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS adjuntos_entidad_idx ON adjuntos (entidad, entidad_id);

-- Marca de histórico de Notion en los maestros que ya existían.
ALTER TABLE clientes      ADD COLUMN IF NOT EXISTS notion_id text UNIQUE;
ALTER TABLE involucrados  ADD COLUMN IF NOT EXISTS notion_id text UNIQUE;
ALTER TABLE proyectos     ADD COLUMN IF NOT EXISTS notion_id text UNIQUE;
ALTER TABLE proyectos     ADD COLUMN IF NOT EXISTS oportunidad_id bigint REFERENCES oportunidades(id);
ALTER TABLE colaboradores ADD COLUMN IF NOT EXISTS notion_id text UNIQUE;
ALTER TABLE areas         ADD COLUMN IF NOT EXISTS notion_id text UNIQUE;
