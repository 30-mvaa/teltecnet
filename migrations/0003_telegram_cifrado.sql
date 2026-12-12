-- El Telegram de los usuarios del panel deja de guardarse en claro.
--   telegram_cifrado: chat id cifrado (AES-256-GCM, clave derivada de AUTH_SECRET). Solo el servidor lo lee.
--   telegram_hash:    HMAC del chat id, solo para impedir que un Telegram quede en dos usuarios.
-- La columna antigua telegram_chat_id queda vacía: el servidor cifra lo que encuentre ahí (al ingresar o cada hora).
ALTER TABLE usuarios ADD COLUMN telegram_cifrado TEXT;
ALTER TABLE usuarios ADD COLUMN telegram_hash TEXT;
CREATE UNIQUE INDEX uq_usuarios_telegram_hash ON usuarios(telegram_hash) WHERE telegram_hash IS NOT NULL;
