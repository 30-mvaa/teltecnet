import { Link } from 'react-router-dom';
import { api, fecha, hoyEC, qs, usd, type Paginado } from '../api';
import { Cargando, ErrorCaja, Kpi, useCarga, usePuede, useSesion } from '../ui';
import BuscarCliente from './BuscarCliente';
import { useNavigate } from 'react-router-dom';

interface Dashboard {
  empresa: string;
  clientes_activos: number;
  cobros_hoy: { n: number; t: number };
  cobros_mes: { n: number; t: number };
  deuda: { clientes: number; total: number; corte: number };
  gastos_mes: number | null;
  recientes: { id: number; numero: string; fecha: string; monto_centavos: number; cliente: string }[];
}

export default function Inicio() {
  const u = useSesion();
  const puede = usePuede();
  const nav = useNavigate();
  const { datos: d, error, cargando, recargar } = useCarga(
    () => (puede('reportes:leer') ? api.get<Dashboard>('/reportes/dashboard') : Promise.resolve(null)), []);

  return (
    <>
      <div className="cabecera">
        <div>
          <h1>Hola, {u.nombre.split(' ')[0]}</h1>
          <p>{d?.empresa ?? 'TelTec Net'} · {new Date().toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        </div>
      </div>

      {puede('pagos:registrar') && (
        <div className="tarjeta" style={{ marginBottom: '1rem' }}>
          <div className="cabecera" style={{ marginBottom: '.5rem' }}>
            <h3 style={{ margin: 0 }}>Cobro rápido</h3>
            {puede('clientes:escribir') && <Link className="btn btn-sec btn-chico" to="/clientes?nuevo=1">+ Nuevo cliente</Link>}
          </div>
          <BuscarCliente onElegir={(c) => nav(`/cobrar/${c.id}`)} placeholder="Escriba nombre o cédula del cliente para cobrar…" />
        </div>
      )}

      {!puede('reportes:leer') && puede('pagos:registrar') && <MisCobrosHoy />}
      {error && <ErrorCaja mensaje={error} onReintentar={recargar} />}
      {cargando && !d && puede('reportes:leer') && <Cargando />}
      {d && (
        <>
          <div className="rejilla rejilla-kpi">
            <Kpi titulo="Cobrado hoy" valor={usd(d.cobros_hoy.t)} detalle={`${d.cobros_hoy.n} pago(s)`} tono="ok" />
            <Kpi titulo="Cobrado este mes" valor={usd(d.cobros_mes.t)} detalle={`${d.cobros_mes.n} pago(s)`} />
            <Kpi titulo="Deuda pendiente" valor={usd(d.deuda.total)} detalle={`${d.deuda.clientes} clientes con deuda`} tono="peligro" />
            <Kpi titulo="Clientes activos" valor={d.clientes_activos} detalle={`${d.deuda.corte ?? 0} en aviso de corte`} />
            {d.gastos_mes !== null && <Kpi titulo="Gastos del mes" valor={usd(d.gastos_mes)} detalle={`Utilidad: ${usd(d.cobros_mes.t - d.gastos_mes)}`} />}
          </div>
          <div className="tarjeta">
            <div className="cabecera" style={{ marginBottom: '.5rem' }}>
              <h3 style={{ margin: 0 }}>Últimos pagos</h3>
              <Link to="/pagos">Ver todos</Link>
            </div>
            <div className="tabla-caja" style={{ boxShadow: 'none' }}>
              <table>
                <tbody>
                  {d.recientes.map((p) => (
                    <tr key={p.id}>
                      <td>{p.cliente}<span className="sub">{p.numero}</span></td>
                      <td>{fecha(p.fecha)}</td>
                      <td className="num">{usd(p.monto_centavos)}</td>
                      <td className="acc"><Link to={`/comprobante/${p.id}`}>Comprobante</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}

/** Resumen para quien no ve los reportes financieros (Atención al cliente): solo sus propios cobros de hoy. */
function MisCobrosHoy() {
  const h = hoyEC();
  const { datos, error, recargar } = useCarga(() => api.get<Paginado<{ id: number; numero: string; fecha: string; monto_centavos: number; cliente: string }>>(
    '/pagos' + qs({ desde: h, hasta: h, estado: 'valido', page: 1, size: 8 })), []);
  if (error) return <ErrorCaja mensaje={error} onReintentar={recargar} />;
  if (!datos) return <Cargando />;
  return (
    <>
      <div className="rejilla rejilla-kpi">
        <Kpi titulo="Mis cobros de hoy" valor={usd(datos.suma_centavos ?? 0)} detalle={`${datos.total} pago(s)`} tono="ok" />
      </div>
      {datos.datos.length > 0 && (
        <div className="tarjeta">
          <div className="cabecera" style={{ marginBottom: '.5rem' }}>
            <h3 style={{ margin: 0 }}>Mis últimos cobros</h3>
            <Link to="/pagos">Ver todos mis cobros</Link>
          </div>
          <div className="tabla-caja" style={{ boxShadow: 'none' }}>
            <table><tbody>{datos.datos.map((p) => (
              <tr key={p.id}>
                <td>{p.cliente}<span className="sub">{p.numero}</span></td><td>{fecha(p.fecha)}</td>
                <td className="num">{usd(p.monto_centavos)}</td><td className="acc"><Link to={`/comprobante/${p.id}`}>Comprobante</Link></td>
              </tr>
            ))}</tbody></table>
          </div>
        </div>
      )}
    </>
  );
}
