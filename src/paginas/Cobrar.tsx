import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, hoyEC, METODOS, usd } from '../api';
import { Campo, Cargando, ErrorCaja, Estado, useCarga, useToast } from '../ui';
import BuscarCliente from './BuscarCliente';

interface Cobro {
  cliente: { id: number; cedula: string; nombres: string; apellidos: string; estado: string; plan: string | null; precio_centavos: number | null; telefono: string | null };
  cuotas: { id: number | null; periodo: string; nombre: string; vence: string; monto_centavos: number; pagado_centavos: number; vencida: boolean; futura: boolean }[];
  deuda_centavos: number;
}

export default function Cobrar() {
  const { clienteId } = useParams();
  const nav = useNavigate();
  return (
    <>
      <div className="cabecera"><div><h1>Cobrar</h1><p>Registrar el pago de uno o varios meses.</p></div></div>
      {!clienteId && (
        <div className="tarjeta">
          <h3>¿A quién se cobra?</h3>
          <BuscarCliente autoFocus onElegir={(c) => nav(`/cobrar/${c.id}`)} />
        </div>
      )}
      {clienteId && <FormCobro key={clienteId} clienteId={Number(clienteId)} />}
    </>
  );
}

function FormCobro({ clienteId }: { clienteId: number }) {
  const nav = useNavigate();
  const toast = useToast();
  const { datos: d, error, recargar } = useCarga(() => api.get<Cobro>(`/pagos/cobro/${clienteId}`), [clienteId]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [montoManual, setMontoManual] = useState('');
  const [metodo, setMetodo] = useState('efectivo');
  const [referencia, setReferencia] = useState('');
  const [fechaPago, setFechaPago] = useState(hoyEC());
  const [obs, setObs] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [errorEnvio, setErrorEnvio] = useState('');
  // Una clave por intento: si se pulsa dos veces o se reintenta, el servidor no duplica el pago.
  const [idem, setIdem] = useState(() => crypto.randomUUID());

  // Por defecto se marcan los meses vencidos.
  useEffect(() => {
    if (d) setSel(new Set(d.cuotas.filter((q) => q.vencida).map((q) => q.periodo)));
  }, [d]);

  const total = useMemo(() => (d?.cuotas ?? []).filter((q) => sel.has(q.periodo)).reduce((s, q) => s + q.monto_centavos - q.pagado_centavos, 0), [d, sel]);
  const monto = montoManual ? Math.round(Number(montoManual.replace(',', '.')) * 100) : total;
  const r = useMemo(() => resumen(d?.cuotas ?? [], sel, Number.isNaN(monto) ? 0 : Math.max(0, Math.min(monto, total))), [d, sel, monto, total]);

  /** Selecciona los primeros N meses (los más antiguos primero). */
  function elegirCantidad(n: number) {
    if (!d) return;
    const max = d.cuotas.length;
    const k = Math.max(0, Math.min(max, n));
    setSel(new Set(d.cuotas.slice(0, k).map((q) => q.periodo)));
    setMontoManual('');
  }

  function alternar(periodo: string) {
    if (!d) return;
    // Los meses se pagan en orden: marcar uno marca los anteriores; desmarcar uno desmarca los siguientes.
    const orden = d.cuotas.map((q) => q.periodo);
    const i = orden.indexOf(periodo);
    const nuevo = new Set<string>();
    const marcar = !sel.has(periodo);
    orden.forEach((p, j) => { if (marcar ? j <= i : j < i && sel.has(p)) nuevo.add(p); });
    setSel(nuevo);
    setMontoManual('');
  }

  async function registrar() {
    setEnviando(true); setErrorEnvio('');
    try {
      const r = await api.post<{ id: number; numero: string; repetido?: boolean }>('/pagos', {
        cliente_id: clienteId, periodos: [...sel], monto: montoManual ? montoManual.replace(',', '.') : null,
        metodo, referencia, fecha: fechaPago, observaciones: obs, idem_key: idem,
      });
      toast(r.repetido ? `Este pago ya estaba registrado (${r.numero})` : `Pago registrado: ${r.numero}`);
      nav(`/comprobante/${r.id}`);
    } catch (e) {
      setErrorEnvio((e as Error).message);
      setIdem(crypto.randomUUID());
      recargar();
    } finally {
      setEnviando(false);
    }
  }

  if (error) return <ErrorCaja mensaje={error} onReintentar={recargar} />;
  if (!d) return <Cargando />;
  const c = d.cliente;
  const invalido = !sel.size || monto <= 0 || monto > total || Number.isNaN(monto);
  return (
    <div className="rejilla rejilla-2" style={{ alignItems: 'start' }}>
      <div className="tarjeta">
        <div className="cabecera" style={{ marginBottom: '.6rem' }}>
          <div>
            <h2>{c.nombres} {c.apellidos}</h2>
            <span className="sub">{c.cedula} · {c.plan ?? 'Sin plan'} {c.precio_centavos ? `· ${usd(c.precio_centavos)}/mes` : ''}</span>
          </div>
          <Link to="/cobrar" className="btn btn-sec btn-chico">Cambiar cliente</Link>
        </div>
        {c.estado !== 'activo' && <p className="nota">Cliente {c.estado}: no se generan cuotas nuevas.</p>}
        <div className={`estado-cuenta ${r.mesesDebe ? 'debe' : 'al-dia'}`}>
          {r.mesesDebe
            ? <>Debe <strong>{r.mesesDebe} {r.mesesDebe === 1 ? 'mes' : 'meses'}</strong> · <strong>{usd(d.deuda_centavos)}</strong></>
            : <>✓ Está al día</>}
        </div>
        <div className="lista-cuotas">
          {d.cuotas.map((q) => (
            <label key={q.periodo} className={`cuota ${sel.has(q.periodo) ? 'sel' : ''}`}>
              <input type="checkbox" checked={sel.has(q.periodo)} onChange={() => alternar(q.periodo)} />
              <span className="nombre">{q.nombre}<span className="sub">vence {q.vence.split('-').reverse().join('/')}</span></span>
              {q.vencida ? <Estado texto={q.pagado_centavos ? 'Parcial' : 'Vencida'} tipo="peligro" /> : <Estado texto="Adelanto" tipo="neutro" />}
              <strong style={{ minWidth: 80, textAlign: 'right' }}>{usd(q.monto_centavos - q.pagado_centavos)}</strong>
            </label>
          ))}
          {!d.cuotas.length && <p>No hay meses pendientes.</p>}
        </div>
      </div>

      <div className="tarjeta">
        <h3>Pago</h3>
        <Campo etiqueta="¿Cuántos meses paga?">
          <div className="contador-meses">
            <button type="button" className="btn btn-sec" onClick={() => elegirCantidad(sel.size - 1)} disabled={!sel.size} aria-label="Un mes menos">−</button>
            <input inputMode="numeric" value={sel.size} onChange={(e) => elegirCantidad(Number(e.target.value.replace(/\D/g, '')) || 0)} aria-label="Meses a pagar" />
            <button type="button" className="btn btn-sec" onClick={() => elegirCantidad(sel.size + 1)} disabled={sel.size >= d.cuotas.length} aria-label="Un mes más">+</button>
          </div>
        </Campo>
        <div className="atajos-meses">
          {r.mesesDebe > 0 && <button type="button" className="chip" onClick={() => elegirCantidad(r.mesesDebe)}>Todo lo vencido ({r.mesesDebe})</button>}
          {d.cuotas.length > r.mesesDebe && <button type="button" className="chip" onClick={() => elegirCantidad(r.mesesDebe + 1)}>Vencido + 1 adelanto</button>}
        </div>

        <dl className="resumen-cobro">
          <dt>Meses a pagar</dt>
          <dd>{sel.size ? `${sel.size} ${sel.size === 1 ? 'mes' : 'meses'}` : '—'}</dd>
          {r.detallePrecio && <><dt>Cálculo</dt><dd className="sub">{r.detallePrecio}</dd></>}
          <dt>Total de esos meses</dt><dd><strong>{usd(total)}</strong></dd>
          <dt>Recibe</dt><dd><strong>{usd(Number.isNaN(monto) ? 0 : monto)}</strong></dd>
          {r.parcial && <><dt>Abono parcial</dt><dd className="sub">{r.parcial.nombre}: abona {usd(r.parcial.abona)}, quedan {usd(r.parcial.queda)}</dd></>}
          {r.adelantados > 0 && <><dt>Por adelantado</dt><dd>{r.adelantados} {r.adelantados === 1 ? 'mes' : 'meses'}</dd></>}
        </dl>
        <div className={`saldo-final ${r.saldoDespues ? 'debe' : 'al-dia'}`}>
          {r.saldoDespues
            ? <>Después de este pago sigue debiendo <strong>{usd(r.saldoDespues)}</strong><span>{r.mesesDespues} {r.mesesDespues === 1 ? 'mes vencido' : 'meses vencidos'}{r.mesesDespuesNombres ? `: ${r.mesesDespuesNombres}` : ''}</span></>
            : <>✓ Con este pago queda <strong>al día</strong></>}
        </div>
        <div className="form" style={{ marginTop: '1rem' }}>
          <Campo etiqueta="Monto recibido" ayuda={`Deje vacío para cobrar ${usd(total)}. Un monto menor queda como pago parcial.`}>
            <input inputMode="decimal" value={montoManual} onChange={(e) => setMontoManual(e.target.value)} placeholder={(total / 100).toFixed(2)} />
          </Campo>
          <Campo etiqueta="Método">
            <select value={metodo} onChange={(e) => setMetodo(e.target.value)}>
              {Object.entries(METODOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Campo>
          {metodo !== 'efectivo' && (
            <Campo etiqueta="Referencia / N.º de transacción"><input value={referencia} onChange={(e) => setReferencia(e.target.value)} /></Campo>
          )}
          <Campo etiqueta="Fecha del pago"><input type="date" value={fechaPago} max={hoyEC()} onChange={(e) => setFechaPago(e.target.value)} /></Campo>
          <Campo etiqueta="Observaciones"><input value={obs} onChange={(e) => setObs(e.target.value)} /></Campo>
        </div>
        {monto > total && <p className="error">El monto supera lo seleccionado ({usd(total)}). Marque más meses.</p>}
        {errorEnvio && <p className="error">{errorEnvio}</p>}
        <button className="btn btn-ok" style={{ width: '100%', marginTop: '1rem', minHeight: 46 }} disabled={invalido || enviando} onClick={registrar}>
          {enviando ? 'Registrando…' : `Registrar pago de ${usd(monto)}`}
        </button>
      </div>
    </div>
  );
}

type Cuota = Cobro['cuotas'][number];

/**
 * Lo que pasa con la cuenta del cliente si paga `monto` por los meses elegidos.
 * Reparte igual que el servidor: primero el mes más antiguo.
 */
function resumen(cuotas: Cuota[], sel: Set<string>, monto: number) {
  const falta = (q: Cuota) => q.monto_centavos - q.pagado_centavos;
  const elegidas = cuotas.filter((q) => sel.has(q.periodo));
  const aplica = new Map<string, number>();
  let resto = monto;
  for (const q of elegidas) {
    const a = Math.min(falta(q), Math.max(resto, 0));
    aplica.set(q.periodo, a);
    resto -= a;
  }
  const vencidas = cuotas.filter((q) => q.vencida);
  const quedan = vencidas.map((q) => ({ q, queda: falta(q) - (aplica.get(q.periodo) ?? 0) })).filter((x) => x.queda > 0);
  const parcialQ = elegidas.find((q) => (aplica.get(q.periodo) ?? 0) > 0 && (aplica.get(q.periodo) ?? 0) < falta(q));
  // "3 × $15,00" si todos los meses valen lo mismo; si no, el detalle por mes.
  const valores = elegidas.map(falta);
  const iguales = valores.length > 1 && valores.every((v) => v === valores[0]);
  const detallePrecio = !valores.length ? '' : iguales
    ? `${valores.length} × ${usd(valores[0])}`
    : valores.length > 1 ? elegidas.map((q) => `${q.nombre.split(' ')[0]} ${usd(falta(q))}`).join(' + ') : '';
  return {
    mesesDebe: vencidas.length,
    saldoDespues: quedan.reduce((s, x) => s + x.queda, 0),
    mesesDespues: quedan.length,
    mesesDespuesNombres: quedan.length <= 4 ? quedan.map((x) => x.q.nombre).join(', ') : '',
    parcial: parcialQ ? { nombre: parcialQ.nombre, abona: aplica.get(parcialQ.periodo) ?? 0, queda: falta(parcialQ) - (aplica.get(parcialQ.periodo) ?? 0) } : null,
    adelantados: elegidas.filter((q) => !q.vencida && (aplica.get(q.periodo) ?? 0) >= falta(q)).length,
    detallePrecio,
  };
}
