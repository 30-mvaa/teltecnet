#!/usr/bin/env node
// Publica el panel de TelTec Net en Cloudflare (plan gratis), paso a paso y sin tocar nada a mano.
//
//   npm run publicar
//
// Se puede ejecutar las veces que quiera: lo que ya está hecho se salta.
//  1. Inicia sesión en Cloudflare (si hace falta).
//  2. Crea la base D1 "teltec" y pone su id en wrangler.jsonc.
//  3. Crea o actualiza las tablas (migraciones).
//  4. Si la base está vacía, ofrece cargar datos/migracion.sql (datos del sistema anterior).
//  5. Comprueba el bot de Telegram y guarda su nombre en wrangler.jsonc.
//  6. Compila y publica.
//  7. Guarda los secretos (AUTH_SECRET, token del bot, secreto del webhook). Nunca se escriben en el proyecto.
//  8. Conecta el bot con la dirección publicada (webhook).
//  9. Vincula el Telegram del administrador para que pueda ingresar.
// 10. Prueba que todo responde.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(RAIZ);
const CONFIG = 'wrangler.jsonc';
const BASE = 'teltec';
const MARCADOR = 'REEMPLAZAR-CON-EL-ID-DE-TU-BASE-D1';
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';

// ---------- utilidades ----------
const verde = (t) => `\x1b[32m${t}\x1b[0m`;
const amarillo = (t) => `\x1b[33m${t}\x1b[0m`;
const rojo = (t) => `\x1b[31m${t}\x1b[0m`;
const negrita = (t) => `\x1b[1m${t}\x1b[0m`;
let paso = 0;
const titulo = (t) => console.log(`\n${negrita(`${++paso}. ${t}`)}`);
const ok = (t) => console.log(`   ${verde('✓')} ${t}`);
const aviso = (t) => console.log(`   ${amarillo('!')} ${t}`);
function fallar(t) {
  console.error(`\n${rojo('✗')} ${t}\n`);
  process.exit(1);
}

function preguntar(texto, { oculto = false } = {}) {
  return new Promise((res) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (oculto) {
      rl._writeToOutput = (s) => { if (s.includes(texto)) rl.output.write(s); };
    }
    rl.question(texto, (r) => { rl.close(); if (oculto) process.stdout.write('\n'); res(r.trim()); });
  });
}
async function confirmar(texto, porDefecto = true) {
  const r = (await preguntar(`   ${texto} ${porDefecto ? '(S/n)' : '(s/N)'} `)).toLowerCase();
  return r === '' ? porDefecto : r.startsWith('s') || r.startsWith('y');
}

/** Ejecuta wrangler mostrando todo en pantalla (permite responder sus preguntas). */
function wrangler(args) {
  const r = spawnSync(NPX, ['wrangler', ...args], { stdio: 'inherit' });
  if (r.status !== 0) fallar(`Falló: npx wrangler ${args.join(' ')}`);
}
/** Ejecuta wrangler y devuelve su salida (sin mostrarla). */
function wranglerSalida(args, { puedeFallar = false } = {}) {
  const r = spawnSync(NPX, ['wrangler', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1' } });
  if (r.status !== 0 && !puedeFallar) {
    console.error(r.stdout, r.stderr);
    fallar(`Falló: npx wrangler ${args.join(' ')}`);
  }
  return { ok: r.status === 0, salida: `${r.stdout ?? ''}${r.stderr ?? ''}`, stdout: r.stdout ?? '' };
}
/** Ejecuta wrangler mostrando la salida y además la devuelve (para leer la dirección publicada). */
function wranglerEspejo(args) {
  return new Promise((res) => {
    const hijo = spawn(NPX, ['wrangler', ...args], { stdio: ['inherit', 'pipe', 'pipe'] });
    let todo = '';
    hijo.stdout.on('data', (d) => { todo += d; process.stdout.write(d); });
    hijo.stderr.on('data', (d) => { todo += d; process.stderr.write(d); });
    hijo.on('close', (code) => (code === 0 ? res(todo) : fallar(`Falló: npx wrangler ${args.join(' ')}`)));
  });
}
/** Consulta SQL en la base publicada (o local) y devuelve las filas. */
function consulta(sql, donde = '--remote') {
  const r = wranglerSalida(['d1', 'execute', BASE, donde, '--json', '--command', sql], { puedeFallar: donde === '--local' });
  if (!r.ok) return null;
  try {
    const datos = JSON.parse(r.stdout.slice(Math.max(0, r.stdout.search(/^\[/m))));
    return datos.at(-1)?.results ?? [];
  } catch {
    return null;
  }
}
const sqlTexto = (s) => `'${String(s).replace(/'/g, "''")}'`;

function leerVarsLocales() {
  if (!existsSync('.dev.vars')) return {};
  return Object.fromEntries(readFileSync('.dev.vars', 'utf8').split('\n')
    .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*"?([^"]*)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
}

async function telegram(token, metodo, cuerpo) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo ?? {}),
  });
  return r.json().catch(() => ({ ok: false, description: `HTTP ${r.status}` }));
}

/** Lee el chat id cifrado de la base local (con el AUTH_SECRET de .dev.vars). Mismo método que worker/lib/cifrado.ts. */
async function descifrarLocal(guardado) {
  try {
    const s = leerVarsLocales().AUTH_SECRET;
    const sec = s && s.length >= 32 ? s : 'solo-desarrollo-local';
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey('raw', enc.encode(sec), 'HKDF', false, ['deriveKey']);
    const clave = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('teltec-telegram'), info: enc.encode('cifrado-v1') },
      base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const todo = Buffer.from(guardado.slice(3), 'base64url');
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: todo.subarray(0, 12) }, clave, todo.subarray(12)));
  } catch {
    return null;
  }
}

// ---------- pasos ----------
async function main() {
  console.log(negrita('\nTelTec Net · Publicar en Cloudflare\n'));
  if (Number(process.versions.node.split('.')[0]) < 20) fallar('Necesita Node.js 20 o superior (https://nodejs.org).');
  if (!existsSync('node_modules')) {
    console.log('Instalando dependencias…');
    if (spawnSync('npm', ['install'], { stdio: 'inherit' }).status !== 0) fallar('No se pudo ejecutar npm install');
  }

  titulo('Cuenta de Cloudflare');
  if (!/logged in/i.test(wranglerSalida(['whoami'], { puedeFallar: true }).salida)) {
    console.log('   Se abrirá el navegador para autorizar su cuenta de Cloudflare…');
    wrangler(['login']);
  }
  const cuenta = wranglerSalida(['whoami']).salida.match(/associated with the email (\S+?)\.?\s/i)?.[1];
  ok(`Sesión iniciada${cuenta ? ` (${cuenta})` : ''}`);

  titulo('Base de datos D1');
  let config = readFileSync(CONFIG, 'utf8');
  const idActual = config.match(/"database_id"\s*:\s*"([^"]*)"/)?.[1];
  if (!idActual || idActual === MARCADOR) {
    const lista = JSON.parse(wranglerSalida(['d1', 'list', '--json']).stdout || '[]');
    let id = lista.find((b) => b.name === BASE)?.uuid;
    if (id) {
      ok(`Ya existía la base "${BASE}"`);
    } else {
      const antes = readFileSync(CONFIG, 'utf8');
      const salida = wranglerSalida(['d1', 'create', BASE, '--location', 'enam']).salida;
      writeFileSync(CONFIG, antes); // por si wrangler intentó editar la configuración por su cuenta
      id = salida.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0];
      if (!id) { console.log(salida); fallar('No se pudo leer el id de la base creada.'); }
      ok(`Base "${BASE}" creada`);
    }
    config = readFileSync(CONFIG, 'utf8').replace(/("database_id"\s*:\s*")[^"]*(")/, `$1${id}$2`);
    writeFileSync(CONFIG, config);
    ok(`Id guardado en ${CONFIG}`);
  } else {
    ok('La base ya está configurada');
  }

  titulo('Tablas (migraciones)');
  wrangler(['d1', 'migrations', 'apply', BASE, '--remote']);
  ok('Tablas al día');

  titulo('Datos');
  const conteo = consulta('SELECT (SELECT COUNT(*) FROM clientes) AS clientes, (SELECT COUNT(*) FROM pagos) AS pagos, (SELECT COUNT(*) FROM usuarios) AS usuarios')?.[0];
  if (!conteo) fallar('No se pudo consultar la base publicada.');
  if (conteo.clientes === 0 && existsSync('datos/migracion.sql')) {
    aviso('La base publicada está vacía y existe datos/migracion.sql (datos del sistema anterior).');
    aviso('Si se registraron pagos en el sistema anterior después de generar ese archivo, vuelva a generarlo antes (ver README, paso 3).');
    if (await confirmar('¿Cargar ahora esos datos en la base publicada?')) {
      wrangler(['d1', 'execute', BASE, '--remote', '--yes', '--file', 'datos/migracion.sql']);
      const n = consulta('SELECT (SELECT COUNT(*) FROM clientes) AS clientes, (SELECT COUNT(*) FROM pagos) AS pagos')?.[0];
      ok(`Cargados: ${n?.clientes ?? '?'} clientes y ${n?.pagos ?? '?'} pagos`);
    }
  } else if (conteo.clientes === 0) {
    aviso('La base publicada está vacía (no hay datos/migracion.sql). Puede cargar clientes después desde Clientes → Importar.');
  } else {
    ok(`La base ya tiene ${conteo.clientes} clientes y ${conteo.pagos} pagos (no se toca)`);
  }

  titulo('Bot de Telegram');
  let token = process.env.TELEGRAM_BOT_TOKEN || leerVarsLocales().TELEGRAM_BOT_TOKEN || '';
  let bot = token ? await telegram(token, 'getMe') : null;
  if (bot?.ok) {
    console.log(`   Bot encontrado en .dev.vars: @${bot.result.username}`);
    if (!(await confirmar('¿Usar este mismo bot en producción?'))) { token = ''; bot = null; }
  }
  while (!bot?.ok) {
    token = await preguntar('   Pegue el token del bot (no se muestra en pantalla): ', { oculto: true });
    if (!token) fallar('Sin token de Telegram no se puede ingresar al panel.');
    bot = await telegram(token, 'getMe');
    if (!bot.ok) aviso(`Telegram rechazó el token (${bot.description}). Revíselo en @BotFather.`);
  }
  const usuarioBot = bot.result.username;
  config = readFileSync(CONFIG, 'utf8').replace(/("TELEGRAM_BOT_USERNAME"\s*:\s*")[^"]*(")/, `$1${usuarioBot}$2`);
  writeFileSync(CONFIG, config);
  ok(`Bot @${usuarioBot}`);

  titulo('Compilar');
  if (spawnSync('npm', ['run', 'build'], { stdio: 'inherit' }).status !== 0) fallar('La compilación falló.');
  ok('Compilado');

  titulo('Publicar');
  const salidaDeploy = await wranglerEspejo(['deploy']);
  let url = salidaDeploy.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i)?.[0];
  if (!url) url = (await preguntar('   Pegue la dirección publicada (https://….workers.dev): ')).replace(/\/$/, '');
  if (!/^https:\/\//.test(url)) fallar('Dirección no válida.');
  ok(`Publicado en ${url}`);

  titulo('Secretos');
  const existentes = new Set((() => {
    try { return JSON.parse(wranglerSalida(['secret', 'list', '--format', 'json']).stdout).map((s) => s.name); } catch { return []; }
  })());
  const webhookSecreto = randomBytes(24).toString('hex');
  const secretos = { TELEGRAM_BOT_TOKEN: token, TELEGRAM_WEBHOOK_SECRET: webhookSecreto };
  if (!existentes.has('AUTH_SECRET')) secretos.AUTH_SECRET = randomBytes(32).toString('hex');
  const carpeta = mkdtempSync(join(tmpdir(), 'teltec-'));
  const archivo = join(carpeta, 'secretos.json');
  try {
    writeFileSync(archivo, JSON.stringify(secretos), { mode: 0o600 });
    const r = wranglerSalida(['secret', 'bulk', archivo]);
    if (!/success|uploaded|finished/i.test(r.salida)) aviso(r.salida.trim().split('\n').slice(-3).join(' '));
  } finally {
    rmSync(carpeta, { recursive: true, force: true });
  }
  ok(`Guardados: ${Object.keys(secretos).join(', ')}${secretos.AUTH_SECRET ? '' : ' (AUTH_SECRET ya existía, se mantiene)'}`);

  titulo('Conectar el bot con el panel');
  const wh = await telegram(token, 'setWebhook', {
    url: `${url}/telegram/webhook`,
    secret_token: webhookSecreto,
    allowed_updates: ['message'],
    drop_pending_updates: true,
  });
  if (!wh.ok) fallar(`Telegram no aceptó el webhook: ${wh.description}`);
  ok(`Webhook → ${url}/telegram/webhook`);

  titulo('Administrador');
  const usuarios = consulta('SELECT id, email, nombre, rol, activo, (telegram_cifrado IS NOT NULL OR telegram_chat_id IS NOT NULL) AS tg FROM usuarios') ?? [];
  const listos = usuarios.filter((u) => u.activo && u.tg && u.rol === 'administrador');
  if (listos.length) {
    ok(`Ya puede ingresar: ${listos.map((u) => u.email).join(', ')}`);
  } else {
    const admins = usuarios.filter((u) => u.activo && u.rol === 'administrador');
    let email = admins.length === 1 ? admins[0].email : '';
    if (email) console.log(`   Administrador: ${email}`);
    while (!/^[^\s@']+@[^\s@']+\.[^\s@']+$/.test(email)) email = (await preguntar('   Correo del administrador: ')).toLowerCase();
    const existe = usuarios.some((u) => u.email === email);
    const filaLocal = consulta(`SELECT telegram_chat_id AS chat, telegram_cifrado AS cifrado FROM usuarios WHERE email = ${sqlTexto(email)}`, '--local')?.[0];
    const local = filaLocal?.chat || (filaLocal?.cifrado ? await descifrarLocal(filaLocal.cifrado) : null);
    if (existe && local && /^-?\d+$/.test(local) && (await confirmar('¿Usar el mismo Telegram con el que ingresa en las pruebas locales?'))) {
      consulta(`UPDATE usuarios SET telegram_chat_id = ${sqlTexto(local)}, activo = 1 WHERE email = ${sqlTexto(email)}`);
      await telegram(token, 'sendMessage', { chat_id: local, text: `✅ Panel de TelTec Net publicado.\nYa puede ingresar en ${url} con su correo y el código que llegará aquí.` });
      ok(`Telegram vinculado a ${email} (le llegó un mensaje de confirmación). El servidor lo cifra en su primer ingreso o en la próxima hora.`);
    } else {
      const args = ['scripts/vincular-telegram.mjs', email, '--bot', usuarioBot, '--remote'];
      if (!existe) args.push('--crear', (await preguntar('   Nombre del administrador: ')) || 'Administrador');
      if (spawnSync(process.execPath, args, { stdio: 'inherit' }).status !== 0) fallar('No se pudo crear el enlace de Telegram.');
    }
  }

  titulo('Usuarios por rol');
  // El sistema necesita al menos un usuario por rol (cada uno con sus propios accesos).
  const ROLES = { administrador: 'Administrador', economia: 'Economía', atencion_cliente: 'Atención al cliente' };
  const actuales = consulta('SELECT email, rol, activo, (telegram_cifrado IS NOT NULL OR telegram_chat_id IS NOT NULL) AS tg FROM usuarios WHERE activo = 1') ?? [];
  for (const [rol, nombreRol] of Object.entries(ROLES)) {
    const delRol = actuales.filter((u) => u.rol === rol);
    if (delRol.length) {
      ok(`${nombreRol}: ${delRol.map((u) => `${u.email}${u.tg ? '' : ' (sin Telegram)'}`).join(', ')}`);
      continue;
    }
    aviso(`Falta un usuario de ${nombreRol}.`);
    if (!(await confirmar(`¿Crearlo ahora?`))) continue;
    let correo = '';
    while (!/^[^\s@']+@[^\s@']+\.[^\s@']+$/.test(correo)) correo = (await preguntar(`   Correo (${nombreRol}): `)).toLowerCase();
    const nombre = (await preguntar(`   Nombre (${nombreRol}): `)) || nombreRol;
    const r = spawnSync(process.execPath, ['scripts/vincular-telegram.mjs', correo, '--bot', usuarioBot, '--remote', '--crear', nombre, '--rol', rol], { stdio: 'inherit' });
    if (r.status === 0) ok(`${nombreRol} creado. Envíele el enlace de arriba para que vincule su Telegram.`);
    else aviso(`No se pudo crear el usuario de ${nombreRol}. Créelo después en Configuración → Usuarios.`);
  }

  titulo('Pruebas');
  const comprobar = async (nombre, fn) => {
    try { const r = await fn(); r === true ? ok(nombre) : aviso(`${nombre}: ${r}`); } catch (e) { aviso(`${nombre}: ${e.message}`); }
  };
  await new Promise((r) => setTimeout(r, 3000)); // la versión con secretos tarda unos segundos en llegar
  await comprobar('El panel abre', async () => {
    const r = await fetch(url);
    const t = await r.text();
    return r.ok && t.includes('TelTec') ? true : `respondió ${r.status}`;
  });
  await comprobar('Cabeceras de seguridad', async () => {
    const r = await fetch(url);
    return r.headers.get('content-security-policy') && r.headers.get('strict-transport-security') ? true : 'faltan';
  });
  await comprobar('La API exige sesión', async () => {
    const r = await fetch(`${url}/api/yo`);
    return r.status === 401 ? true : `respondió ${r.status}`;
  });
  await comprobar('La API llega a la base', async () => {
    const r = await fetch(`${url}/api/auth/codigo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'prueba-publicacion@ejemplo.com' }) });
    return r.ok ? true : `respondió ${r.status}`;
  });
  await comprobar('El webhook rechaza mensajes falsos', async () => {
    const r = await fetch(`${url}/telegram/webhook`, { method: 'POST', body: '{}' });
    return r.status === 403 ? true : `respondió ${r.status}`;
  });
  await comprobar('Telegram entrega al panel', async () => {
    const i = await telegram(token, 'getWebhookInfo');
    if (!i.ok) return i.description;
    if (i.result.url !== `${url}/telegram/webhook`) return 'el webhook apunta a otra dirección';
    return i.result.last_error_message ? `último error: ${i.result.last_error_message}` : true;
  });

  console.log(`\n${verde(negrita('Listo.'))} Panel publicado en ${negrita(url)}\n`);
  console.log('   • Ingrese con su correo: el código llega por Telegram.');
  console.log('   • En el iPhone: abra la dirección en Safari → Compartir → "Agregar a inicio".');
  console.log('   • Otros usuarios: Configuración → Usuarios → Nuevo usuario → Enlace Telegram.');
  console.log('   • Avisos automáticos a clientes: Configuración → General.');
  console.log('   • Copia de seguridad cuando quiera: npm run respaldo');
  if (existsSync('datos')) console.log(amarillo('   • Cuando confirme que los datos están bien, borre la carpeta datos/ (tiene datos personales).'));
  console.log('');
}

main().catch((e) => fallar(e?.message ?? String(e)));
