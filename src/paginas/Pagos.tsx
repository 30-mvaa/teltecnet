import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fecha, hoyEC, METODOS, periodoNombre, qs, usd, type Paginado } from '../api';
import { Cargando, Confirmar, ErrorCaja, Estado, Paginador, Vacio, useCarga, useDebounce, usePuede, useToast } from '../ui';
import { exportarExcel } from '../excel';

interface Pago {
  id: number; numero: string; fecha: string; monto_centavos: number; metodo: string; referencia: string | null;
  estado: string; cliente_id: number; cedula: string; cliente: string; periodos: string | null;
}

const inicioMes = () => hoyEC().slice(0, 8) + '01';

export default function Pagos() {
  const puede = usePuede();
  const toast = useToast();
  const [f, setF] = useState({ desde: inicioMes(), hasta: hoyEC(), metodo: '', estado: 'valido' });
  const [buscar, setBuscar] = useState('');
  const [page, setPage] = useState(1);
  const [anular, setAnular] = useState<Pago | null>(null);
  const q = useDebounce(buscar.trim(), 300);
  const lista = useCarga(() => api.get<Paginado<Pago>>('/pagos' + qs({ ...f, q, page, size: 50 })), [f, q, page]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  const meses = (p: Pago) => (p.periodos ? p.periodos.split(',').sort().map(periodoNombre).join(', ') : '—');

  async function exportar() {
    try {
      const todo = await api.get<Paginado<Pago>>('/pagos' + qs({ ...f, q, page: 1, size: 5000 }));
      await exportarExcel(`pagos-${f.desde}-a-${f.hasta}`, [
        { titulo: 'N.º', valor: (p) => p.numero, ancho: 20 }, { titulo: 'Fecha', valor: (p) => p.fecha, ancho: 12 },
        { titulo: 'Cédula', valor: (p) => p.cedula, ancho: 14 }, { titulo: 'Cliente', valor: (p) => p.cliente, ancho: 32 },
        { titulo: 'Meses', valor: meses, ancho: 36 }, { titulo: 'Método', valor: (p) => METODOS[p.metodo], ancho: 14 },
        { titulo: 'Referencia', valor: (p) => p.referencia, ancho: 16 }, { titulo: 'Estado', valor: (p) => p.estado, ancho: 10 },
        { titulo: 'Monto', valor: (p) => p.monto_centavos / 100, ancho: 10 },
      ], todo.datos);
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  return (
    <>
      <div className="cabecera">
        <div>
          <h1>{lista.datos?.solo_mios ? 'Mis cobros' : 'Pagos'}</h1>
          <p>{lista.datos ? `${lista.datos.total} pago(s) · total válido ${usd(lista.datos.suma_centavos)}${lista.datos.solo_mios ? ' · solo los que usted registró' : ''}` : ' '}</p>
        </div>
        <div className="acciones">
          <button className="btn btn-sec" onClick={exportar}>Exportar Excel</button>
          <Link className="btn" to="/cobrar">+ Cobrar</Link>
        </div>
      </div>
      <div className="filtros">
        <input className="buscar" type="search" placeholder="Cliente, cédula o N.º de comprobante" value={buscar} onChange={(e) => { setBuscar(e.target.value); setPage(1); }} />
        <label className="campo"><span>Desde</span><input type="date" value={f.desde} onChange={set('desde')} /></label>
        <label className="campo"><span>Hasta</span><input type="date" value={f.hasta} onChange={set('hasta')} /></label>
        <label className="campo"><span>Método</span>
          <select value={f.metodo} onChange={set('metodo')}><option value="">Todos</option>{Object.entries(METODOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="campo"><span>Estado</span>
          <select value={f.estado} onChange={set('estado')}><option value="">Todos</option><option value="valido">Válidos</option><option value="anulado">Anulados</option></select>
        </label>
      </div>
      {lista.error && <ErrorCaja mensaje={lista.error} onReintentar={lista.recargar} />}
      <div className="tabla-caja" style={{ opacity: lista.cargando ? 0.6 : 1 }}>
        <table>
          <thead><tr><th>Comprobante</th><th>Cliente</th><th>Meses</th><th>Método</th><th className="num">Monto</th><th /></tr></thead>
          <tbody>
            {lista.datos?.datos.map((p) => (
              <tr key={p.id} className={p.estado === 'anulado' ? 'anulado' : ''}>
                <td>{p.numero}<span className="sub">{fecha(p.fecha)}</span></td>
                <td>{p.cliente}<span className="sub">{p.cedula}</span></td>
                <td>{meses(p)}</td>
                <td>{METODOS[p.metodo]}{p.referencia && <span className="sub">{p.referencia}</span>}</td>
                <td className="num">{usd(p.monto_centavos)}</td>
                <td className="acc">
                  <Link className="btn btn-sec btn-chico" to={`/comprobante/${p.id}`}>Comprobante</Link>{' '}
                  {p.estado === 'anulado' ? <Estado texto="Anulado" tipo="neutro" />
                    : puede('pagos:anular') && <button className="btn btn-sec btn-chico" onClick={() => setAnular(p)}>Anular</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {lista.datos && !lista.datos.datos.length && <Vacio>No hay pagos en este rango.</Vacio>}
        {!lista.datos && <Cargando />}
      </div>
      {lista.datos && <Paginador page={page} size={50} total={lista.datos.total} onPage={setPage} />}
      {anular && (
        <Confirmar titulo={`Anular pago ${anular.numero}`} peligro pedirMotivo textoBoton="Anular pago" onCerrar={() => setAnular(null)}
          mensaje={<p>Se anulará el pago de <strong>{usd(anular.monto_centavos)}</strong> de {anular.cliente}. Los meses que cubría volverán a quedar pendientes. El comprobante se conserva marcado como ANULADO.</p>}
          onConfirmar={async (motivo) => { await api.post(`/pagos/${anular.id}/anular`, { motivo }); toast('Pago anulado'); lista.recargar(); }} />
      )}
    </>
  );
}
