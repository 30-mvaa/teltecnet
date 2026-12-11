import { useState } from 'react';
import { api, ApiError, fecha, hoyEC, METODOS, qs, usd, type Paginado } from '../api';
import { Campo, Cargando, Confirmar, ErrorCaja, Modal, Paginador, Vacio, useCarga, useToast } from '../ui';
import { exportarExcel } from '../excel';

interface Gasto {
  id: number; fecha: string; categoria: string; descripcion: string; monto_centavos: number;
  proveedor: string | null; metodo: string; comprobante_key: string | null;
}
type Resp = Paginado<Gasto> & { categorias: string[]; archivos: boolean };

export default function Gastos() {
  const toast = useToast();
  const [f, setF] = useState({ desde: hoyEC().slice(0, 8) + '01', hasta: hoyEC(), categoria: '' });
  const [page, setPage] = useState(1);
  const [editar, setEditar] = useState<Gasto | 'nuevo' | null>(null);
  const [borrar, setBorrar] = useState<Gasto | null>(null);
  const lista = useCarga(() => api.get<Resp>('/gastos' + qs({ ...f, page, size: 50 })), [f, page]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  const categorias = lista.datos?.categorias ?? [];

  async function exportar() {
    try {
      const todo = await api.get<Resp>('/gastos' + qs({ ...f, size: 5000 }));
      await exportarExcel(`gastos-${f.desde}-a-${f.hasta}`, [
        { titulo: 'Fecha', valor: (g) => g.fecha, ancho: 12 }, { titulo: 'Categoría', valor: (g) => g.categoria, ancho: 16 },
        { titulo: 'Descripción', valor: (g) => g.descripcion, ancho: 40 }, { titulo: 'Proveedor', valor: (g) => g.proveedor, ancho: 20 },
        { titulo: 'Método', valor: (g) => METODOS[g.metodo], ancho: 14 }, { titulo: 'Monto', valor: (g) => g.monto_centavos / 100, ancho: 10 },
      ], todo.datos);
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  return (
    <>
      <div className="cabecera">
        <div><h1>Gastos</h1><p>{lista.datos ? `${lista.datos.total} gasto(s) · total ${usd(lista.datos.suma_centavos)}` : ' '}</p></div>
        <div className="acciones">
          <button className="btn btn-sec" onClick={exportar}>Exportar Excel</button>
          <button className="btn" onClick={() => setEditar('nuevo')}>+ Nuevo gasto</button>
        </div>
      </div>
      <div className="filtros">
        <label className="campo"><span>Desde</span><input type="date" value={f.desde} onChange={set('desde')} /></label>
        <label className="campo"><span>Hasta</span><input type="date" value={f.hasta} onChange={set('hasta')} /></label>
        <label className="campo"><span>Categoría</span>
          <select value={f.categoria} onChange={set('categoria')}><option value="">Todas</option>{categorias.map((c) => <option key={c}>{c}</option>)}</select>
        </label>
      </div>
      {lista.error && <ErrorCaja mensaje={lista.error} onReintentar={lista.recargar} />}
      <div className="tabla-caja" style={{ opacity: lista.cargando ? 0.6 : 1 }}>
        <table>
          <thead><tr><th>Fecha</th><th>Descripción</th><th>Categoría</th><th>Método</th><th className="num">Monto</th><th /></tr></thead>
          <tbody>
            {lista.datos?.datos.map((g) => (
              <tr key={g.id}>
                <td>{fecha(g.fecha)}</td>
                <td>{g.descripcion}{g.proveedor && <span className="sub">{g.proveedor}</span>}</td>
                <td>{g.categoria}</td><td>{METODOS[g.metodo]}</td>
                <td className="num">{usd(g.monto_centavos)}</td>
                <td className="acc">
                  {g.comprobante_key && <a className="btn btn-sec btn-chico" href={`/api/gastos/${g.id}/comprobante`} target="_blank" rel="noreferrer">Comprobante</a>}{' '}
                  <button className="btn btn-sec btn-chico" onClick={() => setEditar(g)}>Editar</button>{' '}
                  <button className="btn btn-sec btn-chico" onClick={() => setBorrar(g)}>Borrar</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {lista.datos && !lista.datos.datos.length && <Vacio>No hay gastos en este rango.</Vacio>}
        {!lista.datos && <Cargando />}
      </div>
      {lista.datos && <Paginador page={page} size={50} total={lista.datos.total} onPage={setPage} />}
      {editar && <FormGasto gasto={editar === 'nuevo' ? null : editar} categorias={categorias} archivos={lista.datos?.archivos ?? false}
        onCerrar={() => setEditar(null)} onGuardado={() => { setEditar(null); lista.recargar(); }} />}
      {borrar && <Confirmar titulo="Borrar gasto" peligro textoBoton="Borrar" onCerrar={() => setBorrar(null)}
        mensaje={`¿Borrar “${borrar.descripcion}” por ${usd(borrar.monto_centavos)}? Queda registrado en la auditoría.`}
        onConfirmar={async () => { await api.del(`/gastos/${borrar.id}`); toast('Gasto borrado'); lista.recargar(); }} />}
    </>
  );
}

function FormGasto({ gasto, categorias, archivos, onCerrar, onGuardado }: {
  gasto: Gasto | null; categorias: string[]; archivos: boolean; onCerrar: () => void; onGuardado: () => void;
}) {
  const toast = useToast();
  const [f, setF] = useState({
    fecha: gasto?.fecha ?? hoyEC(), categoria: gasto?.categoria ?? 'Otros', descripcion: gasto?.descripcion ?? '',
    monto: gasto ? (gasto.monto_centavos / 100).toFixed(2) : '', proveedor: gasto?.proveedor ?? '', metodo: gasto?.metodo ?? 'efectivo',
  });
  const [archivo, setArchivo] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setGuardando(true); setError('');
    try {
      let id = gasto?.id;
      if (gasto) await api.put(`/gastos/${gasto.id}`, f);
      else id = (await api.post<{ id: number }>('/gastos', f)).id;
      if (archivo && id) await api.subir(`/gastos/${id}/comprobante`, archivo);
      toast('Gasto guardado');
      onGuardado();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setGuardando(false);
    }
  }
  return (
    <Modal titulo={gasto ? 'Editar gasto' : 'Nuevo gasto'} onCerrar={onCerrar} pie={<>
      <button className="btn btn-sec" onClick={onCerrar}>Cancelar</button>
      <button className="btn" form="form-gasto" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
    </>}>
      <form id="form-gasto" className="form" onSubmit={guardar}>
        <Campo etiqueta="Descripción *"><input value={f.descripcion} onChange={set('descripcion')} required autoFocus /></Campo>
        <Campo etiqueta="Monto *"><input inputMode="decimal" value={f.monto} onChange={set('monto')} required placeholder="0.00" /></Campo>
        <Campo etiqueta="Fecha"><input type="date" value={f.fecha} onChange={set('fecha')} max={hoyEC()} /></Campo>
        <Campo etiqueta="Categoría"><select value={f.categoria} onChange={set('categoria')}>{categorias.map((c) => <option key={c}>{c}</option>)}</select></Campo>
        <Campo etiqueta="Proveedor"><input value={f.proveedor} onChange={set('proveedor')} /></Campo>
        <Campo etiqueta="Método"><select value={f.metodo} onChange={set('metodo')}>{Object.entries(METODOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
        {archivos && (
          <Campo etiqueta="Comprobante (foto o PDF, máx. 5 MB)" ayuda={gasto?.comprobante_key ? 'Ya tiene un comprobante; elegir otro lo reemplaza.' : undefined}>
            <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
          </Campo>
        )}
      </form>
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}
