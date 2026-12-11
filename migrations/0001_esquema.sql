-- TelTec Admin - esquema D1 (SQLite)
-- Dinero en CENTAVOS (enteros) para evitar errores de redondeo.
-- Fechas en hora de Ecuador (UTC-5) como texto ISO: 'YYYY-MM-DD' o 'YYYY-MM-DD HH:MM:SS'.
-- Regla general: NADA de historial contable se borra en cascada.

PRAGMA foreign_keys = ON;

CREATE TABLE usuarios (
  id          INTEGER PRIMARY KEY,
  email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nombre      TEXT NOT NULL,
  rol         TEXT NOT NULL CHECK (rol IN ('administrador', 'economia', 'atencion_cliente')),
  activo      INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  creado_en   TEXT NOT NULL DEFAULT (datetime('now', '-5 hours'))
);

CREATE TABLE sectores (
  id          INTEGER PRIMARY KEY,
  nombre      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  descripcion TEXT,
  activo      INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1))
);

CREATE TABLE planes (
  id              INTEGER PRIMARY KEY,
  nombre          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  precio_centavos INTEGER NOT NULL CHECK (precio_centavos > 0),
  descripcion     TEXT,
  activo          INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1))
);

CREATE TABLE clientes (
  id               INTEGER PRIMARY KEY,
  cedula           TEXT NOT NULL UNIQUE CHECK (length(cedula) IN (10, 13)), -- cédula o RUC
  nombres          TEXT NOT NULL,
  apellidos        TEXT NOT NULL,
  fecha_nacimiento TEXT,
  direccion        TEXT,
  email            TEXT,
  telefono         TEXT,
  sector_id        INTEGER REFERENCES sectores(id) ON DELETE RESTRICT,
  estado           TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'suspendido', 'inactivo')),
  -- La fecha de pago de cada mes es el mismo día del mes de fecha_registro.
  fecha_registro   TEXT NOT NULL,
  telegram_chat_id TEXT,
  notas            TEXT,
  -- Texto en minúsculas y sin tildes para buscar (nombre, cédula, email, teléfono).
  busqueda         TEXT NOT NULL DEFAULT '',
  creado_en        TEXT NOT NULL DEFAULT (datetime('now', '-5 hours')),
  actualizado_en   TEXT NOT NULL DEFAULT (datetime('now', '-5 hours'))
);
CREATE INDEX idx_clientes_estado ON clientes(estado);
CREATE INDEX idx_clientes_sector ON clientes(sector_id);
CREATE INDEX idx_clientes_nombre ON clientes(apellidos, nombres);

-- Historial de planes. Un plan abierto (hasta IS NULL) = plan activo.
CREATE TABLE clientes_planes (
  id              INTEGER PRIMARY KEY,
  cliente_id      INTEGER NOT NULL REFERENCES clientes(id) ON DELETE RESTRICT,
  plan_id         INTEGER NOT NULL REFERENCES planes(id) ON DELETE RESTRICT,
  precio_centavos INTEGER NOT NULL CHECK (precio_centavos > 0),
  desde           TEXT NOT NULL,
  hasta           TEXT
);
-- Garantiza UN solo plan activo por cliente.
CREATE UNIQUE INDEX uq_plan_activo ON clientes_planes(cliente_id) WHERE hasta IS NULL;
CREATE INDEX idx_cp_cliente ON clientes_planes(cliente_id, desde);

-- Cuota mensual de cada cliente. periodo = 'YYYY-MM' del vencimiento.
CREATE TABLE cuotas (
  id               INTEGER PRIMARY KEY,
  cliente_id       INTEGER NOT NULL REFERENCES clientes(id) ON DELETE RESTRICT,
  periodo          TEXT NOT NULL,
  vence            TEXT NOT NULL,
  monto_centavos   INTEGER NOT NULL CHECK (monto_centavos > 0),
  pagado_centavos  INTEGER NOT NULL DEFAULT 0 CHECK (pagado_centavos >= 0 AND pagado_centavos <= monto_centavos),
  estado           TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'pagada', 'anulada')),
  UNIQUE (cliente_id, periodo)
);
CREATE INDEX idx_cuotas_vence ON cuotas(estado, vence);

CREATE TABLE pagos (
  id              INTEGER PRIMARY KEY,
  numero          TEXT NOT NULL UNIQUE,
  cliente_id      INTEGER NOT NULL REFERENCES clientes(id) ON DELETE RESTRICT,
  fecha           TEXT NOT NULL,
  monto_centavos  INTEGER NOT NULL CHECK (monto_centavos > 0),
  metodo          TEXT NOT NULL CHECK (metodo IN ('efectivo', 'transferencia', 'tarjeta', 'cheque', 'deposito')),
  referencia      TEXT,
  observaciones   TEXT,
  estado          TEXT NOT NULL DEFAULT 'valido' CHECK (estado IN ('valido', 'anulado')),
  motivo_anulacion TEXT,
  usuario_id      INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  -- Evita registrar dos veces el mismo pago (doble clic, reintentos).
  idem_key        TEXT UNIQUE,
  creado_en       TEXT NOT NULL DEFAULT (datetime('now', '-5 hours'))
);
CREATE INDEX idx_pagos_cliente ON pagos(cliente_id, fecha);
CREATE INDEX idx_pagos_fecha ON pagos(estado, fecha);

-- A qué cuotas se aplicó cada pago.
CREATE TABLE pago_cuotas (
  pago_id         INTEGER NOT NULL REFERENCES pagos(id) ON DELETE RESTRICT,
  cuota_id        INTEGER NOT NULL REFERENCES cuotas(id) ON DELETE RESTRICT,
  monto_centavos  INTEGER NOT NULL CHECK (monto_centavos > 0),
  PRIMARY KEY (pago_id, cuota_id)
);
CREATE INDEX idx_pc_cuota ON pago_cuotas(cuota_id);

CREATE TABLE gastos (
  id               INTEGER PRIMARY KEY,
  fecha            TEXT NOT NULL,
  categoria        TEXT NOT NULL CHECK (categoria IN ('Proveedores', 'Transporte', 'Mantenimiento', 'Oficina', 'Servicios', 'Otros')),
  descripcion      TEXT NOT NULL,
  monto_centavos   INTEGER NOT NULL CHECK (monto_centavos > 0),
  proveedor        TEXT,
  metodo           TEXT NOT NULL DEFAULT 'efectivo' CHECK (metodo IN ('efectivo', 'transferencia', 'tarjeta', 'cheque', 'deposito')),
  comprobante_key  TEXT,
  usuario_id       INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en        TEXT NOT NULL DEFAULT (datetime('now', '-5 hours'))
);
CREATE INDEX idx_gastos_fecha ON gastos(fecha);

CREATE TABLE notificaciones (
  id          INTEGER PRIMARY KEY,
  cliente_id  INTEGER NOT NULL REFERENCES clientes(id) ON DELETE RESTRICT,
  tipo        TEXT NOT NULL CHECK (tipo IN ('pago_proximo', 'pago_vencido', 'corte_servicio', 'pago_recibido', 'manual')),
  canal       TEXT NOT NULL CHECK (canal IN ('telegram', 'whatsapp')),
  mensaje     TEXT NOT NULL,
  estado      TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'enviada', 'fallida')),
  error       TEXT,
  usuario_id  INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en   TEXT NOT NULL DEFAULT (datetime('now', '-5 hours')),
  enviado_en  TEXT
);
CREATE INDEX idx_notif_cliente ON notificaciones(cliente_id, tipo, creado_en);
CREATE INDEX idx_notif_estado ON notificaciones(estado, creado_en);

-- Numeración de comprobantes sin choques.
CREATE TABLE contadores (
  nombre TEXT PRIMARY KEY,
  valor  INTEGER NOT NULL
);
INSERT INTO contadores (nombre, valor) VALUES ('pago', 0);

CREATE TABLE configuracion (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);
INSERT INTO configuracion (clave, valor) VALUES
  ('empresa_nombre', 'TelTec Net'),
  ('empresa_ruc', ''),
  ('empresa_telefono', ''),
  ('empresa_direccion', ''),
  ('avisos_dias_antes', '3'),
  ('avisos_dias_despues', '2'),
  ('avisos_meses_corte', '3'),
  ('avisos_automaticos', '0');

-- Quién hizo qué (pagos, anulaciones, borrados, cambios de plan).
CREATE TABLE auditoria (
  id         INTEGER PRIMARY KEY,
  usuario    TEXT,
  accion     TEXT NOT NULL,
  entidad    TEXT NOT NULL,
  entidad_id INTEGER,
  detalle    TEXT,
  creado_en  TEXT NOT NULL DEFAULT (datetime('now', '-5 hours'))
);
CREATE INDEX idx_auditoria_fecha ON auditoria(creado_en);
