#!/usr/bin/env node
// Copia de seguridad completa de la base publicada: respaldos/teltec-AAAAMMDD-HHMM.sql
// Además, Cloudflare guarda 7 días de historial (D1 → teltec → Time Travel).
// La carpeta respaldos/ tiene datos personales: no se sube a git. Guárdela en un lugar seguro.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const f = new Date(Date.now() - 5 * 3600e3).toISOString(); // hora de Ecuador
const archivo = `respaldos/teltec-${f.slice(0, 10).replace(/-/g, '')}-${f.slice(11, 16).replace(':', '')}.sql`;
mkdirSync('respaldos', { recursive: true });
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const r = spawnSync(npx, ['wrangler', 'd1', 'export', 'teltec', '--remote', '--output', archivo], { stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status ?? 1);
console.log(`\nRespaldo guardado en ${archivo}`);
console.log(`Para restaurarlo en una base vacía: npx wrangler d1 execute teltec --remote --file ${archivo}`);
