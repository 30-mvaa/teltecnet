#!/usr/bin/env node
// Crea un enlace de Telegram para que un usuario del panel pueda recibir sus códigos de ingreso.
// Sirve sobre todo para el PRIMER administrador (los demás se vinculan desde Configuración → Usuarios).
//
// Uso:
//   node scripts/vincular-telegram.mjs correo@ejemplo.com --bot NombreDeTuBot --remote
//   node scripts/vincular-telegram.mjs correo@ejemplo.com --bot NombreDeTuBot --remote --crear "Marco Angamarca"
//   node scripts/vincular-telegram.mjs caja@ejemplo.com --bot NombreDeTuBot --remote --crear "Ana Pérez" --rol atencion_cliente
//
//   --remote   usa la base publicada en Cloudflare (sin esto, usa la base local)
//   --crear    crea el usuario si todavía no existe
//   --rol      rol del usuario creado: administrador (por defecto), economia o atencion_cliente
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const email = (args.find((a) => a.includes('@')) ?? '').trim().toLowerCase();
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const bot = (opt('--bot') ?? process.env.TELEGRAM_BOT_USERNAME ?? '').replace(/^@/, '');
const crear = opt('--crear');
const remoto = args.includes('--remote');
const rol = opt('--rol') ?? 'administrador';
if (!['administrador', 'economia', 'atencion_cliente'].includes(rol)) {
  console.error('Rol no válido. Use: administrador, economia o atencion_cliente');
  process.exit(1);
}

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !bot) {
  console.error('Uso: node scripts/vincular-telegram.mjs correo@ejemplo.com --bot NombreDeTuBot [--remote] [--crear "Nombre"]');
  process.exit(1);
}
const esc = (s) => s.replace(/'/g, "''");
const token = randomBytes(18).toString('base64url');
const hash = createHash('sha256').update(token).digest('hex');
const expira = Math.floor(Date.now() / 1000) + 86400;
const sql = [
  crear ? `INSERT OR IGNORE INTO usuarios (email, nombre, rol) VALUES ('${esc(email)}', '${esc(crear)}', '${rol}');` : '',
  `DELETE FROM vinculos_telegram WHERE usuario_id = (SELECT id FROM usuarios WHERE email = '${esc(email)}');`,
  `INSERT INTO vinculos_telegram (token_hash, usuario_id, expira) SELECT '${hash}', id, ${expira} FROM usuarios WHERE email = '${esc(email)}' AND activo = 1;`,
  `SELECT COUNT(*) AS creado FROM vinculos_telegram WHERE token_hash = '${hash}';`,
].join(' ');

const salida = execFileSync('npx', ['wrangler', 'd1', 'execute', 'teltec', remoto ? '--remote' : '--local', '--json', '--command', sql], { encoding: 'utf8' });
const creado = /"creado":\s*1/.test(salida);
if (!creado) {
  console.error(`No existe un usuario activo con el correo ${email}. Use --crear "Nombre" para crearlo como administrador.`);
  process.exit(1);
}
console.log(`\nAbra este enlace en el Telegram de ${email} y pulse "Iniciar" (vale 24 horas, un solo uso):\n\n  https://t.me/${bot}?start=u_${token}\n`);
