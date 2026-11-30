-- Kai Gestión · Fase 1: maestros, finanzas, banco, estructura de costos y cierre.
-- Montos SIEMPRE en centavos (bigint, positivos). El signo lo da `tipo` (ingreso/egreso).
-- Lo comercial (oportunidades, propuestas, contratos, actividades, biblioteca) va en 003, junto con
-- la importación de Notion.

-- ── Catálogos ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS categorias (
  id                  text PRIMARY KEY,
  nombre              text NOT NULL,
  tipo                text NOT NULL CHECK (tipo IN ('ingreso', 'egreso', 'neutro')),
  cuenta_en_resultado boolean NOT NULL DEFAULT true,   -- transferencias propias: false
  orden               integer NOT NULL DEFAULT 0
);
INSERT INTO categorias (id, nombre, tipo, cuenta_en_resultado, orden) VALUES
  ('servicio',          'Servicios',                    'ingreso', true,  1),
  ('otros_ingresos',    'Otros ingresos',               'ingreso', true,  2),
  ('aporte',            'Aporte del dueño',             'ingreso', false, 3),
  ('costo_directo',     'Costo directo',                'egreso',  true,  10),
  ('gasto_operativo',   'Gasto operativo',              'egreso',  true,  11),
  ('gasto_bancario',    'Gastos bancarios',             'egreso',  true,  12),
  ('arriendo',          'Arriendo',                     'egreso',  true,  13),
  ('personal',          'Personal',                     'egreso',  true,  14),
  ('impuestos',         'Impuestos y obligaciones',     'egreso',  true,  15),
  ('otros',             'Otros egresos',                'egreso',  true,  16),
  ('diferencia_cambio', 'Diferencia de cambio',         'neutro',  true,  20),
  ('transferencia',     'Transferencia entre cuentas',  'neutro',  false, 21)
ON CONFLICT (id) DO NOTHING;

-- ── Maestros ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS clientes (
  id                   bigserial PRIMARY KEY,
  codigo               text NOT NULL UNIQUE,            -- CLI-0001
  nombre               text NOT NULL,
  razon_social         text,
  pais                 text,
  industria            text,
  linea_negocio_id     text REFERENCES lineas_negocio(id),
  estado               text NOT NULL DEFAULT 'prospecto' CHECK (estado IN ('prospecto', 'activo', 'pausado', 'perdido', 'inactivo')),
  origen               text,                            -- advisor_web · referido · linkedin · evento · otro
  responsable_id       bigint REFERENCES usuarios(id),
  estado_prospeccion   text CHECK (estado_prospeccion IN ('sin_contactar', 'contactado_sin_respuesta', 'en_conversacion', 'descartado')),
  canal                text,
  proximo_seguimiento  date,
  grupo                text,
  wave_customer_id     text UNIQUE,                     -- se empareja por id, NUNCA por nombre
  fuente               text NOT NULL DEFAULT 'manual',  -- manual · wave · notion · sheets · advisor
  notion_url           text,
  notas                text,
  creado_por           bigint REFERENCES usuarios(id),
  creado_en            timestamptz NOT NULL DEFAULT now(),
  actualizado_en       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS involucrados (
  id              bigserial PRIMARY KEY,
  cliente_id      bigint NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  nombre          text NOT NULL,
  cargo           text,
  rol_en_decision text CHECK (rol_en_decision IN ('decisor', 'influenciador', 'usuario', 'tecnico', 'finanzas')),
  email           text,
  telefono        text,
  linkedin        text,
  notas           text,
  fuente          text NOT NULL DEFAULT 'manual',
  creado_por      bigint REFERENCES usuarios(id),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS colaboradores (
  id                 bigserial PRIMARY KEY,
  nombre             text NOT NULL,
  rol                text,                              -- founder · lider · agile_coach · desarrollador · analista · coach · externo
  pais               text,
  modalidad          text CHECK (modalidad IN ('interno', 'externo')),
  tarifa_mensual     bigint,                            -- solo Founder y Contador
  moneda             text DEFAULT 'USD',
  email_corporativo  text,
  email_personal     text,
  telefono           text,
  activo             boolean NOT NULL DEFAULT true,
  -- DNI, banco, tipo y número de cuenta: JSON cifrado (AES-256-GCM) con GESTION_ENCRYPTION_KEY.
  sensibles_cifrado  text,
  sensibles_ultimos4 text,                              -- para mostrar enmascarado
  alias_banco        text[] NOT NULL DEFAULT '{}',      -- cómo aparece en el extracto (ej. «DANILO ORDAZ MOLINA»)
  fuente             text NOT NULL DEFAULT 'manual',
  notion_url         text,
  creado_por         bigint REFERENCES usuarios(id),
  creado_en          timestamptz NOT NULL DEFAULT now(),
  actualizado_en     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS areas (
  id          bigserial PRIMARY KEY,
  nombre      text NOT NULL UNIQUE,
  descripcion text
);
CREATE TABLE IF NOT EXISTS colaborador_areas (
  colaborador_id bigint NOT NULL REFERENCES colaboradores(id) ON DELETE CASCADE,
  area_id        bigint NOT NULL REFERENCES areas(id) ON DELETE CASCADE,
  PRIMARY KEY (colaborador_id, area_id)
);

-- Cuentas de dinero. `de_bonsight = false` para medios personales de Rafa (cuenta personal,
-- tarjetas 8886, MACH): lo que Bonsight paga desde ahí es egreso de Bonsight con parte_relacionada.
CREATE TABLE IF NOT EXISTS cuentas (
  id                   bigserial PRIMARY KEY,
  nombre               text NOT NULL UNIQUE,
  banco                text,
  tipo                 text NOT NULL CHECK (tipo IN ('banco', 'tarjeta', 'caja', 'otra')),
  de_bonsight          boolean NOT NULL DEFAULT true,
  moneda               text NOT NULL DEFAULT 'USD',
  saldo_inicial        bigint NOT NULL DEFAULT 0,
  fecha_saldo_inicial  date,
  ultimos4             text
);

-- ── Operaciones (base para Fase 1: costos por proyecto) ─────────────────
CREATE TABLE IF NOT EXISTS proyectos (
  id                  bigserial PRIMARY KEY,
  codigo              text NOT NULL UNIQUE,             -- PRY-0001
  cliente_id          bigint REFERENCES clientes(id),
  nombre              text NOT NULL,
  linea_negocio_id    text REFERENCES lineas_negocio(id),
  estado              text NOT NULL DEFAULT 'por_empezar' CHECK (estado IN ('por_empezar', 'activo', 'finalizado')),
  presupuesto_ingreso bigint,
  presupuesto_costo   bigint,
  moneda              text DEFAULT 'USD',
  fecha_inicio        date,
  fecha_fin           date,
  kai_proyecto_id     text,                             -- Fase 3
  fuente              text NOT NULL DEFAULT 'manual',
  notion_url          text,
  creado_por          bigint REFERENCES usuarios(id),
  creado_en           timestamptz NOT NULL DEFAULT now(),
  actualizado_en      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS asignaciones (
  id             bigserial PRIMARY KEY,
  proyecto_id    bigint NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
  colaborador_id bigint NOT NULL REFERENCES colaboradores(id),
  desde          date,
  hasta          date,
  costo_mensual  bigint,                                -- solo Founder y Contador
  moneda         text DEFAULT 'USD',
  dedicacion     smallint CHECK (dedicacion BETWEEN 0 AND 100)
);

-- ── Finanzas ────────────────────────────────────────────────────────────
-- Facturas: Wave es la fuente de verdad. Solo contrato/proyecto/línea se completan acá.
CREATE TABLE IF NOT EXISTS facturas (
  id                 bigserial PRIMARY KEY,
  wave_invoice_id    text UNIQUE,
  numero             text NOT NULL,
  cliente_id         bigint REFERENCES clientes(id),
  proyecto_id        bigint REFERENCES proyectos(id),
  linea_negocio_id   text REFERENCES lineas_negocio(id),
  fecha_emision      date NOT NULL,
  fecha_vencimiento  date,
  monto              bigint NOT NULL,
  moneda             text NOT NULL DEFAULT 'USD',
  tipo_cambio        numeric(18, 8) NOT NULL DEFAULT 1,  -- a USD, en la emisión
  monto_usd          bigint NOT NULL,
  estado             text NOT NULL,                      -- emitida · cobrada_parcial · cobrada · anulada (derivado de Wave)
  wave_status        text,
  wave_modificada_en timestamptz,
  archivo_url        text,
  creado_en          timestamptz NOT NULL DEFAULT now(),
  actualizado_en     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS facturas_emision_idx ON facturas (fecha_emision);

-- Licencias (inventario de servicios). frecuencia_meses: 1 mensual · 12 anual · 48 dominio · 0 por uso.
CREATE TABLE IF NOT EXISTS licencias (
  id                 bigserial PRIMARY KEY,
  proveedor          text NOT NULL,
  servicio           text,
  para_que_sirve     text,
  sostiene           text[] NOT NULL DEFAULT '{}',       -- bonsight.co · kai · gestion · advisor · labs · operacion · cliente
  cliente_id         bigint REFERENCES clientes(id),
  tipo_costo         text NOT NULL CHECK (tipo_costo IN ('fijo', 'variable', 'gratis')),
  frecuencia_meses   integer NOT NULL DEFAULT 1,
  costo              bigint NOT NULL DEFAULT 0,           -- por período (para variables: referencia)
  moneda             text NOT NULL DEFAULT 'USD',
  fecha_alta         date,
  proxima_renovacion date,
  cuenta_id          bigint REFERENCES cuentas(id),       -- medio de pago
  cuenta_duena       text,                                -- correo con el que se paga
  estado             text NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'en_prueba', 'por_cancelar', 'cancelada')),
  refacturable       boolean NOT NULL DEFAULT false,
  patron_banco       text,                                -- regex para reconocer sus cobros en el extracto
  avisos_dias        integer[] NOT NULL DEFAULT '{7}',
  notas              text,
  creado_en          timestamptz NOT NULL DEFAULT now(),
  actualizado_en     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS obligaciones (
  id              bigserial PRIMARY KEY,
  nombre          text NOT NULL,
  autoridad       text,
  frecuencia      text NOT NULL CHECK (frecuencia IN ('anual', 'trimestral', 'mensual', 'unica')),
  ventana_desde   date,
  fecha_limite    date NOT NULL,
  monto_estimado  bigint,
  multa_si_atrasa text,
  responsable     text,
  estado          text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'en_curso', 'presentada', 'pagada')),
  comprobante_url text,
  notas           text,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now()
);

-- Libro único. Monto positivo; `tipo` da el sentido. monto_usd = monto × tipo_cambio (guardado).
CREATE TABLE IF NOT EXISTS movimientos (
  id                 bigserial PRIMARY KEY,
  codigo             text NOT NULL UNIQUE,                -- MOV-0001
  fecha_movimiento   date NOT NULL,
  fecha_devengo      date,
  mes_referencia     char(7) NOT NULL,                    -- 2026-11
  tipo               text NOT NULL CHECK (tipo IN ('ingreso', 'egreso', 'transferencia', 'ajuste')),
  categoria_id       text REFERENCES categorias(id),       -- NULL = bandeja «Por clasificar»
  cliente_id         bigint REFERENCES clientes(id),
  proyecto_id        bigint REFERENCES proyectos(id),
  colaborador_id     bigint REFERENCES colaboradores(id),
  licencia_id        bigint REFERENCES licencias(id),
  obligacion_id      bigint REFERENCES obligaciones(id),
  tercero            text,
  descripcion        text,
  monto              bigint NOT NULL CHECK (monto >= 0),
  moneda             text NOT NULL DEFAULT 'USD',
  tipo_cambio        numeric(18, 8) NOT NULL DEFAULT 1,
  monto_usd          bigint NOT NULL,
  estado             text NOT NULL CHECK (estado IN ('pendiente', 'pagado', 'cobrado')),
  cuenta_id          bigint REFERENCES cuentas(id),
  parte_relacionada  boolean NOT NULL DEFAULT false,
  conciliado         boolean NOT NULL DEFAULT false,
  comprobante_url    text,
  fuente             text NOT NULL DEFAULT 'manual',      -- manual · wave · banco · licencia · obligacion
  wave_payment_id    text UNIQUE,
  ajuste_de          bigint REFERENCES movimientos(id),
  notas              text,
  creado_por         bigint REFERENCES usuarios(id),
  creado_en          timestamptz NOT NULL DEFAULT now(),
  actualizado_en     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS movimientos_mes_idx ON movimientos (mes_referencia);
CREATE INDEX IF NOT EXISTS movimientos_clasificar_idx ON movimientos (categoria_id) WHERE categoria_id IS NULL;

-- Un cobro puede pagar varias facturas (Zelle 42+43+44) y una factura puede cobrarse en partes.
CREATE TABLE IF NOT EXISTS movimiento_facturas (
  movimiento_id bigint NOT NULL REFERENCES movimientos(id) ON DELETE CASCADE,
  factura_id    bigint NOT NULL REFERENCES facturas(id) ON DELETE CASCADE,
  monto         bigint NOT NULL CHECK (monto >= 0),         -- en la moneda de la factura
  PRIMARY KEY (movimiento_id, factura_id)
);

-- ── Banco ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS importaciones (
  id          bigserial PRIMARY KEY,
  tipo        text NOT NULL,                                -- banco_csv · wave · notion · sheets
  cuenta_id   bigint REFERENCES cuentas(id),
  archivo     text,
  filas       integer NOT NULL DEFAULT 0,
  nuevas      integer NOT NULL DEFAULT 0,
  duplicadas  integer NOT NULL DEFAULT 0,
  detalle     jsonb,
  usuario_id  bigint REFERENCES usuarios(id),
  creado_en   timestamptz NOT NULL DEFAULT now()
);

-- Línea cruda del extracto. Se concilia contra un movimiento (existente o creado desde ella).
CREATE TABLE IF NOT EXISTS banco_lineas (
  id             bigserial PRIMARY KEY,
  cuenta_id      bigint NOT NULL REFERENCES cuentas(id),
  importacion_id bigint REFERENCES importaciones(id),
  fecha          date NOT NULL,
  descripcion    text NOT NULL,
  monto          bigint NOT NULL,                             -- con signo, como el banco
  saldo          bigint,
  hash           text NOT NULL UNIQUE,                        -- cuenta + fecha + descripción + monto + saldo
  movimiento_id  bigint REFERENCES movimientos(id),
  estado         text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'conciliada', 'ignorada')),
  creado_en      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS banco_lineas_fecha_idx ON banco_lineas (cuenta_id, fecha);

-- Reglas para proponer categoría a una línea del banco (la persona confirma).
CREATE TABLE IF NOT EXISTS reglas_clasificacion (
  id                bigserial PRIMARY KEY,
  patron            text NOT NULL,                            -- regex sobre la descripción
  tipo              text CHECK (tipo IN ('ingreso', 'egreso', 'transferencia')),
  categoria_id      text NOT NULL REFERENCES categorias(id),
  tercero           text,
  colaborador_id    bigint REFERENCES colaboradores(id),
  licencia_id       bigint REFERENCES licencias(id),
  parte_relacionada boolean NOT NULL DEFAULT false,
  prioridad         integer NOT NULL DEFAULT 100,
  activa            boolean NOT NULL DEFAULT true
);

-- ── Cierre ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS periodos (
  mes         char(7) PRIMARY KEY,
  estado      text NOT NULL DEFAULT 'abierto' CHECK (estado IN ('abierto', 'en_cierre', 'cerrado')),
  checklist   jsonb NOT NULL DEFAULT '{}',
  cerrado_por bigint REFERENCES usuarios(id),
  cerrado_en  timestamptz
);
