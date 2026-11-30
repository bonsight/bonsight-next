-- Resumen del lunes de Advisor: uno por usuario y semana (lunes de la semana, hora Chile).
CREATE TABLE IF NOT EXISTS advisor_resumenes (
  usuario_id  bigint NOT NULL REFERENCES usuarios(id),
  semana      date NOT NULL,
  texto       text NOT NULL,
  creado_en   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (usuario_id, semana)
);
