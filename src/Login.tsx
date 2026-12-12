import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import logoLogin from './assets/logo-login.webp';

/** Ingreso: correo → código de 6 dígitos que llega por Telegram → entrar. */
export default function Login({ onEntrar, aviso }: { onEntrar: () => void; aviso?: string }) {
  const [paso, setPaso] = useState<'correo' | 'codigo'>('correo');
  const [email, setEmail] = useState(() => localStorage.getItem('tt_ultimo_correo') ?? '');
  const [codigo, setCodigo] = useState('');
  const [mensaje, setMensaje] = useState(aviso ?? '');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [espera, setEspera] = useState(0);
  const [codigoLocal, setCodigoLocal] = useState('');
  const refCodigo = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (espera <= 0) return;
    const t = setTimeout(() => setEspera((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  async function pedirCodigo(e?: React.FormEvent) {
    e?.preventDefault();
    setEnviando(true); setError('');
    try {
      const r = await api.post<{ mensaje: string; codigo_local?: string }>('/auth/codigo', { email });
      try { localStorage.setItem('tt_ultimo_correo', email.trim().toLowerCase()); } catch { /* sin almacenamiento */ }
      setMensaje(r.mensaje);
      setCodigoLocal(r.codigo_local ?? '');
      setPaso('codigo');
      setCodigo('');
      setEspera(60);
      setTimeout(() => refCodigo.current?.focus(), 50);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  async function entrar(valor = codigo) {
    if (valor.length !== 6 || enviando) return;
    setEnviando(true); setError('');
    try {
      await api.post('/auth/entrar', { email, codigo: valor });
      onEntrar();
    } catch (err) {
      setError((err as Error).message);
      setCodigo('');
      setEnviando(false);
      refCodigo.current?.focus();
    }
  }

  return (
    <div className="login">
      <div className="login-fondo" aria-hidden />
      <div className="login-caja">
        <img src={logoLogin} alt="TelTec Net" className="login-logo" width="960" height="368" />
        <h1>Panel de administración</h1>

        {paso === 'correo' ? (
          <form onSubmit={pedirCodigo} className="login-form">
            <label className="campo">
              <span>Correo electrónico</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus
                autoComplete="username" placeholder="usuario@correo.com" />
            </label>
            {mensaje && !error && <p className="login-aviso">{mensaje}</p>}
            {error && <p className="login-error" role="alert">{error}</p>}
            <button className="btn btn-telegram" disabled={enviando || !email.trim()}>
              <IconoTelegram /> {enviando ? 'Enviando…' : 'Enviarme un código por Telegram'}
            </button>
            <p className="login-ayuda">Recibirás un código de 6 dígitos en el Telegram vinculado a tu cuenta.</p>
          </form>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); entrar(); }} className="login-form">
            <p className="login-aviso">{mensaje}<br /><strong>{email}</strong></p>
            {codigoLocal && <p className="login-local">Modo local: tu código es <strong>{codigoLocal}</strong></p>}
            <label className="campo">
              <span>Código de Telegram</span>
              <input ref={refCodigo} className="input-codigo" value={codigo} inputMode="numeric" autoComplete="one-time-code"
                maxLength={6} placeholder="••••••" aria-label="Código de 6 dígitos"
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setCodigo(v);
                  if (v.length === 6) entrar(v);
                }} />
            </label>
            {error && <p className="login-error" role="alert">{error}</p>}
            <button className="btn btn-telegram" disabled={enviando || codigo.length !== 6}>{enviando ? 'Verificando…' : 'Ingresar'}</button>
            <div className="login-enlaces">
              <button type="button" className="enlace" disabled={espera > 0 || enviando} onClick={() => pedirCodigo()}>
                {espera > 0 ? `Reenviar código (${espera} s)` : 'Reenviar código'}
              </button>
              <button type="button" className="enlace" onClick={() => { setPaso('correo'); setError(''); setMensaje(''); }}>Cambiar correo</button>
            </div>
          </form>
        )}
      </div>
      <p className="login-pie">¿No tienes Telegram vinculado? Pide al administrador tu enlace de vinculación.</p>
    </div>
  );
}

function IconoTelegram() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden fill="currentColor">
      <path d="M9.04 15.47 8.9 19.4c.42 0 .6-.18.82-.4l1.97-1.88 4.08 2.99c.75.41 1.28.2 1.48-.69l2.68-12.57c.27-1.1-.41-1.53-1.13-1.27L3.43 11.55c-1.07.42-1.06 1.02-.18 1.29l4.04 1.26 9.38-5.92c.44-.27.85-.12.52.17" />
    </svg>
  );
}
