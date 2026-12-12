import { useNavigate, useParams } from 'react-router-dom';
import { api, fecha, METODOS, usd } from '../api';
import { Cargando, ErrorCaja, useCarga } from '../ui';

interface Datos {
  pago: {
    id: number; numero: string; fecha: string; monto_centavos: number; metodo: string; referencia: string | null;
    observaciones: string | null; estado: string; motivo_anulacion: string | null; creado_en: string;
    cedula: string; nombres: string; apellidos: string; direccion: string | null; telefono: string | null; plan: string | null; cajero: string | null;
    saldo_centavos: number | null; meses_pendientes: number | null;
  };
  detalle: { periodo: string; nombre: string; monto_centavos: number; valor_cuota: number }[];
  empresa: Record<string, string>;
}

/** Comprobante listo para imprimir o guardar como PDF (desde el navegador, sin librerías). */
export default function Comprobante() {
  const { id } = useParams();
  const nav = useNavigate();
  const { datos: d, error, recargar } = useCarga(() => api.get<Datos>(`/pagos/${id}`), [id]);
  if (error) return <div className="contenido"><ErrorCaja mensaje={error} onReintentar={recargar} /></div>;
  if (!d) return <Cargando />;
  const p = d.pago;
  return (
    <>
      <div className="recibo">
        <h1>{d.empresa.nombre || 'TelTec Net'}</h1>
        {d.empresa.ruc && <p className="centro">RUC {d.empresa.ruc}</p>}
        {d.empresa.direccion && <p className="centro">{d.empresa.direccion}</p>}
        {d.empresa.telefono && <p className="centro">Tel. {d.empresa.telefono}</p>}
        <hr />
        <p className="centro"><strong>COMPROBANTE DE PAGO</strong><br />N.º {p.numero}</p>
        {p.estado === 'anulado' && <div className="sello">ANULADO{p.motivo_anulacion ? ` · ${p.motivo_anulacion}` : ''}</div>}
        <table>
          <tbody>
            <tr><th>Fecha</th><td className="num">{fecha(p.fecha)}</td></tr>
            <tr><th>Cliente</th><td className="num">{p.nombres} {p.apellidos}</td></tr>
            <tr><th>Cédula/RUC</th><td className="num">{p.cedula}</td></tr>
            {p.plan && <tr><th>Plan</th><td className="num">{p.plan}</td></tr>}
            <tr><th>Método</th><td className="num">{METODOS[p.metodo] ?? p.metodo}{p.referencia ? ` · ${p.referencia}` : ''}</td></tr>
          </tbody>
        </table>
        <hr />
        <table>
          <thead><tr><th>Concepto</th><th className="num">Valor</th></tr></thead>
          <tbody>
            {d.detalle.map((q) => (
              <tr key={q.periodo}>
                <td>Servicio de internet · {q.nombre}{q.monto_centavos < q.valor_cuota ? ' (abono)' : ''}</td>
                <td className="num">{usd(q.monto_centavos)}</td>
              </tr>
            ))}
            {!d.detalle.length && <tr><td>{p.observaciones ?? 'Pago'}</td><td className="num">{usd(p.monto_centavos)}</td></tr>}
          </tbody>
        </table>
        <hr />
        <table><tbody>
          <tr><td className="total">TOTAL PAGADO</td><td className="num total">{usd(p.monto_centavos)}</td></tr>
          {p.saldo_centavos !== null && p.estado !== 'anulado' && (
            <tr><td>{p.saldo_centavos > 0 ? `Saldo pendiente (${p.meses_pendientes} ${p.meses_pendientes === 1 ? 'mes' : 'meses'})` : 'Saldo pendiente'}</td>
              <td className="num"><strong>{p.saldo_centavos > 0 ? usd(p.saldo_centavos) : 'Al día'}</strong></td></tr>
          )}
        </tbody></table>
        {p.observaciones && d.detalle.length > 0 && <p><small>Obs.: {p.observaciones}</small></p>}
        <p className="centro"><small>Atendido por {p.cajero ?? '—'} · {p.creado_en}</small></p>
        <p className="centro">¡Gracias por su pago!</p>
      </div>
      <div className="solo-pantalla">
        <button className="btn btn-sec" onClick={() => nav(-1)}>‹ Volver</button>
        {'share' in navigator && (
          <button className="btn btn-sec" onClick={() => navigator.share({
            title: `Comprobante ${p.numero}`,
            text: `${d.empresa.nombre || 'TelTec Net'}\nComprobante de pago N.º ${p.numero}${p.estado === 'anulado' ? ' (ANULADO)' : ''}\nCliente: ${p.nombres} ${p.apellidos}\nFecha: ${fecha(p.fecha)}\n${d.detalle.map((q) => `• ${q.nombre}: ${usd(q.monto_centavos)}`).join('\n')}\nTOTAL PAGADO: ${usd(p.monto_centavos)}${p.saldo_centavos !== null && p.estado !== 'anulado' ? `\nSaldo pendiente: ${p.saldo_centavos > 0 ? usd(p.saldo_centavos) : 'al día'}` : ''}\n¡Gracias por su pago!`,
          }).catch(() => {})}>Compartir</button>
        )}
        <button className="btn" onClick={() => window.print()}>Imprimir / Guardar PDF</button>
      </div>
    </>
  );
}
