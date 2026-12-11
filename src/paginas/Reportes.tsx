import { useState } from 'react';
import { api, hoyEC, MESES, METODOS, usd } from '../api';
import { Cargando, ErrorCaja, Kpi, useCarga, useToast } from '../ui';
import { exportarExcel } from '../excel';

interface Mes {
  mes: string; recaudado_centavos: number; pagos: number; emitido_centavos: number; cobrado_de_emitido_centavos: number;
  gastos_centavos: number | null; utilidad_centavos: number | null; clientes_nuevos: number;
}
interface Anual { anio: string; meses: Mes[]; metodos: { metodo: string; n: number; t: number }[]; categorias: { categoria: string; t: number }[] }
interface SectorDeuda { sector: string; clientes: number; con_deuda: number; deuda_centavos: number }

export default function Reportes() {
  const toast = useToast();
  const actual = Number(hoyEC().slice(0, 4));
  const [anio, setAnio] = useState(actual);
  const r = useCarga(() => api.get<Anual>(`/reportes/anual?anio=${anio}`), [anio]);
  const s = useCarga(() => api.get<SectorDeuda[]>('/reportes/sectores'), []);
  const d = r.datos;
  const sum = (k: keyof Mes) => d?.meses.reduce((a, m) => a + Number(m[k] ?? 0), 0) ?? 0;
  const verGastos = d?.meses.some((m) => m.gastos_centavos !== null) ?? false;
  const emitido = sum('emitido_centavos');
  const eficiencia = emitido ? Math.round((sum('cobrado_de_emitido_centavos') / emitido) * 100) : 0;

  async function exportar() {
    if (!d) return;
    try {
      await exportarExcel(`reporte-${anio}`, [
        { titulo: 'Mes', valor: (m: Mes) => MESES[Number(m.mes) - 1], ancho: 12 },
        { titulo: 'Recaudado', valor: (m) => m.recaudado_centavos / 100 },
        { titulo: 'N.º pagos', valor: (m) => m.pagos, ancho: 10 },
        { titulo: 'Facturado (cuotas del mes)', valor: (m) => m.emitido_centavos / 100, ancho: 22 },
        { titulo: 'Cobrado de lo facturado', valor: (m) => m.cobrado_de_emitido_centavos / 100, ancho: 22 },
        ...(verGastos ? [
          { titulo: 'Gastos', valor: (m: Mes) => (m.gastos_centavos ?? 0) / 100 },
          { titulo: 'Utilidad', valor: (m: Mes) => (m.utilidad_centavos ?? 0) / 100 },
        ] : []),
        { titulo: 'Clientes nuevos', valor: (m) => m.clientes_nuevos, ancho: 14 },
      ], d.meses);
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  return (
    <>
      <div className="cabecera">
        <div><h1>Reportes</h1><p>Resumen mes a mes del año.</p></div>
        <div className="acciones">
          <select value={anio} onChange={(e) => setAnio(Number(e.target.value))} style={{ width: 'auto' }} aria-label="Año">
            {Array.from({ length: 5 }, (_, i) => actual - i).map((a) => <option key={a}>{a}</option>)}
          </select>
          <button className="btn btn-sec" onClick={exportar}>Exportar Excel</button>
        </div>
      </div>
      {r.error && <ErrorCaja mensaje={r.error} onReintentar={r.recargar} />}
      {!d && <Cargando />}
      {d && (
        <>
          <div className="rejilla rejilla-kpi">
            <Kpi titulo={`Recaudado ${anio}`} valor={usd(sum('recaudado_centavos'))} detalle={`${sum('pagos')} pagos`} tono="ok" />
            <Kpi titulo="Eficiencia de cobro" valor={`${eficiencia}%`} detalle="de lo facturado en el año ya está cobrado" />
            {verGastos && <Kpi titulo="Gastos" valor={usd(sum('gastos_centavos'))} />}
            {verGastos && <Kpi titulo="Utilidad" valor={usd(sum('utilidad_centavos'))} tono={sum('utilidad_centavos') < 0 ? 'peligro' : undefined} />}
            <Kpi titulo="Clientes nuevos" valor={sum('clientes_nuevos')} />
          </div>
          <div className="tarjeta">
            <h3>Recaudado {verGastos ? 'vs. gastos' : ''} por mes</h3>
            <Barras meses={d.meses} gastos={verGastos} />
          </div>
          <div className="tabla-caja" style={{ marginTop: '1rem' }}>
            <table>
              <thead><tr><th>Mes</th><th className="num">Recaudado</th><th className="num">Facturado</th><th className="num">Cobrado de lo facturado</th>
                {verGastos && <><th className="num">Gastos</th><th className="num">Utilidad</th></>}<th className="num">Nuevos</th></tr></thead>
              <tbody>{d.meses.map((m) => (
                <tr key={m.mes}>
                  <td>{MESES[Number(m.mes) - 1]}</td>
                  <td className="num">{usd(m.recaudado_centavos)}</td><td className="num">{usd(m.emitido_centavos)}</td>
                  <td className="num">{usd(m.cobrado_de_emitido_centavos)}{m.emitido_centavos ? ` (${Math.round((m.cobrado_de_emitido_centavos / m.emitido_centavos) * 100)}%)` : ''}</td>
                  {verGastos && <><td className="num">{usd(m.gastos_centavos)}</td><td className="num">{usd(m.utilidad_centavos)}</td></>}
                  <td className="num">{m.clientes_nuevos}</td>
                </tr>
              ))}</tbody>
              <tfoot><tr><td>Total</td><td className="num">{usd(sum('recaudado_centavos'))}</td><td className="num">{usd(emitido)}</td>
                <td className="num">{usd(sum('cobrado_de_emitido_centavos'))}</td>
                {verGastos && <><td className="num">{usd(sum('gastos_centavos'))}</td><td className="num">{usd(sum('utilidad_centavos'))}</td></>}
                <td className="num">{sum('clientes_nuevos')}</td></tr></tfoot>
            </table>
          </div>
          <div className="rejilla rejilla-2" style={{ marginTop: '1rem' }}>
            <div className="tarjeta">
              <h3>Por método de pago</h3>
              <table><tbody>{d.metodos.map((m) => <tr key={m.metodo}><td>{METODOS[m.metodo] ?? m.metodo}</td><td className="num">{m.n}</td><td className="num">{usd(m.t)}</td></tr>)}</tbody></table>
            </div>
            {verGastos && (
              <div className="tarjeta">
                <h3>Gastos por categoría</h3>
                <table><tbody>{d.categorias.map((c) => <tr key={c.categoria}><td>{c.categoria}</td><td className="num">{usd(c.t)}</td></tr>)}</tbody></table>
              </div>
            )}
            <div className="tarjeta">
              <h3>Deuda por sector (hoy)</h3>
              <table>
                <thead><tr><th>Sector</th><th className="num">Clientes</th><th className="num">Con deuda</th><th className="num">Deuda</th></tr></thead>
                <tbody>{s.datos?.map((x) => <tr key={x.sector}><td>{x.sector}</td><td className="num">{x.clientes}</td><td className="num">{x.con_deuda}</td><td className="num">{usd(x.deuda_centavos)}</td></tr>)}</tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}

/** Gráfico de barras en SVG (sin librerías). */
function Barras({ meses, gastos }: { meses: Mes[]; gastos: boolean }) {
  const W = 720, H = 240, izq = 56, abajo = 24, arriba = 10;
  const max = Math.max(1, ...meses.map((m) => Math.max(m.recaudado_centavos, m.gastos_centavos ?? 0)));
  const paso = (W - izq) / 12;
  const ancho = gastos ? paso * 0.34 : paso * 0.6;
  const y = (v: number) => H - abajo - ((H - abajo - arriba) * v) / max;
  const marcas = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="grafico" role="img" aria-label="Recaudado por mes">
        {marcas.map((v) => (
          <g key={v}>
            <line x1={izq} x2={W} y1={y(v)} y2={y(v)} stroke="#e5e9ef" />
            <text x={izq - 6} y={y(v) + 4} textAnchor="end">{Math.round(v / 100).toLocaleString('es-EC')}</text>
          </g>
        ))}
        {meses.map((m, i) => {
          const x = izq + i * paso + paso / 2;
          return (
            <g key={m.mes}>
              <rect x={gastos ? x - ancho : x - ancho / 2} y={y(m.recaudado_centavos)} width={ancho} height={H - abajo - y(m.recaudado_centavos)} fill="#1557c0" rx="2">
                <title>{`${MESES[i]}: recaudado ${usd(m.recaudado_centavos)}`}</title>
              </rect>
              {gastos && (
                <rect x={x} y={y(m.gastos_centavos ?? 0)} width={ancho} height={H - abajo - y(m.gastos_centavos ?? 0)} fill="#e0892b" rx="2">
                  <title>{`${MESES[i]}: gastos ${usd(m.gastos_centavos)}`}</title>
                </rect>
              )}
              <text x={x} y={H - 6} textAnchor="middle">{MESES[i].slice(0, 3)}</text>
            </g>
          );
        })}
      </svg>
      <div className="leyenda"><span><i style={{ background: '#1557c0' }} />Recaudado</span>{gastos && <span><i style={{ background: '#e0892b' }} />Gastos</span>}</div>
    </>
  );
}
