import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, fecha, hoyEC, periodoNombre, qs, usd, type Paginado, type Plan, type Sector } from '../api';
import { Campo, Cargando, Confirmar, ErrorCaja, Estado, Modal, Paginador, Vacio, useCarga, useDebounce, usePuede, useToast } from '../ui';
import { exportarExcel, leerArchivo } from '../excel';
import type { ClienteBreve } from './BuscarCliente';

type Cliente = ClienteBreve & {
  email: string | null; direccion: string | null; fecha_registro: string; fecha_nacimiento: string | null;
  sector_id: number | null; plan_id: number | null; precio_centavos: number | null; tiene_telegram: number;
};

export function estadoDeuda(meses: number, corte: number) {
  if (!meses) return <Estado texto="Al día" tipo="ok" />;
  if (meses >= corte) return <Estado texto={`${meses} meses · corte`} tipo="peligro" />;
  return <Estado texto={`${meses} mes${meses === 1 ? '' : 'es'}`} tipo="alerta" />;
}

export default function Clientes() {
  const { id } = useParams();
  const nav = useNavigate();
  const puede = usePuede();
  const [buscar, setBuscar] = useState('');
  const [filtros, setFiltros] = useState({ estado: 'activo', sector: '', plan: '', deuda: '' });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const [params, setParams] = useSearchParams();
  // Acceso directo "Nuevo cliente" (desde el ícono de la app): /clientes?nuevo=1
  const [editar, setEditar] = useState<Cliente | 'nuevo' | null>(() => (params.get('nuevo') && puede('clientes:escribir') ? 'nuevo' : null));
  const [importar, setImportar] = useState(false);
  const [exportando, setExportando] = useState(false);
  const toast = useToast();
  const q = useDebounce(buscar.trim(), 300);

  const catalogos = useCarga(() => Promise.all([api.get<Plan[]>('/planes'), api.get<Sector[]>('/sectores')]), []);
  const [planes, sectores] = catalogos.datos ?? [[], []];
  const lista = useCarga(
    () => api.get<Paginado<Cliente> & { meses_corte: number }>('/clientes' + qs({ q, ...filtros, page, size })),
    [q, filtros, page, size],
  );
  const cambiarFiltro = (k: keyof typeof filtros, v: string) => { setFiltros((f) => ({ ...f, [k]: v })); setPage(1); };

  async function exportar() {
    setExportando(true);
    try {
      const todo = await api.get<Paginado<Cliente>>('/clientes' + qs({ q, ...filtros, page: 1, size: 10000 }));
      await exportarExcel(`clientes-${hoyEC()}`, [
        { titulo: 'Cédula', valor: (c) => c.cedula, ancho: 14 },
        { titulo: 'Nombres', valor: (c) => c.nombres, ancho: 22 },
        { titulo: 'Apellidos', valor: (c) => c.apellidos, ancho: 22 },
        { titulo: 'Teléfono', valor: (c) => c.telefono, ancho: 14 },
        { titulo: 'Email', valor: (c) => c.email, ancho: 26 },
        { titulo: 'Dirección', valor: (c) => c.direccion, ancho: 24 },
        { titulo: 'Sector', valor: (c) => c.sector, ancho: 18 },
        { titulo: 'Plan', valor: (c) => c.plan, ancho: 18 },
        { titulo: 'Valor mensual', valor: (c) => (c.precio_centavos ?? 0) / 100, ancho: 12 },
        { titulo: 'Estado', valor: (c) => c.estado, ancho: 11 },
        { titulo: 'Fecha registro', valor: (c) => c.fecha_registro, ancho: 13 },
        { titulo: 'Meses adeudados', valor: (c) => c.meses_deuda, ancho: 10 },
        { titulo: 'Deuda', valor: (c) => c.deuda_centavos / 100, ancho: 10 },
      ], todo.datos);
      toast(`Se exportaron ${todo.datos.length} clientes`);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setExportando(false);
    }
  }

  const corte = lista.datos?.meses_corte ?? 3;
  return (
    <>
      <div className="cabecera">
        <div><h1>Clientes</h1><p>{lista.datos ? `${lista.datos.total} cliente(s) con los filtros actuales` : ' '}</p></div>
        <div className="acciones">
          <button className="btn btn-sec" onClick={exportar} disabled={exportando}>{exportando ? 'Exportando…' : 'Exportar Excel'}</button>
          {puede('clientes:escribir') && <button className="btn btn-sec" onClick={() => setImportar(true)}>Importar</button>}
          {puede('clientes:escribir') && <button className="btn" onClick={() => setEditar('nuevo')}>+ Nuevo cliente</button>}
        </div>
      </div>

      <div className="filtros">
        <input className="buscar" type="search" placeholder="Buscar nombre, cédula, teléfono, email…" value={buscar}
          onChange={(e) => { setBuscar(e.target.value); setPage(1); }} aria-label="Buscar" />
        <select value={filtros.estado} onChange={(e) => cambiarFiltro('estado', e.target.value)} aria-label="Estado">
          <option value="">Todos los estados</option><option value="activo">Activos</option>
          <option value="suspendido">Suspendidos</option><option value="inactivo">Inactivos</option>
        </select>
        <select value={filtros.deuda} onChange={(e) => cambiarFiltro('deuda', e.target.value)} aria-label="Deuda">
          <option value="">Con y sin deuda</option><option value="con">Con deuda</option>
          <option value="sin">Al día</option><option value="corte">En aviso de corte</option>
        </select>
        <select value={filtros.sector} onChange={(e) => cambiarFiltro('sector', e.target.value)} aria-label="Sector">
          <option value="">Todos los sectores</option>
          {sectores.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
        </select>
        <select value={filtros.plan} onChange={(e) => cambiarFiltro('plan', e.target.value)} aria-label="Plan">
          <option value="">Todos los planes</option>
          {planes.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select>
      </div>

      {lista.error && <ErrorCaja mensaje={lista.error} onReintentar={lista.recargar} />}
      <div className="tabla-caja" style={{ opacity: lista.cargando ? 0.6 : 1 }}>
        <table>
          <thead><tr><th>Cliente</th><th>Contacto</th><th>Plan</th><th>Sector</th><th>Estado de pago</th><th className="num">Deuda</th><th /></tr></thead>
          <tbody>
            {lista.datos?.datos.map((c) => (
              <tr key={c.id} className="fila-click" onClick={() => nav(`/clientes/${c.id}`)}>
                <td><strong>{c.apellidos} {c.nombres}</strong><span className="sub">{c.cedula}{c.estado !== 'activo' && ` · ${c.estado}`}</span></td>
                <td>{c.telefono ?? '—'}<span className="sub">{c.tiene_telegram ? '✓ Telegram' : c.email ?? ''}</span></td>
                <td>{c.plan ?? <em>Sin plan</em>}<span className="sub">{c.precio_centavos ? usd(c.precio_centavos) + '/mes' : ''}</span></td>
                <td>{c.sector ?? '—'}</td>
                <td>{estadoDeuda(c.meses_deuda, corte)}</td>
                <td className="num">{c.deuda_centavos ? usd(c.deuda_centavos) : '—'}</td>
                <td className="acc" onClick={(e) => e.stopPropagation()}>
                  {puede('pagos:registrar') && c.estado !== 'inactivo' && <Link className="btn btn-sec btn-chico" to={`/cobrar/${c.id}`}>Cobrar</Link>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {lista.datos && !lista.datos.datos.length && <Vacio>No hay clientes con estos filtros.</Vacio>}
        {!lista.datos && lista.cargando && <Cargando />}
      </div>
      {lista.datos && (
        <div className="paginador">
          <select value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(1); }} style={{ width: 'auto' }} aria-label="Filas por página">
            {[25, 50, 100].map((n) => <option key={n} value={n}>{n} por página</option>)}
          </select>
          <Paginador page={page} size={size} total={lista.datos.total} onPage={setPage} />
        </div>
      )}

      {editar && <FormCliente cliente={editar === 'nuevo' ? null : editar} planes={planes} sectores={sectores}
        onCerrar={() => { setEditar(null); if (params.get('nuevo')) setParams({}, { replace: true }); }}
        onGuardado={() => { setEditar(null); if (params.get('nuevo')) setParams({}, { replace: true }); lista.recargar(); }} />}
      {importar && <ImportarClientes onCerrar={() => setImportar(false)} onListo={lista.recargar} />}
      {id && <DetalleCliente id={Number(id)} planes={planes} sectores={sectores} onCerrar={() => nav('/clientes')}
        onCambio={lista.recargar} onEditar={(c) => setEditar(c)} />}
    </>
  );
}

// ---------- Formulario ----------
function FormCliente({ cliente, planes, sectores, onCerrar, onGuardado }: {
  cliente: Cliente | null; planes: Plan[]; sectores: Sector[]; onCerrar: () => void; onGuardado: () => void;
}) {
  const nuevo = !cliente;
  const [f, setF] = useState({
    cedula: cliente?.cedula ?? '', nombres: cliente?.nombres ?? '', apellidos: cliente?.apellidos ?? '',
    telefono: cliente?.telefono ?? '', email: cliente?.email ?? '', direccion: cliente?.direccion ?? '',
    sector_id: cliente?.sector_id ? String(cliente.sector_id) : '', plan_id: '', estado: cliente?.estado ?? 'activo',
    fecha_registro: cliente?.fecha_registro ?? hoyEC(), fecha_nacimiento: cliente?.fecha_nacimiento ?? '',
  });
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState('');
  const [guardando, setGuardando] = useState(false);
  const toast = useToast();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setGuardando(true); setErrores({}); setGeneral('');
    try {
      const cuerpo = { ...f, sector_id: f.sector_id || null, fecha_nacimiento: f.fecha_nacimiento || null };
      if (nuevo) await api.post('/clientes', cuerpo);
      else await api.put(`/clientes/${cliente!.id}`, cuerpo);
      toast(nuevo ? 'Cliente creado' : 'Cambios guardados');
      onGuardado();
    } catch (err) {
      if (err instanceof ApiError && err.campos) setErrores(err.campos);
      setGeneral((err as Error).message);
      setGuardando(false);
    }
  }
  const activos = planes.filter((p) => p.activo);
  return (
    <Modal titulo={nuevo ? 'Nuevo cliente' : 'Editar cliente'} onCerrar={onCerrar} ancho={720} pie={<>
      <button className="btn btn-sec" onClick={onCerrar}>Cancelar</button>
      <button className="btn" form="form-cliente" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
    </>}>
      <form id="form-cliente" className="form" onSubmit={guardar}>
        <Campo etiqueta="Cédula o RUC *" error={errores.cedula}><input value={f.cedula} onChange={set('cedula')} inputMode="numeric" maxLength={13} required autoFocus={nuevo} /></Campo>
        <Campo etiqueta="Nombres *" error={errores.nombres}><input value={f.nombres} onChange={set('nombres')} required /></Campo>
        <Campo etiqueta="Apellidos *" error={errores.apellidos}><input value={f.apellidos} onChange={set('apellidos')} required /></Campo>
        <Campo etiqueta="Teléfono / WhatsApp" error={errores.telefono}><input value={f.telefono} onChange={set('telefono')} inputMode="tel" placeholder="09xxxxxxxx" /></Campo>
        <Campo etiqueta="Email" error={errores.email}><input type="email" value={f.email} onChange={set('email')} /></Campo>
        <Campo etiqueta="Sector" error={errores.sector_id}>
          <select value={f.sector_id} onChange={set('sector_id')}>
            <option value="">— Sin sector —</option>
            {sectores.filter((s) => s.activo || String(s.id) === f.sector_id).map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
          </select>
        </Campo>
        <Campo etiqueta="Dirección" error={errores.direccion}><input value={f.direccion} onChange={set('direccion')} /></Campo>
        {nuevo && (
          <Campo etiqueta="Plan *" error={errores.plan_id}>
            <select value={f.plan_id} onChange={set('plan_id')} required>
              <option value="">— Elija un plan —</option>
              {activos.map((p) => <option key={p.id} value={p.id}>{p.nombre} · {usd(p.precio_centavos)}</option>)}
            </select>
          </Campo>
        )}
        <Campo etiqueta="Fecha de registro (instalación)" error={errores.fecha_registro}
          ayuda="Cada mes se cobra el mismo día de esta fecha.">
          <input type="date" value={f.fecha_registro} onChange={set('fecha_registro')} max={hoyEC()} />
        </Campo>
        <Campo etiqueta="Fecha de nacimiento" error={errores.fecha_nacimiento}><input type="date" value={f.fecha_nacimiento} onChange={set('fecha_nacimiento')} max={hoyEC()} /></Campo>
        {!nuevo && (
          <Campo etiqueta="Estado" error={errores.estado} ayuda="Suspendido o inactivo: no se generan nuevas cuotas.">
            <select value={f.estado} onChange={set('estado')}>
              <option value="activo">Activo</option><option value="suspendido">Suspendido</option><option value="inactivo">Inactivo (retirado)</option>
            </select>
          </Campo>
        )}
      </form>
      {general && <p className="error">{general}</p>}
    </Modal>
  );
}

// ---------- Detalle ----------
interface Detalle {
  cliente: Cliente & { telegram_chat_id: string | null; notas: string | null };
  planes: { id: number; plan_id: number; plan: string; precio_centavos: number; desde: string; hasta: string | null }[];
  cuotas: { id: number; periodo: string; vence: string; monto_centavos: number; pagado_centavos: number; estado: string }[];
  pagos: { id: number; numero: string; fecha: string; monto_centavos: number; metodo: string; estado: string }[];
}

function DetalleCliente({ id, planes, onCerrar, onCambio, onEditar }: {
  id: number; planes: Plan[]; sectores: Sector[]; onCerrar: () => void; onCambio: () => void; onEditar: (c: Cliente) => void;
}) {
  const puede = usePuede();
  const toast = useToast();
  const nav = useNavigate();
  const { datos: d, error, recargar } = useCarga(() => api.get<Detalle>(`/clientes/${id}`), [id]);
  const [cambioPlan, setCambioPlan] = useState(false);
  const [borrar, setBorrar] = useState(false);
  const [plan, setPlan] = useState({ plan_id: '', desde: hoyEC() });
  const hoy = hoyEC();
  const deuda = d?.cuotas.filter((q) => q.estado === 'pendiente' && q.vence <= hoy).reduce((s, q) => s + q.monto_centavos - q.pagado_centavos, 0) ?? 0;
  const c = d?.cliente;
  return (
    <Modal titulo={c ? `${c.nombres} ${c.apellidos}` : 'Cliente'} onCerrar={onCerrar} ancho={820} pie={c && <>
      {puede('clientes:borrar') && <button className="btn btn-sec" onClick={() => setBorrar(true)}>Borrar</button>}
      {puede('clientes:escribir') && <button className="btn btn-sec" onClick={() => setCambioPlan(true)}>Cambiar plan</button>}
      {puede('clientes:escribir') && <button className="btn btn-sec" onClick={() => { onEditar(c as Cliente); onCerrar(); }}>Editar datos</button>}
      {puede('pagos:registrar') && c.estado !== 'inactivo' && <button className="btn" onClick={() => nav(`/cobrar/${id}`)}>Cobrar</button>}
    </>}>
      {error && <ErrorCaja mensaje={error} onReintentar={recargar} />}
      {!d && !error && <Cargando />}
      {d && c && (
        <>
          <div className="rejilla rejilla-2">
            <dl className="datos">
              <dt>Cédula</dt><dd>{c.cedula}</dd>
              <dt>Teléfono</dt><dd>{c.telefono ?? '—'}</dd>
              <dt>Email</dt><dd>{c.email ?? '—'}</dd>
              <dt>Dirección</dt><dd>{c.direccion ?? '—'}</dd>
              <dt>Sector</dt><dd>{c.sector ?? '—'}</dd>
            </dl>
            <dl className="datos">
              <dt>Estado</dt><dd><Estado texto={c.estado} tipo={c.estado === 'activo' ? 'ok' : 'neutro'} /></dd>
              <dt>Plan</dt><dd>{d.planes.find((p) => !p.hasta)?.plan ?? 'Sin plan'} · {usd(d.planes.find((p) => !p.hasta)?.precio_centavos)}</dd>
              <dt>Registro</dt><dd>{fecha(c.fecha_registro)} (paga cada día {Number(c.fecha_registro.slice(8, 10))})</dd>
              <dt>Telegram</dt><dd>{c.telegram_chat_id ? '✓ Vinculado' : 'No vinculado'}</dd>
              <dt>Deuda</dt><dd><strong className={deuda ? 'error' : ''}>{usd(deuda)}</strong></dd>
            </dl>
          </div>
          <h3>Cuotas recientes</h3>
          <div className="tabla-caja" style={{ boxShadow: 'none', maxHeight: 260 }}>
            <table>
              <thead><tr><th>Mes</th><th>Vence</th><th className="num">Valor</th><th className="num">Pagado</th><th>Estado</th></tr></thead>
              <tbody>{d.cuotas.map((q) => (
                <tr key={q.id}>
                  <td>{periodoNombre(q.periodo)}</td><td>{fecha(q.vence)}</td>
                  <td className="num">{usd(q.monto_centavos)}</td><td className="num">{usd(q.pagado_centavos)}</td>
                  <td>{q.estado === 'pagada' ? <Estado texto="Pagada" tipo="ok" /> : q.vence > hoy ? <Estado texto="Por vencer" tipo="neutro" />
                    : <Estado texto={q.pagado_centavos ? 'Pago parcial' : 'Vencida'} tipo="peligro" />}</td>
                </tr>
              ))}</tbody>
            </table>
            {!d.cuotas.length && <Vacio>Aún no tiene cuotas.</Vacio>}
          </div>
          <h3>Pagos</h3>
          <div className="tabla-caja" style={{ boxShadow: 'none', maxHeight: 220 }}>
            <table>
              <tbody>{d.pagos.map((p) => (
                <tr key={p.id} className={p.estado === 'anulado' ? 'anulado' : ''}>
                  <td>{p.numero}</td><td>{fecha(p.fecha)}</td><td>{p.metodo}</td>
                  <td className="num">{usd(p.monto_centavos)}</td><td className="acc"><Link to={`/comprobante/${p.id}`}>Ver</Link></td>
                </tr>
              ))}</tbody>
            </table>
            {!d.pagos.length && <Vacio>Sin pagos registrados.</Vacio>}
          </div>
          <h3>Historial de planes</h3>
          <ul style={{ margin: 0 }}>{d.planes.map((p) => <li key={p.id}>{p.plan} ({usd(p.precio_centavos)}) desde {fecha(p.desde)}{p.hasta ? ` hasta ${fecha(p.hasta)}` : ' · actual'}</li>)}</ul>
        </>
      )}
      {cambioPlan && (
        <Confirmar titulo="Cambiar plan" textoBoton="Cambiar plan" onCerrar={() => setCambioPlan(false)}
          mensaje={<div className="form">
            <Campo etiqueta="Nuevo plan">
              <select value={plan.plan_id} onChange={(e) => setPlan({ ...plan, plan_id: e.target.value })}>
                <option value="">— Elija —</option>
                {planes.filter((p) => p.activo).map((p) => <option key={p.id} value={p.id}>{p.nombre} · {usd(p.precio_centavos)}</option>)}
              </select>
            </Campo>
            <Campo etiqueta="Desde" ayuda="Las cuotas sin pagar desde esta fecha toman el nuevo valor.">
              <input type="date" value={plan.desde} onChange={(e) => setPlan({ ...plan, desde: e.target.value })} />
            </Campo>
          </div>}
          onConfirmar={async () => {
            if (!plan.plan_id) throw new Error('Elija un plan');
            await api.put(`/clientes/${id}/plan`, { plan_id: Number(plan.plan_id), desde: plan.desde });
            toast('Plan actualizado'); recargar(); onCambio();
          }} />
      )}
      {borrar && (
        <Confirmar titulo="Borrar cliente" peligro textoBoton="Borrar definitivamente" onCerrar={() => setBorrar(false)}
          mensaje="Solo se pueden borrar clientes sin pagos (por ejemplo, creados por error). Si el cliente se retiró, cámbielo a “Inactivo”."
          onConfirmar={async () => { await api.del(`/clientes/${id}`); toast('Cliente borrado'); onCambio(); onCerrar(); }} />
      )}
    </Modal>
  );
}

// ---------- Importar ----------
function ImportarClientes({ onCerrar, onListo }: { onCerrar: () => void; onListo: () => void }) {
  const [resultado, setResultado] = useState<{ importados: number; errores: { fila: number; error: string }[] } | null>(null);
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState('');

  async function plantilla() {
    await exportarExcel('plantilla-clientes', [
      { titulo: 'cedula', valor: (f: string[]) => f[0] }, { titulo: 'nombres', valor: (f) => f[1] },
      { titulo: 'apellidos', valor: (f) => f[2] }, { titulo: 'telefono', valor: (f) => f[3] },
      { titulo: 'email', valor: (f) => f[4] }, { titulo: 'direccion', valor: (f) => f[5] },
      { titulo: 'sector', valor: (f) => f[6] }, { titulo: 'plan', valor: (f) => f[7] },
      { titulo: 'fecha_registro', valor: (f) => f[8] }, { titulo: 'fecha_nacimiento', valor: (f) => f[9] },
    ], [['0102030405', 'Juan Carlos', 'Pérez López', '0991234567', 'juan@correo.com', 'Calle 1', 'Tambo', 'Plan familiar', hoyEC(), '1990-05-20']]);
  }

  async function subir(archivo: File) {
    setProcesando(true); setError(''); setResultado(null);
    try {
      const filas = await leerArchivo(archivo);
      const total = { importados: 0, errores: [] as { fila: number; error: string }[] };
      for (let i = 0; i < filas.length; i += 500) {
        const r = await api.post<typeof total>('/clientes/importar', { filas: filas.slice(i, i + 500) });
        total.importados += r.importados;
        total.errores.push(...r.errores.map((e) => ({ ...e, fila: e.fila + i })));
      }
      setResultado(total);
      if (total.importados) onListo();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProcesando(false);
    }
  }
  return (
    <Modal titulo="Importar clientes" onCerrar={onCerrar} ancho={640} pie={<button className="btn btn-sec" onClick={onCerrar}>Cerrar</button>}>
      <div className="nota">
        Archivo <strong>Excel (.xlsx)</strong> o <strong>CSV</strong> (separado por coma o punto y coma) con las columnas:
        cedula, nombres, apellidos, telefono, email, direccion, sector, plan, fecha_registro (AAAA-MM-DD), fecha_nacimiento.
        Obligatorias: cedula, nombres, apellidos y plan (con el mismo nombre que en Configuración). Las cédulas que ya existen se omiten.
      </div>
      <div className="acciones">
        <button className="btn btn-sec" onClick={plantilla}>Descargar plantilla</button>
        <label className="btn">
          {procesando ? 'Importando…' : 'Elegir archivo'}
          <input type="file" accept=".xlsx,.csv,.txt" hidden disabled={procesando}
            onChange={(e) => { const a = e.target.files?.[0]; if (a) subir(a); e.target.value = ''; }} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {resultado && (
        <>
          <p><strong>{resultado.importados}</strong> cliente(s) importados. {resultado.errores.length > 0 && <span className="error">{resultado.errores.length} fila(s) con problemas:</span>}</p>
          {resultado.errores.length > 0 && (
            <div className="tabla-caja" style={{ maxHeight: 240, boxShadow: 'none' }}>
              <table><tbody>{resultado.errores.map((e) => <tr key={e.fila}><td>Fila {e.fila}</td><td>{e.error}</td></tr>)}</tbody></table>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
