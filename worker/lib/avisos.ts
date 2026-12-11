// Avisos de cobro (mismas reglas que el sistema anterior):
// - pago_proximo:   faltan `dias_antes` días o menos para la fecha de pago y ese mes no está pagado.
// - pago_vencido:   pasaron `dias_despues` días o más desde la fecha de pago y hay deuda.
// - corte_servicio: igual que vencido, con `meses_corte` o más meses adeudados.
// Cada aviso se crea una sola vez por ciclo (ventanas de 5 y 20 días).
import type { Env } from '../types';
import { ahora, diasEntre, fechaCorta, hoy as hoyEC, mesesTranscurridos, sumarMeses } from './fechas';
import { enviarTelegram } from './telegram';

const VENTANA_PROXIMO = 5;
const VENTANA_VENCIDO = 20;
const MAX_DIAS_ATRASO_AVISO = 10;
export const ENVIOS_POR_EJECUCION = 30; // plan gratis: máx. 50 llamadas externas por ejecución

export interface Aviso {
  cliente_id: number;
  cliente: string;
  tipo: 'pago_proximo' | 'pago_vencido' | 'corte_servicio';
  canal: 'telegram' | 'whatsapp';
  mensaje: string;
  deuda_centavos: number;
  meses: number;
}

async function config(db: D1Database) {
  const f = await db.prepare(`SELECT clave, valor FROM configuracion WHERE clave LIKE 'avisos_%' OR clave = 'empresa_nombre'`).all<{ clave: string; valor: string }>();
  const m = Object.fromEntries(f.results.map((x) => [x.clave, x.valor]));
  return {
    antes: Number(m.avisos_dias_antes ?? 3),
    despues: Number(m.avisos_dias_despues ?? 2),
    corte: Number(m.avisos_meses_corte ?? 3),
    automaticos: m.avisos_automaticos === '1',
    empresa: m.empresa_nombre || 'TelTec Net',
  };
}

const plural = (n: number, s: string, p = s + 'es') => `${n} ${n === 1 ? s : p}`;
const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

export async function calcularAvisos(db: D1Database, hoy = hoyEC()): Promise<Aviso[]> {
  const cfg = await config(db);
  const [clientes, deudas, proximas, recientes] = await db.batch([
    db.prepare(`SELECT c.id, c.nombres, c.apellidos, c.fecha_registro, c.telefono, c.telegram_chat_id, cp.precio_centavos
        FROM clientes c JOIN clientes_planes cp ON cp.cliente_id = c.id AND cp.hasta IS NULL WHERE c.estado = 'activo'`),
    db.prepare(`SELECT cliente_id, SUM(monto_centavos - pagado_centavos) AS deuda, COUNT(*) AS meses, MAX(vence) AS ultima
        FROM cuotas WHERE estado = 'pendiente' AND vence <= ? GROUP BY cliente_id`).bind(hoy),
    db.prepare(`SELECT cliente_id, periodo FROM cuotas WHERE estado = 'pagada' AND vence > ?`).bind(hoy),
    db.prepare(`SELECT cliente_id, tipo, MAX(creado_en) AS ultimo FROM notificaciones
        WHERE tipo IN ('pago_proximo','pago_vencido','corte_servicio') AND creado_en >= date(?, '-30 days')
        GROUP BY cliente_id, tipo`).bind(hoy),
  ]);
  const deudaPor = new Map((deudas.results as any[]).map((d) => [d.cliente_id, d]));
  const pagadasFuturas = new Set((proximas.results as any[]).map((p) => `${p.cliente_id}:${p.periodo}`));
  const ultimoAviso = new Map((recientes.results as any[]).map((n) => [`${n.cliente_id}:${n.tipo}`, String(n.ultimo).slice(0, 10)]));
  const avisadoEn = (id: number, tipos: string[], dias: number) =>
    tipos.some((t) => { const u = ultimoAviso.get(`${id}:${t}`); return u !== undefined && diasEntre(u, hoy) < dias; });

  const avisos: Aviso[] = [];
  for (const c of clientes.results as any[]) {
    const tieneTelegram = Boolean(c.telegram_chat_id);
    if (!tieneTelegram && !c.telefono) continue;
    const canal = tieneTelegram ? 'telegram' : 'whatsapp';
    const nombre = `${c.nombres} ${c.apellidos}`.trim();
    const primer = String(c.nombres).trim().split(' ')[0].toLowerCase().replace(/^./, (x: string) => x.toUpperCase());
    const d = deudaPor.get(c.id);
    const deuda = d?.deuda ?? 0;
    const meses = d?.meses ?? 0;

    if (deuda > 0) {
      const atraso = diasEntre(d.ultima, hoy);
      if (atraso >= cfg.despues && atraso <= MAX_DIAS_ATRASO_AVISO && !avisadoEn(c.id, ['pago_vencido', 'corte_servicio'], VENTANA_VENCIDO)) {
        const corte = meses >= cfg.corte;
        avisos.push({
          cliente_id: c.id, cliente: nombre, canal, deuda_centavos: deuda, meses,
          tipo: corte ? 'corte_servicio' : 'pago_vencido',
          mensaje: corte
            ? `🚨 Hola ${primer}, tu pago del ${fechaCorta(d.ultima)} está vencido.\nAdeudas ${plural(meses, 'mes')} de servicio, total ${usd(deuda)}.\nPara evitar la suspensión del servicio, acércate a cancelar lo antes posible.\n— ${cfg.empresa}`
            : `⚠️ Hola ${primer}, tu pago del ${fechaCorta(d.ultima)} está vencido (${plural(atraso, 'día')} de atraso).\nAdeudas ${plural(meses, 'mes')}, total ${usd(deuda)}.\nPor favor realiza tu pago para mantener tu servicio activo.\n— ${cfg.empresa}`,
        });
        continue;
      }
    }

    const registro = String(c.fecha_registro).slice(0, 10);
    const proxima = sumarMeses(registro, mesesTranscurridos(registro, hoy) + 1, Number(registro.slice(8, 10)));
    const faltan = diasEntre(hoy, proxima);
    if (faltan > 0 && faltan <= cfg.antes && !pagadasFuturas.has(`${c.id}:${proxima.slice(0, 7)}`)
        && !avisadoEn(c.id, ['pago_proximo'], VENTANA_PROXIMO)) {
      let mensaje = `🔔 Hola ${primer}, te recordamos que tu fecha de pago es el ${fechaCorta(proxima)} (en ${plural(faltan, 'día', 'días')}).\nValor mensual: ${usd(c.precio_centavos)}.`;
      if (deuda > 0) mensaje += `\nAdemás tienes ${plural(meses, 'mes')} pendiente${meses === 1 ? '' : 's'} (${usd(deuda)}). Total a pagar: ${usd(deuda + c.precio_centavos)}.`;
      mensaje += `\n— ${cfg.empresa}`;
      avisos.push({ cliente_id: c.id, cliente: nombre, canal, tipo: 'pago_proximo', mensaje, deuda_centavos: deuda, meses });
    }
  }
  return avisos;
}

/** Guarda los avisos del día como notificaciones pendientes. */
export async function guardarAvisos(db: D1Database, avisos: Aviso[], usuarioId: number | null): Promise<number> {
  if (!avisos.length) return 0;
  const st = db.prepare(`INSERT INTO notificaciones (cliente_id, tipo, canal, mensaje, usuario_id, creado_en) VALUES (?, ?, ?, ?, ?, ?)`);
  const t = ahora();
  for (let i = 0; i < avisos.length; i += 100) {
    await db.batch(avisos.slice(i, i + 100).map((a) => st.bind(a.cliente_id, a.tipo, a.canal, a.mensaje, usuarioId, t)));
  }
  return avisos.length;
}

/** Envía por Telegram hasta `max` notificaciones pendientes. */
export async function enviarPendientesTelegram(db: D1Database, env: Env, max = ENVIOS_POR_EJECUCION) {
  if (!env.TELEGRAM_BOT_TOKEN) return { enviadas: 0, fallidas: 0, restantes: 0 };
  const pend = (await db.prepare(`SELECT n.id, n.mensaje, c.telegram_chat_id FROM notificaciones n JOIN clientes c ON c.id = n.cliente_id
      WHERE n.estado = 'pendiente' AND n.canal = 'telegram' AND c.telegram_chat_id IS NOT NULL ORDER BY n.id LIMIT ?`).bind(max + 1)
    .all<{ id: number; mensaje: string; telegram_chat_id: string }>()).results;
  const lote = pend.slice(0, max);
  const updates: D1PreparedStatement[] = [];
  let enviadas = 0, fallidas = 0;
  for (const n of lote) {
    const r = await enviarTelegram(env, n.telegram_chat_id, n.mensaje);
    if (r.ok) enviadas++; else fallidas++;
    updates.push(db.prepare(`UPDATE notificaciones SET estado = ?, error = ?, enviado_en = ? WHERE id = ?`)
      .bind(r.ok ? 'enviada' : 'fallida', r.error ?? null, r.ok ? ahora() : null, n.id));
  }
  if (updates.length) await db.batch(updates);
  return { enviadas, fallidas, restantes: Math.max(0, pend.length - lote.length) };
}

export async function avisosAutomaticosActivos(db: D1Database): Promise<boolean> {
  return (await config(db)).automaticos;
}
