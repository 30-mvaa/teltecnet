-- Inicio de sesión con código por Telegram (reemplaza a Cloudflare Access).
-- Tiempos en segundos desde 1970 (UTC).

ALTER TABLE usuarios ADD COLUMN telegram_chat_id TEXT;
CREATE UNIQUE INDEX uq_usuarios_telegram ON usuarios(telegram_chat_id) WHERE telegram_chat_id IS NOT NULL;

-- Códigos de 6 dígitos enviados por Telegram. Se guarda solo el hash.
CREATE TABLE login_codigos (
  id          INTEGER PRIMARY KEY,
  usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  codigo_hash TEXT NOT NULL,
  expira      INTEGER NOT NULL,
  intentos    INTEGER NOT NULL DEFAULT 0,
  usado       INTEGER NOT NULL DEFAULT 0,
  ip          TEXT,
  creado      INTEGER NOT NULL
);
CREATE INDEX idx_login_codigos_usuario ON login_codigos(usuario_id, creado);
CREATE INDEX idx_login_codigos_ip ON login_codigos(ip, creado);

-- Sesiones abiertas (cookie HttpOnly). Se guarda solo el hash del token.
CREATE TABLE sesiones (
  token_hash  TEXT PRIMARY KEY,
  usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  creado      INTEGER NOT NULL,
  expira      INTEGER NOT NULL,
  ultimo_uso  INTEGER NOT NULL,
  ip          TEXT,
  agente      TEXT
);
CREATE INDEX idx_sesiones_usuario ON sesiones(usuario_id);

-- Enlaces de un solo uso para vincular el Telegram de un usuario del panel.
CREATE TABLE vinculos_telegram (
  token_hash  TEXT PRIMARY KEY,
  usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  expira      INTEGER NOT NULL
);
