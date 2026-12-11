import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, ROLES, type Usuario } from './api';
import { Cargando, SesionCtx, ToastProvider } from './ui';
import Inicio from './paginas/Inicio';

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

function Marco({ usuario, children }: { usuario: Usuario; children: React.ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  const loc = useLocation();
  useEffect(() => setAbierto(false), [loc.pathname]);
  const items = MENU.filter((m) => !m.permiso || usuario.permisos.includes(m.permiso));
  return (
    <div className="app">
      <aside className={`menu ${abierto ? 'menu-abierto' : ''}`}>
        <div className="marca">TelTec<span>Net</span></div>
        <nav>
          {items.map((m) => (
            <NavLink key={m.ruta} to={m.ruta} end={m.ruta === '/'} className={({ isActive }) => (isActive ? 'activo' : '')}>
              <span className="icono" aria-hidden>{m.icono}</span>{m.texto}
            </NavLink>
          ))}
        </nav>
        <div className="usuario">
          <strong>{usuario.nombre}</strong>
          <small>{ROLES[usuario.rol]}</small>
          <a href="/cdn-cgi/access/logout">Cerrar sesión</a>
        </div>
      </aside>
      {abierto && <div className="menu-fondo" onClick={() => setAbierto(false)} />}
      <main className="contenido">
        <button className="btn-menu" onClick={() => setAbierto(true)} aria-label="Abrir menú">☰</button>
        <Suspense fallback={<Cargando />}>{children}</Suspense>
      </main>
    </div>
  );
}

function Protegida({ permiso, usuario, children }: { permiso: string; usuario: Usuario; children: React.ReactNode }) {
  return usuario.permisos.includes(permiso) ? <>{children}</> : <Navigate to="/" replace />;
}

export default function App() {
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get<Usuario>('/yo').then(setUsuario).catch((e) => setError(e.message)); }, []);

  if (error) {
    return (
      <div className="pantalla-centro">
        <div className="tarjeta" style={{ maxWidth: 440 }}>
          <h1>TelTec Net</h1>
          <p>{error}</p>
          <a className="btn" href="/cdn-cgi/access/logout">Entrar con otro correo</a>
        </div>
      </div>
    );
  }
  if (!usuario) return <div className="pantalla-centro"><Cargando /></div>;

  const p = (permiso: string, el: React.ReactNode) => <Protegida permiso={permiso} usuario={usuario}>{el}</Protegida>;
  return (
    <SesionCtx.Provider value={usuario}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/comprobante/:id" element={<Suspense fallback={<Cargando />}><Comprobante /></Suspense>} />
            <Route path="*" element={
              <Marco usuario={usuario}>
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
    </SesionCtx.Provider>
  );
}
