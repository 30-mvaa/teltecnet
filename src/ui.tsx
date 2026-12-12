import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Usuario } from './api';

// ---------- Sesión ----------
export const SesionCtx = createContext<Usuario | null>(null);
export function useSesion(): Usuario {
  return useContext(SesionCtx)!;
}
export function usePuede() {
  const u = useSesion();
  return (permiso: string) => u.permisos.includes(permiso);
}

// ---------- Avisos (toasts) ----------
type Toast = { id: number; texto: string; tipo: 'ok' | 'error' };
const ToastCtx = createContext<(texto: string, tipo?: 'ok' | 'error') => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [lista, setLista] = useState<Toast[]>([]);
  const mostrar = useCallback((texto: string, tipo: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setLista((l) => [...l, { id, texto, tipo }]);
    setTimeout(() => setLista((l) => l.filter((t) => t.id !== id)), tipo === 'error' ? 6000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={mostrar}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {lista.map((t) => <div key={t.id} className={`toast toast-${t.tipo}`}>{t.texto}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------- Hooks ----------
export function useDebounce<T>(valor: T, ms = 300): T {
  const [v, setV] = useState(valor);
  useEffect(() => { const t = setTimeout(() => setV(valor), ms); return () => clearTimeout(t); }, [valor, ms]);
  return v;
}

/** Carga datos y descarta respuestas viejas (evita que una respuesta lenta pise a la nueva). */
export function useCarga<T>(cargar: () => Promise<T>, deps: unknown[]) {
  const [datos, setDatos] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const turno = useRef(0);
  const recargar = useCallback(() => {
    const mio = ++turno.current;
    setCargando(true);
    cargar()
      .then((d) => { if (mio === turno.current) { setDatos(d); setError(null); } })
      .catch((e) => { if (mio === turno.current) setError(e.message); })
      .finally(() => { if (mio === turno.current) setCargando(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { recargar(); }, [recargar]);
  return { datos, error, cargando, recargar, setDatos };
}

// ---------- Componentes ----------
export function Modal({ titulo, onCerrar, children, ancho = 560, pie }: {
  titulo: string; onCerrar: () => void; children: ReactNode; ancho?: number; pie?: ReactNode;
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onCerrar]);
  return (
    <div className="modal-fondo" onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}>
      <div className="modal" style={{ maxWidth: ancho }} role="dialog" aria-modal="true" aria-label={titulo}>
        <header className="modal-cab">
          <h2>{titulo}</h2>
          <button className="btn-icono" onClick={onCerrar} aria-label="Cerrar">✕</button>
        </header>
        <div className="modal-cuerpo">{children}</div>
        {pie && <footer className="modal-pie">{pie}</footer>}
      </div>
    </div>
  );
}

export function Campo({ etiqueta, error, children, ayuda }: { etiqueta: string; error?: string; children: ReactNode; ayuda?: ReactNode }) {
  return (
    <label className={`campo ${error ? 'campo-error' : ''}`}>
      <span>{etiqueta}</span>
      {children}
      {error ? <small className="error">{error}</small> : ayuda ? <small>{ayuda}</small> : null}
    </label>
  );
}

export function Paginador({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  const paginas = Math.max(1, Math.ceil(total / size));
  if (total <= size) return <div className="paginador"><span>{total} registro{total === 1 ? '' : 's'}</span></div>;
  return (
    <div className="paginador">
      <span>{(page - 1) * size + 1}–{Math.min(page * size, total)} de {total}</span>
      <button className="btn btn-sec" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹ Anterior</button>
      <span>Página {page} de {paginas}</span>
      <button className="btn btn-sec" disabled={page >= paginas} onClick={() => onPage(page + 1)}>Siguiente ›</button>
    </div>
  );
}

export function Estado({ texto, tipo }: { texto: string; tipo: 'ok' | 'alerta' | 'peligro' | 'neutro' }) {
  return <span className={`chip chip-${tipo}`}>{texto}</span>;
}

export function Vacio({ children }: { children: ReactNode }) {
  return <div className="vacio">{children}</div>;
}

export function Cargando() {
  return <div className="cargando" aria-busy="true">Cargando…</div>;
}

export function ErrorCaja({ mensaje, onReintentar }: { mensaje: string; onReintentar?: () => void }) {
  return (
    <div className="error-caja">
      <span>{mensaje}</span>
      {onReintentar && <button className="btn btn-sec" onClick={onReintentar}>Reintentar</button>}
    </div>
  );
}

export function Kpi({ titulo, valor, detalle, tono }: { titulo: string; valor: ReactNode; detalle?: ReactNode; tono?: 'ok' | 'peligro' }) {
  return (
    <div className={`kpi ${tono ? 'kpi-' + tono : ''}`}>
      <span className="kpi-titulo">{titulo}</span>
      <strong className="kpi-valor">{valor}</strong>
      {detalle && <span className="kpi-detalle">{detalle}</span>}
    </div>
  );
}

/** Confirmación simple con texto (sin diálogos del navegador). */
export function Confirmar({ titulo, mensaje, textoBoton = 'Confirmar', peligro, pedirMotivo, onConfirmar, onCerrar }: {
  titulo: string; mensaje: ReactNode; textoBoton?: string; peligro?: boolean; pedirMotivo?: boolean;
  onConfirmar: (motivo: string) => Promise<void>; onCerrar: () => void;
}) {
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal titulo={titulo} onCerrar={onCerrar} ancho={460} pie={<>
      <button className="btn btn-sec" onClick={onCerrar}>Cancelar</button>
      <button className={`btn ${peligro ? 'btn-peligro' : ''}`} disabled={enviando || (pedirMotivo && !motivo.trim())}
        onClick={async () => {
          setEnviando(true); setError('');
          try { await onConfirmar(motivo); onCerrar(); } catch (e) { setError((e as Error).message); setEnviando(false); }
        }}>{enviando ? 'Procesando…' : textoBoton}</button>
    </>}>
      <div>{mensaje}</div>
      {pedirMotivo && <Campo etiqueta="Motivo"><textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} autoFocus /></Campo>}
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}

/**
 * Confirmación para acciones que no se pueden deshacer: el botón se activa solo al escribir ELIMINAR.
 * `children` permite agregar opciones (por ejemplo, a qué sector pasan los clientes).
 */
export function ConfirmarEliminar({ titulo, mensaje, children, bloqueado, onEliminar, onCerrar }: {
  titulo: string; mensaje: ReactNode; children?: ReactNode; bloqueado?: boolean;
  onEliminar: (confirmacion: string) => Promise<void>; onCerrar: () => void;
}) {
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const listo = texto.trim().toLowerCase() === 'eliminar' && !bloqueado;
  async function eliminar() {
    if (!listo) return;
    setEnviando(true); setError('');
    try { await onEliminar(texto.trim()); onCerrar(); } catch (e) { setError((e as Error).message); setEnviando(false); }
  }
  return (
    <Modal titulo={titulo} onCerrar={onCerrar} ancho={480} pie={<>
      <button className="btn btn-sec" onClick={onCerrar}>Cancelar</button>
      <button className="btn btn-peligro" disabled={!listo || enviando} onClick={eliminar}>{enviando ? 'Eliminando…' : 'Eliminar'}</button>
    </>}>
      <div>{mensaje}</div>
      {children}
      {!bloqueado && (
        <Campo etiqueta="Para confirmar, escriba ELIMINAR">
          <input value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus autoComplete="off" placeholder="ELIMINAR"
            onKeyDown={(e) => { if (e.key === 'Enter') eliminar(); }} />
        </Campo>
      )}
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}
