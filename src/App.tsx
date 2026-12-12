import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, ROLES, type Usuario } from './api';
import { Cargando, Modal, SesionCtx, ToastProvider } from './ui';
import Intro from './Intro';
import Login from './Login';
import Inicio from './paginas/Inicio';
import { useEnLinea, useInstalacion } from './instalar';
import logoChico from './assets/logo-chico.webp';

const DescargarApp = lazy(() => import('./DescargarApp'));

// Cada sección se descarga solo cuando se abre.
const Clientes = lazy(() => import('./paginas/Clientes'));
const Cobrar = lazy(() => import('./paginas/Cobrar'));
const Pagos = lazy(() => import('./paginas/Pagos'));
const Comprobante = lazy(() => import('./paginas/Comprobante'));
const Deudas = lazy(() => import('./paginas/Deudas'));
const Gastos = lazy(() => import('./paginas/Gastos'));
const Reportes = lazy(() => import('./paginas/Reportes'));
const Notificaciones = lazy(() => import('./paginas/Notificaciones'));
const Configuracion = lazy(() => import('./paginas/Configuracion'));

const MENU: { ruta: string; texto: string; icono: string; permiso?: string }[] = [
  { ruta: '/', texto: 'Inicio', icono: '⌂' },
  { ruta: '/clientes', texto: 'Clientes', icono: '👥', permiso: 'clientes:leer' },
  { ruta: '/cobrar', texto: 'Cobrar', icono: '💵', permiso: 'pagos:registrar' },
  { ruta: '/pagos', texto: 'Pagos', icono: '🧾', permiso: 'pagos:registrar' },
  { ruta: '/deudas', texto: 'Deudas', icono: '⏰', permiso: 'deudas:leer' },
  { ruta: '/notificaciones', texto: 'Avisos', icono: '🔔', permiso: 'notificaciones' },
  { ruta: '/gastos', texto: 'Gastos', icono: '📉', permiso: 'gastos' },
  { ruta: '/reportes', texto: 'Reportes', icono: '📊', permiso: 'reportes:leer' },
  { ruta: '/configuracion', texto: 'Configuración', icono: '⚙', permiso: 'configuracion' },
];

function Marco({ usuario, children, onSalir }: { usuario: Usuario; children: React.ReactNode; onSalir: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [enlace, setEnlace] = useState<string | null>(null);
  const [descargar, setDescargar] = useState(false);
  const { instalada } = useInstalacion();
  const enLinea = useEnLinea();
  const loc = useLocation();
  useEffect(() => setAbierto(false), [loc.pathname]);
  const items = MENU.filter((m) => !m.permiso || usuario.permisos.includes(m.permiso))
    .map((m) => (m.ruta === '/pagos' && !usuario.permisos.includes('pagos:ver_todos') ? { ...m, texto: 'Mis cobros' } : m));
  return (
    <div className="app">
      <aside className={`menu ${abierto ? 'menu-abierto' : ''}`}>
        <div className="marca"><img src={logoChico} alt="TelTec Net" /></div>
        <nav>
          {items.map((m) => (
            <NavLink key={m.ruta} to={m.ruta} end={m.ruta === '/'} className={({ isActive }) => (isActive ? 'activo' : '')}>
              <span className="icono" aria-hidden>{m.icono}</span>{m.texto}
            </NavLink>
          ))}
          {!instalada && (
            <button className="menu-app" onClick={() => { setAbierto(false); setDescargar(true); }}>
              <span className="icono" aria-hidden>📱</span>Descargar app móvil
            </button>
          )}
        </nav>
        <div className="usuario">
          <strong>{usuario.nombre}</strong>
          <small>{ROLES[usuario.rol]}</small>
          {!usuario.tiene_telegram && (
            <button className="enlace-menu" onClick={async () => {
              try { setEnlace((await api.post<{ enlace: string }>('/yo/telegram')).enlace); } catch (e) { setEnlace('ERROR:' + (e as Error).message); }
            }}>Vincular mi Telegram</button>
          )}
          <button className="enlace-menu" onClick={onSalir}>Cerrar sesión</button>
        </div>
      </aside>
      {abierto && <div className="menu-fondo" onClick={() => setAbierto(false)} />}
      {enlace && (
        <Modal titulo="Vincular mi Telegram" onCerrar={() => setEnlace(null)} ancho={480}>
          {enlace.startsWith('ERROR:') ? <p className="error">{enlace.slice(6)}</p> : (
            <>
              <p>Abra este enlace en su teléfono (con Telegram instalado) y pulse <strong>Iniciar</strong>. Vale 24 horas y un solo uso.</p>
              <a className="btn" href={enlace} target="_blank" rel="noreferrer">Abrir en Telegram</a>
            </>
          )}
        </Modal>
      )}
      {descargar && <Suspense fallback={null}><DescargarApp onCerrar={() => setDescargar(false)} /></Suspense>}
      <main className="contenido">
        {!enLinea && <div className="sin-conexion" role="alert">Sin conexión a internet. Para cobrar o guardar cambios necesita señal; inténtelo de nuevo al reconectar.</div>}
        <div className="barra-superior">
          <button className="btn-menu" onClick={() => setAbierto(true)} aria-label="Abrir menú">☰</button>
          <img src={logoChico} alt="TelTec Net" className="logo-movil" />
        </div>
        <Suspense fallback={<Cargando />}>{children}</Suspense>
      </main>
      <BarraInferior usuario={usuario} onMenu={() => setAbierto(true)} />
    </div>
  );
}

/** Navegación inferior en el teléfono: lo más usado a un toque. */
function BarraInferior({ usuario, onMenu }: { usuario: Usuario; onMenu: () => void }) {
  const p = (x: string) => usuario.permisos.includes(x);
  return (
    <nav className="barra-inferior" aria-label="Navegación rápida">
      <NavLink to="/" end><span aria-hidden>⌂</span>Inicio</NavLink>
      {p('pagos:registrar') && <NavLink to="/cobrar" className="cobrar"><span aria-hidden>💵</span>Cobrar</NavLink>}
      {p('clientes:leer') && <NavLink to="/clientes"><span aria-hidden>👥</span>Clientes</NavLink>}
      {p('deudas:leer') && <NavLink to="/deudas"><span aria-hidden>⏰</span>Deudas</NavLink>}
      <button onClick={onMenu}><span aria-hidden>☰</span>Más</button>
    </nav>
  );
}

function Protegida({ permiso, usuario, children }: { permiso: string; usuario: Usuario; children: React.ReactNode }) {
  return usuario.permisos.includes(permiso) ? <>{children}</> : <Navigate to="/" replace />;
}

export default function App() {
  // Flujo: al abrir la app → construcción del logo → ingreso. Al salir → construcción del logo → ingreso.
  const [intro, setIntro] = useState(true);
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [estado, setEstado] = useState<'cargando' | 'login' | 'listo'>('login');
  const [aviso, setAviso] = useState('');

  const cargarUsuario = useCallback(() => {
    api.get<Usuario>('/yo')
      .then((u) => { setUsuario(u); setEstado('listo'); })
      .catch(() => { setUsuario(null); setEstado('login'); });
  }, []);

  // Al iniciar se pide ingresar siempre: se cierra cualquier sesión anterior de este navegador.
  useEffect(() => { api.post('/auth/salir').catch(() => {}); }, []);
  useEffect(() => {
    const vencida = () => { setUsuario(null); setAviso('Su sesión terminó. Vuelva a ingresar.'); setEstado('login'); };
    window.addEventListener('tt-sesion-vencida', vencida);
    return () => window.removeEventListener('tt-sesion-vencida', vencida);
  }, []);

  const finIntro = useCallback(() => setIntro(false), []);
  const salir = useCallback(async () => {
    await api.post('/auth/salir').catch(() => {});
    window.history.replaceState(null, '', '/');
    setUsuario(null); setAviso(''); setEstado('login');
    setIntro(true);
  }, []);

  // La intro se dibuja ENCIMA: al desvanecerse deja ver el ingreso (o el panel) sin parpadeos.
  const capaIntro = intro ? <Intro onFin={finIntro} /> : null;
  if (estado === 'login') return <><Login aviso={aviso} onEntrar={() => { setAviso(''); setEstado('cargando'); cargarUsuario(); }} />{capaIntro}</>;
  if (!usuario) return <><div className="pantalla-centro pantalla-oscura"><Cargando /></div>{capaIntro}</>;

  const p = (permiso: string, el: React.ReactNode) => <Protegida permiso={permiso} usuario={usuario}>{el}</Protegida>;
  return (
    <SesionCtx.Provider value={usuario}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/comprobante/:id" element={<Suspense fallback={<Cargando />}><Comprobante /></Suspense>} />
            <Route path="*" element={
              <Marco usuario={usuario} onSalir={salir}>
                <Routes>
                  <Route path="/" element={<Inicio />} />
                  <Route path="/clientes" element={p('clientes:leer', <Clientes />)} />
                  <Route path="/clientes/:id" element={p('clientes:leer', <Clientes />)} />
                  <Route path="/cobrar" element={p('pagos:registrar', <Cobrar />)} />
                  <Route path="/cobrar/:clienteId" element={p('pagos:registrar', <Cobrar />)} />
                  <Route path="/pagos" element={p('pagos:registrar', <Pagos />)} />
                  <Route path="/deudas" element={p('deudas:leer', <Deudas />)} />
                  <Route path="/notificaciones" element={p('notificaciones', <Notificaciones />)} />
                  <Route path="/gastos" element={p('gastos', <Gastos />)} />
                  <Route path="/reportes" element={p('reportes:leer', <Reportes />)} />
                  <Route path="/configuracion" element={p('configuracion', <Configuracion />)} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Marco>
            } />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
      {capaIntro}
    </SesionCtx.Provider>
  );
}
