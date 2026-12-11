import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requiere } from '../middleware';
import { ErrorUsuario, aCentavos, auditar, paginacion, texto } from '../lib/util';
import { ahora, esFecha, hoy } from '../lib/fechas';

const r = new Hono<AppEnv>();
r.use('*', requiere('gastos'));

const CATEGORIAS = ['Proveedores', 'Transporte', 'Mantenimiento', 'Oficina', 'Servicios', 'Otros'];
const METODOS = ['efectivo', 'transferencia', 'tarjeta', 'cheque', 'deposito'];
const TIPOS_ARCHIVO: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const MAX_ARCHIVO = 5 * 1024 * 1024;

function validar(b: Record<string, unknown>) {
  const fecha = texto(b.fecha, 10) ?? hoy();
  if (!esFecha(fecha)) throw new ErrorUsuario('Fecha no válida');
  const categoria = String(b.categoria ?? 'Otros');
  if (!CATEGORIAS.includes(categoria)) throw new ErrorUsuario('Categoría no válida');
  const descripcion = texto(b.descripcion, 300);
  if (!descripcion) throw new ErrorUsuario('La descripción es requerida');
  const metodo = String(b.metodo ?? 'efectivo');
  if (!METODOS.includes(metodo)) throw new ErrorUsuario('Método no válido');
  return { fecha, categoria, descripcion, metodo, monto: aCentavos(b.monto), proveedor: texto(b.proveedor, 150) };
}

r.get('/', async (c) => {
  const { page, size, offset } = paginacion(c, 5000);
  const where = ['1=1'];
  const params: unknown[] = [];
  const desde = c.req.query('desde'), hasta = c.req.query('hasta'), cat = c.req.query('categoria');
  if (desde && esFecha(desde)) { where.push('fecha >= ?'); params.push(desde); }
  if (hasta && esFecha(hasta)) { where.push('fecha <= ?'); params.push(hasta); }
  if (cat && CATEGORIAS.includes(cat)) { where.push('categoria = ?'); params.push(cat); }
  const base = `FROM gastos WHERE ${where.join(' AND ')}`;
  const [filas, tot] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT * ${base} ORDER BY fecha DESC, id DESC LIMIT ? OFFSET ?`).bind(...params, size, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(monto_centavos), 0) AS total ${base}`).bind(...params),
  ]);
  const t = tot.results[0] as { n: number; total: number };
  return c.json({ datos: filas.results, total: t.n, suma_centavos: t.total, page, size, categorias: CATEGORIAS, archivos: Boolean(c.env.ARCHIVOS) });
});

r.post('/', async (c) => {
  const g = validar(await c.req.json());
  const res = await c.env.DB.prepare(`INSERT INTO gastos (fecha, categoria, descripcion, monto_centavos, proveedor, metodo, usuario_id, creado_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(g.fecha, g.categoria, g.descripcion, g.monto, g.proveedor, g.metodo, c.get('usuario').id, ahora()).run();
  await auditar(c.env.DB, c.get('usuario').email, 'crear', 'gasto', res.meta.last_row_id, { monto: g.monto }).run();
  return c.json({ id: res.meta.last_row_id }, 201);
});

r.put('/:id{[0-9]+}', async (c) => {
  const id = Number(c.req.param('id'));
  const g = validar(await c.req.json());
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE gastos SET fecha = ?, categoria = ?, descripcion = ?, monto_centavos = ?, proveedor = ?, metodo = ? WHERE id = ?`)
      .bind(g.fecha, g.categoria, g.descripcion, g.monto, g.proveedor, g.metodo, id),
    auditar(c.env.DB, c.get('usuario').email, 'editar', 'gasto', id, { monto: g.monto }),
  ]);
  return c.json({ ok: true });
});

r.delete('/:id{[0-9]+}', async (c) => {
  const id = Number(c.req.param('id'));
  const g = await c.env.DB.prepare(`SELECT * FROM gastos WHERE id = ?`).bind(id).first<Record<string, unknown>>();
  if (!g) throw new ErrorUsuario('Gasto no encontrado', 404);
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM gastos WHERE id = ?`).bind(id),
    auditar(c.env.DB, c.get('usuario').email, 'borrar', 'gasto', id, g),
  ]);
  if (g.comprobante_key && c.env.ARCHIVOS) await c.env.ARCHIVOS.delete(String(g.comprobante_key));
  return c.json({ ok: true });
});

// Comprobante (foto o PDF) guardado en R2.
r.post('/:id{[0-9]+}/comprobante', async (c) => {
  if (!c.env.ARCHIVOS) throw new ErrorUsuario('El almacenamiento de archivos (R2) no está configurado');
  const id = Number(c.req.param('id'));
  const tipo = c.req.header('Content-Type')?.split(';')[0] ?? '';
  const ext = TIPOS_ARCHIVO[tipo];
  if (!ext) throw new ErrorUsuario('Solo se aceptan imágenes JPG, PNG, WEBP o PDF');
  const cuerpo = await c.req.arrayBuffer();
  if (cuerpo.byteLength > MAX_ARCHIVO) throw new ErrorUsuario('El archivo supera 5 MB');
  const key = `gastos/${id}-${crypto.randomUUID()}.${ext}`;
  await c.env.ARCHIVOS.put(key, cuerpo, { httpMetadata: { contentType: tipo } });
  const anterior = await c.env.DB.prepare(`SELECT comprobante_key FROM gastos WHERE id = ?`).bind(id).first<{ comprobante_key: string | null }>();
  await c.env.DB.prepare(`UPDATE gastos SET comprobante_key = ? WHERE id = ?`).bind(key, id).run();
  if (anterior?.comprobante_key) await c.env.ARCHIVOS.delete(anterior.comprobante_key);
  return c.json({ ok: true });
});

r.get('/:id{[0-9]+}/comprobante', async (c) => {
  const g = await c.env.DB.prepare(`SELECT comprobante_key FROM gastos WHERE id = ?`).bind(Number(c.req.param('id'))).first<{ comprobante_key: string | null }>();
  if (!g?.comprobante_key || !c.env.ARCHIVOS) throw new ErrorUsuario('Sin comprobante', 404);
  const obj = await c.env.ARCHIVOS.get(g.comprobante_key);
  if (!obj) throw new ErrorUsuario('Archivo no encontrado', 404);
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=300',
    },
  });
});

export default r;
