import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fecha, hoyEC, qs, usd, type Paginado, type Sector } from '../api';
import { Cargando, ErrorCaja, Paginador, Vacio, useCarga, useDebounce, usePuede, useToast } from '../ui';
import { exportarExcel } from '../excel';
import { estadoDeuda } from './Clientes';

interface Deuda {
  id: number; cedula: string; cliente: string; telefono: string | null; estado: string; tiene_telegram: number;
  sector: string | null; deuda_centavos: number; meses: number; desde: string; ultimo_pago: string | null;
}

export default function Deudas() {
  const puede = usePuede();
  const toast = useToast();
  const [buscar, setBuscar] = useState('');
  const [sector, setSector] = useState('');
  const [min, setMin] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounce(buscar.trim(), 300);
  const sectores = useCarga(() => api.get<Sector[]>('/sectores'), []);
  const conf = useCarga(() => api.get<Record<string, string>>('/configuracion'), []);
  const corte = Number(conf.datos?.avisos_meses_corte ?? 3);
  const lista = useCarga(() => api.get<Paginado<Deuda>>('/reportes/deudas' + qs({ q, sector, min_meses: min, page, size: 50 })), [q, sector, min, page]);

  async function exportar() {
    try {
      const todo = await api.get<Paginado<Deuda>>('/reportes/deudas' + qs({ q, sector, min_meses: min, size: 5000 }));
      await exportarExcel(`deudas-${hoyEC()}`, [
        { titulo: 'Cédula', valor: (d) => d.cedula, ancho: 14 }, { titulo: 'Cliente', valor: (d) => d.cliente, ancho: 32 },
        { titulo: 'Teléfono', valor: (d) => d.telefono, ancho: 14 }, { titulo: 'Sector', valor: (d) => d.sector, ancho: 18 },
        { titulo: 'Meses', valor: (d) => d.meses, ancho: 8 }, { titulo: 'Debe desde', valor: (d) => d.desde, ancho: 12 },
        { titulo: 'Último pago', valor: (d) => d.ultimo_pago, ancho: 12 }, { titulo: 'Deuda', valor: (d) => d.deuda_centavos / 100, ancho: 10 },
      ], todo.datos);
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  return (
    <>
      <div className="cabecera">
        <div><h1>Deudas</h1><p>{lista.datos ? `${lista.datos.total} cliente(s) · deuda total ${usd(lista.datos.suma_centavos)}` : ' '}</p></div>
        <div className="acciones">
          <button className="btn btn-sec" onClick={exportar}>Exportar Excel</button>
          {puede('notificaciones') && <Link className="btn" to="/notificaciones">Enviar avisos</Link>}
        </div>
      </div>
      <div className="filtros">
        <input className="buscar" type="search" placeholder="Buscar cliente…" value={buscar} onChange={(e) => { setBuscar(e.target.value); setPage(1); }} />
        <select value={sector} onChange={(e) => { setSector(e.target.value); setPage(1); }} aria-label="Sector">
          <option value="">Todos los sectores</option>{sectores.datos?.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
        </select>
        <select value={min} onChange={(e) => { setMin(e.target.value); setPage(1); }} aria-label="Meses">
          <option value="">Cualquier atraso</option><option value="2">2 meses o más</option>
          <option value={corte}>{corte} meses o más (corte)</option><option value="6">6 meses o más</option>
        </select>
      </div>
      {lista.error && <ErrorCaja mensaje={lista.error} onReintentar={lista.recargar} />}
      <div className="tabla-caja" style={{ opacity: lista.cargando ? 0.6 : 1 }}>
        <table>
          <thead><tr><th>Cliente</th><th>Sector</th><th>Atraso</th><th>Debe desde</th><th>Último pago</th><th className="num">Deuda</th><th /></tr></thead>
          <tbody>
            {lista.datos?.datos.map((d) => (
              <tr key={d.id}>
                <td><Link to={`/clientes/${d.id}`}><strong>{d.cliente}</strong></Link><span className="sub">{d.cedula} · {d.telefono ?? 'sin teléfono'}{d.tiene_telegram ? ' · Telegram' : ''}</span></td>
                <td>{d.sector ?? '—'}</td>
                <td>{estadoDeuda(d.meses, corte)}</td>
                <td>{fecha(d.desde)}</td>
                <td>{fecha(d.ultimo_pago)}</td>
                <td className="num"><strong>{usd(d.deuda_centavos)}</strong></td>
                <td className="acc">{puede('pagos:registrar') && <Link className="btn btn-sec btn-chico" to={`/cobrar/${d.id}`}>Cobrar</Link>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {lista.datos && !lista.datos.datos.length && <Vacio>🎉 No hay clientes con deuda con estos filtros.</Vacio>}
        {!lista.datos && <Cargando />}
      </div>
      {lista.datos && <Paginador page={page} size={50} total={lista.datos.total} onPage={setPage} />}
    </>
  );
}
