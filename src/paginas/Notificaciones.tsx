import { useState } from 'react';
import { api, qs, usd, type Paginado } from '../api';
import { Campo, Cargando, ErrorCaja, Estado, Modal, Paginador, Vacio, useCarga, useToast } from '../ui';
import BuscarCliente, { type ClienteBreve } from './BuscarCliente';

interface Notif {
  id: number; cliente_id: number; cliente: string; tipo: string; canal: string; mensaje: string;
  estado: string; error: string | null; creado_en: string; enviado_en: string | null; whatsapp: string | null;
}
interface Aviso { cliente_id: number; cliente: string; tipo: string; canal: string; mensaje: string; deuda_centavos: number; meses: number }

const TIPOS: Record<string, string> = {
  pago_proximo: 'Recordatorio', pago_vencido: 'Pago vencido', corte_servicio: 'Aviso de corte', pago_recibido: 'Pago recibido', manual: 'Manual',
};

export default function Notificaciones() {
  const toast = useToast();
  const [f, setF] = useState({ estado: 'pendiente', canal: '' });
  const [page, setPage] = useState(1);
  const [vista, setVista] = useState<Aviso[] | null>(null);
  const [manual, setManual] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const lista = useCarga(() => api.get<Paginado<Notif> & { telegram: boolean }>('/notificaciones' + qs({ ...f, page, size: 50 })), [f, page]);

  async function previsualizar() {
    setTrabajando(true);
    try { setVista(await api.get<Aviso[]>('/notificaciones/avisos')); } catch (e) { toast((e as Error).message, 'error'); }
    setTrabajando(false);
  }
  async function generar() {
    setTrabajando(true);
    try {
      const r = await api.post<{ creadas: number; enviadas: number; fallidas: number; restantes: number }>('/notificaciones/generar');
      toast(`${r.creadas} aviso(s) creados · ${r.enviadas} enviados por Telegram${r.restantes ? ` · ${r.restantes} se enviarán en la próxima hora` : ''}`);
      setVista(null); setF({ estado: 'pendiente', canal: '' }); lista.recargar();
    } catch (e) { toast((e as Error).message, 'error'); }
    setTrabajando(false);
  }
  async function marcarEnviada(n: Notif) {
    await api.post(`/notificaciones/${n.id}/enviada`).catch(() => {});
    lista.recargar();
  }

  return (
    <>
      <div className="cabecera">
        <div><h1>Avisos a clientes</h1><p>Recordatorios de pago por Telegram (automático) y WhatsApp (con un clic).</p></div>
        <div className="acciones">
          <button className="btn btn-sec" onClick={() => setManual(true)}>Mensaje manual</button>
          <button className="btn" onClick={previsualizar} disabled={trabajando}>Ver avisos de hoy</button>
        </div>
      </div>
      {lista.datos && !lista.datos.telegram && (
        <p className="nota">Telegram no está configurado: todos los avisos quedarán para enviar por WhatsApp. Vea la guía de instalación (TELEGRAM_BOT_TOKEN).</p>
      )}
      <div className="filtros">
        <select value={f.estado} onChange={(e) => { setF({ ...f, estado: e.target.value }); setPage(1); }} aria-label="Estado">
          <option value="">Todos</option><option value="pendiente">Pendientes</option><option value="enviada">Enviadas</option><option value="fallida">Fallidas</option>
        </select>
        <select value={f.canal} onChange={(e) => { setF({ ...f, canal: e.target.value }); setPage(1); }} aria-label="Canal">
          <option value="">Telegram y WhatsApp</option><option value="telegram">Telegram</option><option value="whatsapp">WhatsApp</option>
        </select>
      </div>
      {lista.error && <ErrorCaja mensaje={lista.error} onReintentar={lista.recargar} />}
      <div className="tabla-caja">
        <table>
          <thead><tr><th>Cliente</th><th>Tipo</th><th>Mensaje</th><th>Estado</th><th /></tr></thead>
          <tbody>{lista.datos?.datos.map((n) => (
            <tr key={n.id}>
              <td>{n.cliente}<span className="sub">{n.creado_en.slice(0, 16)}</span></td>
              <td>{TIPOS[n.tipo] ?? n.tipo}<span className="sub">{n.canal}</span></td>
              <td style={{ maxWidth: 420, whiteSpace: 'pre-line', fontSize: '.85rem' }}>{n.mensaje}</td>
              <td>{n.estado === 'enviada' ? <Estado texto="Enviada" tipo="ok" /> : n.estado === 'fallida'
                ? <Estado texto="Falló" tipo="peligro" /> : <Estado texto="Pendiente" tipo="alerta" />}
                {n.error && <span className="sub">{n.error}</span>}</td>
              <td className="acc">
                {n.canal === 'whatsapp' && n.estado !== 'enviada' && (n.whatsapp
                  ? <a className="btn btn-ok btn-chico" href={n.whatsapp} target="_blank" rel="noreferrer" onClick={() => marcarEnviada(n)}>Enviar WhatsApp</a>
                  : <span className="sub">Teléfono no válido</span>)}
                {n.estado === 'fallida' && n.canal === 'telegram' && (
                  <button className="btn btn-sec btn-chico" onClick={async () => { await api.post(`/notificaciones/${n.id}/reintentar`); lista.recargar(); }}>Reintentar</button>
                )}
              </td>
            </tr>
          ))}</tbody>
        </table>
        {lista.datos && !lista.datos.datos.length && <Vacio>No hay avisos {f.estado ? `en estado “${f.estado}”` : ''}.</Vacio>}
        {!lista.datos && <Cargando />}
      </div>
      {lista.datos && <Paginador page={page} size={50} total={lista.datos.total} onPage={setPage} />}

      {vista && (
        <Modal titulo={`Avisos que corresponden hoy (${vista.length})`} onCerrar={() => setVista(null)} ancho={760} pie={<>
          <button className="btn btn-sec" onClick={() => setVista(null)}>Cancelar</button>
          <button className="btn" disabled={!vista.length || trabajando} onClick={generar}>{trabajando ? 'Procesando…' : `Crear y enviar ${vista.length} aviso(s)`}</button>
        </>}>
          <p className="nota">Se avisa {'≤'} 3 días antes de la fecha de pago, 2 días después si no pagó, y “corte” con 3 o más meses de deuda (ajustable en Configuración). Un cliente no recibe el mismo aviso dos veces en el mismo ciclo.</p>
          {!vista.length && <Vacio>Hoy no corresponde enviar avisos.</Vacio>}
          {vista.map((a) => (
            <div key={a.cliente_id} className="tarjeta" style={{ padding: '.7rem .9rem' }}>
              <strong>{a.cliente}</strong> · {TIPOS[a.tipo]} · {a.canal}{a.deuda_centavos ? ` · debe ${usd(a.deuda_centavos)}` : ''}
              <div className="sub" style={{ whiteSpace: 'pre-line' }}>{a.mensaje}</div>
            </div>
          ))}
        </Modal>
      )}
      {manual && <MensajeManual onCerrar={() => setManual(false)} onListo={() => { setManual(false); lista.recargar(); }} />}
    </>
  );
}

function MensajeManual({ onCerrar, onListo }: { onCerrar: () => void; onListo: () => void }) {
  const toast = useToast();
  const [destino, setDestino] = useState<'elegidos' | 'deudores'>('elegidos');
  const [elegidos, setElegidos] = useState<ClienteBreve[]>([]);
  const [mensaje, setMensaje] = useState('');
  const [enviando, setEnviando] = useState(false);
  async function enviar() {
    setEnviando(true);
    try {
      let ids = elegidos.map((c) => c.id);
      if (destino === 'deudores') {
        ids = (await api.get<Paginado<{ id: number }>>('/clientes?estado=activo&deuda=con&size=500')).datos.map((c) => c.id);
      }
      const r = await api.post<{ creadas: number; sin_contacto: number; enviadas: number }>('/notificaciones/manual', { cliente_ids: ids, mensaje });
      toast(`${r.creadas} mensaje(s) creados, ${r.enviadas} enviados por Telegram${r.sin_contacto ? ` · ${r.sin_contacto} sin teléfono ni Telegram` : ''}`);
      onListo();
    } catch (e) { toast((e as Error).message, 'error'); setEnviando(false); }
  }
  return (
    <Modal titulo="Mensaje manual" onCerrar={onCerrar} ancho={620} pie={<>
      <button className="btn btn-sec" onClick={onCerrar}>Cancelar</button>
      <button className="btn" disabled={enviando || !mensaje.trim() || (destino === 'elegidos' && !elegidos.length)} onClick={enviar}>{enviando ? 'Enviando…' : 'Enviar'}</button>
    </>}>
      <div className="acciones">
        <label><input type="radio" checked={destino === 'elegidos'} onChange={() => setDestino('elegidos')} /> Clientes elegidos</label>
        <label><input type="radio" checked={destino === 'deudores'} onChange={() => setDestino('deudores')} /> Todos los clientes con deuda</label>
      </div>
      {destino === 'elegidos' && (
        <>
          <BuscarCliente onElegir={(c) => setElegidos((l) => (l.some((x) => x.id === c.id) ? l : [...l, c]))} />
          <div className="acciones">{elegidos.map((c) => (
            <span key={c.id} className="chip chip-neutro">{c.nombres} {c.apellidos} <button className="enlace" onClick={() => setElegidos((l) => l.filter((x) => x.id !== c.id))}>✕</button></span>
          ))}</div>
        </>
      )}
      <Campo etiqueta="Mensaje" ayuda="Clientes con Telegram lo reciben al instante; los demás quedan para enviar por WhatsApp.">
        <textarea rows={5} value={mensaje} onChange={(e) => setMensaje(e.target.value)} maxLength={1000} placeholder="Ej.: Estimado cliente, el sábado habrá mantenimiento de 8:00 a 10:00." />
      </Campo>
    </Modal>
  );
}
