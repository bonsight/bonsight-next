-- Advisor interno: conversaciones por usuario. Se guarda lo que se ve (texto y propuestas), no los
-- bloques internos del modelo.
CREATE TABLE IF NOT EXISTS advisor_conversaciones (
  id          bigserial PRIMARY KEY,
  usuario_id  bigint NOT NULL REFERENCES usuarios(id),
  titulo      text,
  creado_en   timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS advisor_mensajes (
  id               bigserial PRIMARY KEY,
  conversacion_id  bigint NOT NULL REFERENCES advisor_conversaciones(id) ON DELETE CASCADE,
  rol              text NOT NULL CHECK (rol IN ('user', 'assistant')),
  texto            text NOT NULL,
  propuestas       jsonb,
  pantalla         text,
  creado_en        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS advisor_mensajes_conv_idx ON advisor_mensajes (conversacion_id, id);

-- Estado de cada propuesta (confirmada o descartada) para no ofrecerla dos veces.
CREATE TABLE IF NOT EXISTS advisor_propuestas (
  id          text PRIMARY KEY,
  usuario_id  bigint NOT NULL REFERENCES usuarios(id),
  tipo        text NOT NULL,
  datos       jsonb NOT NULL,
  estado      text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'confirmada', 'descartada')),
  creado_en   timestamptz NOT NULL DEFAULT now(),
  resuelto_en timestamptz
);
