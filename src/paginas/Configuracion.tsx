import { useEffect, useState } from 'react';
import { ACCESOS, api, ROLES, usd, type Plan, type Sector } from '../api';
import { Campo, Cargando, ConfirmarEliminar, ErrorCaja, Estado, Modal, useCarga, useSesion, useToast } from '../ui';

const PESTANAS = ['General', 'Planes', 'Sectores', 'Usuarios', 'Auditoría'] as const;

export default function Configuracion() {
  const [p, setP] = useState<(typeof PESTANAS)[number]>('General');
  return (
    <>
      <div className="cabecera"><div><h1>Configuración</h1></div></div>
      <div className="pestanas" role="tablist">
        {PESTANAS.map((x) => <button key={x} role="tab" aria-selected={p === x} className={p === x ? 'activo' : ''} onClick={() => setP(x)}>{x}</button>)}
      </div>
      {p === 'General' && <General />}
      {p === 'Planes' && <Planes />}
      {p === 'Sectores' && <Sectores />}
      {p === 'Usuarios' && <Usuarios />}
      {p === 'Auditoría' && <Auditoria />}
    </>
  );
}

function General() {
  const toast = useToast();
  const { datos, error, recargar } = useCarga(() => api.get<Record<string, string>>('/configuracion'), []);
  const [f, setF] = useState<Record<string, string>>({});
  useEffect(() => { if (datos) setF(datos); }, [datos]);
  if (error) return <ErrorCaja mensaje={error} onReintentar={recargar} />;
  if (!datos) return <Cargando />;
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  async function guardar() {
    try { await api.put('/configuracion', f); toast('Configuración guardada'); recargar(); } catch (e) { toast((e as Error).message, 'error'); }
  }
  return (
    <div className="tarjeta">
      <h3>Empresa (aparece en los comprobantes)</h3>
      <div className="form">
        <Campo etiqueta="Nombre"><input value={f.empresa_nombre ?? ''} onChange={set('empresa_nombre')} /></Campo>
        <Campo etiqueta="RUC"><input value={f.empresa_ruc ?? ''} onChange={set('empresa_ruc')} /></Campo>
        <Campo etiqueta="Teléfono"><input value={f.empresa_telefono ?? ''} onChange={set('empresa_telefono')} /></Campo>
        <Campo etiqueta="Dirección"><input value={f.empresa_direccion ?? ''} onChange={set('empresa_direccion')} /></Campo>
      </div>
      <h3 style={{ marginTop: '1.2rem' }}>Avisos de cobro</h3>
      <div className="form">
        <Campo etiqueta="Recordar días antes del pago"><input type="number" min={0} max={15} value={f.avisos_dias_antes ?? ''} onChange={set('avisos_dias_antes')} /></Campo>
        <Campo etiqueta="Avisar de vencido días después"><input type="number" min={0} max={30} value={f.avisos_dias_despues ?? ''} onChange={set('avisos_dias_despues')} /></Campo>
        <Campo etiqueta="Aviso de corte desde (meses de deuda)"><input type="number" min={1} max={24} value={f.avisos_meses_corte ?? ''} onChange={set('avisos_meses_corte')} /></Campo>
        <Campo etiqueta="Avisos automáticos diarios (9:00)" ayuda={datos.telegram_configurado ? 'Se envían solos por Telegram; los de WhatsApp quedan en Avisos.' : 'Telegram no está configurado.'}>
          <select value={f.avisos_automaticos ?? '0'} onChange={(e) => setF({ ...f, avisos_automaticos: e.target.value })}>
            <option value="0">Desactivados</option><option value="1">Activados</option>
          </select>
        </Campo>
      </div>
      <div className="acciones" style={{ marginTop: '1rem' }}><button className="btn" onClick={guardar}>Guardar</button></div>
    </div>
  );
}

function Planes() {
  const toast = useToast();
  const { datos, error, recargar } = useCarga(() => api.get<Plan[]>('/planes'), []);
  const [editar, setEditar] = useState<Partial<Plan> | null>(null);
  const [eliminar, setEliminar] = useState<Plan | null>(null);
  const [precio, setPrecio] = useState('');
  async function desactivar(p: Plan) {
    try {
      await api.put(`/planes/${p.id}`, { ...p, precio: (p.precio_centavos / 100).toFixed(2), activo: 0 });
      toast(`"${p.nombre}" quedó inactivo`); setEliminar(null); recargar();
    } catch (e) { toast((e as Error).message, 'error'); }
  }
  async function guardar() {
    if (!editar) return;
    const cuerpo = { ...editar, precio };
    try {
      if (editar.id) await api.put(`/planes/${editar.id}`, cuerpo); else await api.post('/planes', cuerpo);
      toast('Plan guardado'); setEditar(null); recargar();
    } catch (e) { toast((e as Error).message, 'error'); }
  }
  if (error) return <ErrorCaja mensaje={error} onReintentar={recargar} />;
  return (
    <>
      <div className="acciones" style={{ marginBottom: '.8rem' }}>
        <button className="btn" onClick={() => { setEditar({ activo: 1 }); setPrecio(''); }}>+ Nuevo plan</button>
      </div>
      <div className="tabla-caja">
        <table>
          <thead><tr><th>Plan</th><th className="num">Valor mensual</th><th className="num">Clientes activos</th><th>Estado</th><th /></tr></thead>
          <tbody>{datos?.map((p) => (
            <tr key={p.id}>
              <td>{p.nombre}{p.descripcion && <span className="sub">{p.descripcion}</span>}</td>
              <td className="num">{usd(p.precio_centavos)}</td><td className="num">{p.clientes}</td>
              <td>{p.activo ? <Estado texto="Activo" tipo="ok" /> : <Estado texto="Inactivo" tipo="neutro" />}</td>
              <td className="acc">
                <button className="btn btn-sec btn-chico" onClick={() => { setEditar(p); setPrecio((p.precio_centavos / 100).toFixed(2)); }}>Editar</button>{' '}
                <button className="btn btn-sec btn-chico btn-texto-peligro" onClick={() => setEliminar(p)}>Eliminar</button>
              </td>
            </tr>
          ))}</tbody>
        </table>
        {!datos && <Cargando />}
      </div>
      {editar && (
        <Modal titulo={editar.id ? 'Editar plan' : 'Nuevo plan'} onCerrar={() => setEditar(null)} pie={<>
          <button className="btn btn-sec" onClick={() => setEditar(null)}>Cancelar</button><button className="btn" onClick={guardar}>Guardar</button>
        </>}>
          <div className="form">
            <Campo etiqueta="Nombre"><input value={editar.nombre ?? ''} onChange={(e) => setEditar({ ...editar, nombre: e.target.value })} autoFocus /></Campo>
            <Campo etiqueta="Valor mensual"><input inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)} /></Campo>
            <Campo etiqueta="Descripción"><input value={editar.descripcion ?? ''} onChange={(e) => setEditar({ ...editar, descripcion: e.target.value })} /></Campo>
            <Campo etiqueta="Estado" ayuda="Un plan inactivo no aparece para clientes nuevos.">
              <select value={editar.activo ? '1' : '0'} onChange={(e) => setEditar({ ...editar, activo: Number(e.target.value) })}>
                <option value="1">Activo</option><option value="0">Inactivo</option>
              </select>
            </Campo>
          </div>
          {editar.id && <p className="nota">Cambiar el valor aquí no modifica lo que pagan los clientes que ya tienen este plan. Para subirles el precio, use “Cambiar plan” en cada cliente.</p>}
        </Modal>
      )}
      {eliminar && (
        <ConfirmarEliminar titulo={`Eliminar plan “${eliminar.nombre}”`} bloqueado={(eliminar.usos ?? 0) > 0} onCerrar={() => setEliminar(null)}
          mensaje={(eliminar.usos ?? 0) > 0 ? (
            <>
              <p>No se puede eliminar: <strong>{eliminar.usos} cliente(s)</strong> tienen o tuvieron este plan, y sus cuotas y pagos dependen de él.</p>
              <p>Puede marcarlo como <strong>Inactivo</strong>: deja de aparecer para clientes nuevos y el historial queda intacto.</p>
              {eliminar.activo ? <button className="btn" onClick={() => desactivar(eliminar)}>Marcar como inactivo</button> : <p className="nota">Este plan ya está inactivo.</p>}
            </>
          ) : <p>Se eliminará el plan <strong>{eliminar.nombre}</strong> ({usd(eliminar.precio_centavos)}). Ningún cliente lo ha usado. Esta acción no se puede deshacer.</p>}
          onEliminar={async (confirmacion) => {
            await api.del(`/planes/${eliminar.id}`, { confirmacion });
            toast('Plan eliminado'); recargar();
          }} />
      )}
    </>
  );
}

function Sectores() {
  const toast = useToast();
  const { datos, error, recargar } = useCarga(() => api.get<Sector[]>('/sectores'), []);
  const [editar, setEditar] = useState<Partial<Sector> | null>(null);
  const [eliminar, setEliminar] = useState<Sector | null>(null);
  const [moverA, setMoverA] = useState('');
  async function guardar() {
    if (!editar) return;
    try {
      if (editar.id) await api.put(`/sectores/${editar.id}`, editar); else await api.post('/sectores', editar);
      toast('Sector guardado'); setEditar(null); recargar();
    } catch (e) { toast((e as Error).message, 'error'); }
  }
  if (error) return <ErrorCaja mensaje={error} onReintentar={recargar} />;
  return (
    <>
      <div className="acciones" style={{ marginBottom: '.8rem' }}><button className="btn" onClick={() => setEditar({ activo: 1 })}>+ Nuevo sector</button></div>
      <div className="tabla-caja">
        <table>
          <thead><tr><th>Sector</th><th className="num">Clientes activos</th><th>Estado</th><th /></tr></thead>
          <tbody>{datos?.map((s) => (
            <tr key={s.id}>
              <td>{s.nombre}{s.descripcion && <span className="sub">{s.descripcion}</span>}</td><td className="num">{s.clientes}</td>
              <td>{s.activo ? <Estado texto="Activo" tipo="ok" /> : <Estado texto="Inactivo" tipo="neutro" />}</td>
              <td className="acc">
                <button className="btn btn-sec btn-chico" onClick={() => setEditar(s)}>Editar</button>{' '}
                <button className="btn btn-sec btn-chico btn-texto-peligro" onClick={() => { setEliminar(s); setMoverA(''); }}>Eliminar</button>
              </td>
            </tr>
          ))}</tbody>
        </table>
        {!datos && <Cargando />}
      </div>
      {editar && (
        <Modal titulo={editar.id ? 'Editar sector' : 'Nuevo sector'} onCerrar={() => setEditar(null)} pie={<>
          <button className="btn btn-sec" onClick={() => setEditar(null)}>Cancelar</button><button className="btn" onClick={guardar}>Guardar</button>
        </>}>
          <div className="form">
            <Campo etiqueta="Nombre"><input value={editar.nombre ?? ''} onChange={(e) => setEditar({ ...editar, nombre: e.target.value })} autoFocus /></Campo>
            <Campo etiqueta="Descripción"><input value={editar.descripcion ?? ''} onChange={(e) => setEditar({ ...editar, descripcion: e.target.value })} /></Campo>
            <Campo etiqueta="Estado">
              <select value={editar.activo ? '1' : '0'} onChange={(e) => setEditar({ ...editar, activo: Number(e.target.value) })}>
                <option value="1">Activo</option><option value="0">Inactivo</option>
              </select>
            </Campo>
          </div>
        </Modal>
      )}
      {eliminar && (
        <ConfirmarEliminar titulo={`Eliminar sector “${eliminar.nombre}”`} bloqueado={(eliminar.usos ?? 0) > 0 && !moverA} onCerrar={() => setEliminar(null)}
          mensaje={(eliminar.usos ?? 0) > 0
            ? <p>Este sector tiene <strong>{eliminar.usos} cliente(s)</strong>. Elija a dónde pasan; se moverán y el sector se eliminará en un solo paso.</p>
            : <p>Se eliminará el sector <strong>{eliminar.nombre}</strong>. No tiene clientes. Esta acción no se puede deshacer.</p>}
          onEliminar={async (confirmacion) => {
            const r = await api.del<{ clientes_movidos: number }>(`/sectores/${eliminar.id}`, { confirmacion, mover_a: moverA || undefined });
            toast(r.clientes_movidos ? `Sector eliminado; ${r.clientes_movidos} cliente(s) movidos` : 'Sector eliminado'); recargar();
          }}>
          {(eliminar.usos ?? 0) > 0 && (
            <Campo etiqueta={`Mover sus ${eliminar.usos} cliente(s) a`}>
              <select value={moverA} onChange={(e) => setMoverA(e.target.value)} autoFocus>
                <option value="">Elija un sector…</option>
                {datos?.filter((x) => x.id !== eliminar.id).map((x) => <option key={x.id} value={x.id}>{x.nombre}{x.activo ? '' : ' (inactivo)'}</option>)}
                <option value="ninguno">Sin sector</option>
              </select>
            </Campo>
          )}
        </ConfirmarEliminar>
      )}
    </>
  );
}

const AYUDA_ROL: Record<string, string> = {
  administrador: 'Todo: clientes, cobros, anulaciones, reportes, gastos, planes, sectores, usuarios, configuración y auditoría.',
  economia: 'Dinero: cobrar, ver todos los pagos, anular pagos, reportes y gastos. Ve clientes y deudas, pero no los crea ni edita.',
  atencion_cliente: 'Clientes: crear, editar e importar clientes, cobrar, deudas y avisos. Solo ve los cobros que registró; sin reportes, gastos ni anulaciones.',
};

interface UsuarioFila { id: number; email: string; nombre: string; rol: string; activo: number; creado_en: string; tiene_telegram: number; telegram_chat_id?: string }

function Usuarios() {
  const yo = useSesion();
  const toast = useToast();
  const { datos, error, recargar } = useCarga(() => api.get<UsuarioFila[]>('/usuarios'), []);
  const roles = useCarga(() => api.get<Record<string, string[]>>('/roles'), []);
  const [verAccesos, setVerAccesos] = useState(false);
  // Se necesita al menos un usuario activo de cada rol, cada uno con su Telegram para poder ingresar.
  const faltan = datos ? Object.keys(ROLES).filter((r) => !datos.some((u) => u.rol === r && u.activo)) : [];
  const sinTelegram = datos ? datos.filter((u) => u.activo && !u.tiene_telegram) : [];
  const [editar, setEditar] = useState<Partial<UsuarioFila> | null>(null);
  const [enlace, setEnlace] = useState<{ usuario: UsuarioFila; enlace: string } | null>(null);
  async function generarEnlace(u: UsuarioFila) {
    try { setEnlace({ usuario: u, enlace: (await api.post<{ enlace: string }>(`/usuarios/${u.id}/telegram`)).enlace }); }
    catch (e) { toast((e as Error).message, 'error'); }
  }
  async function quitarTelegram(u: UsuarioFila) {
    try { await api.del(`/usuarios/${u.id}/telegram`); toast('Telegram desvinculado; sus sesiones se cerraron'); recargar(); }
    catch (e) { toast((e as Error).message, 'error'); }
  }
  async function guardar() {
    if (!editar) return;
    try {
      const datosUsuario = { ...editar, telegram_chat_id: editar.telegram_chat_id?.trim() || undefined };
      if (editar.id) await api.put(`/usuarios/${editar.id}`, datosUsuario); else await api.post('/usuarios', datosUsuario);
      toast(datosUsuario.telegram_chat_id ? 'Usuario guardado. Le llegó un mensaje de bienvenida por Telegram.' : 'Usuario guardado');
      setEditar(null); recargar();
    } catch (e) { toast((e as Error).message, 'error'); }
  }
  if (error) return <ErrorCaja mensaje={error} onReintentar={recargar} />;
  return (
    <>
      <p className="nota">Cada usuario entra con su correo y un código que le llega por <strong>Telegram</strong>. Al crearlo puede escribir su <strong>chat id</strong>, o después pulsar “Enlace Telegram” y enviarle ese enlace. El chat id se guarda <strong>cifrado</strong>: nadie puede verlo, ni el administrador.</p>
      {faltan.length > 0 && (
        <p className="sin-conexion" style={{ marginTop: '.8rem' }}>
          ⚠ Falta crear un usuario para: <strong>{faltan.map((r) => ROLES[r]).join(', ')}</strong>. El sistema necesita al menos 3 usuarios, uno por rol, cada uno con sus propios accesos.{' '}
          <button className="btn btn-chico" onClick={() => setEditar({ rol: faltan[0], activo: 1 })}>Crear {ROLES[faltan[0]]}</button>
        </p>
      )}
      {sinTelegram.length > 0 && (
        <p className="sin-conexion">⚠ Sin Telegram (no pueden ingresar todavía): {sinTelegram.map((u) => u.nombre).join(', ')}. Use “Enlace Telegram” o “Editar” para escribir su chat id.</p>
      )}
      <div className="rejilla rejilla-kpi" style={{ margin: '.8rem 0' }}>
        {Object.entries(ROLES).map(([r, nombre]) => {
          const activos = datos?.filter((u) => u.rol === r && u.activo) ?? [];
          const listos = activos.filter((u) => u.tiene_telegram).length;
          return (
            <div key={r} className="tarjeta" style={{ display: 'flex', flexDirection: 'column', gap: '.3rem' }}>
              <span style={{ fontSize: '.85rem', color: 'var(--texto-2, #64748b)' }}>{nombre}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '.5rem' }}>
                <strong style={{ fontSize: '1.4rem' }}>{activos.length}</strong>
                <Estado texto={listos ? 'Listo' : activos.length ? 'Sin Telegram' : 'Falta'} tipo={listos ? 'ok' : 'alerta'} />
              </div>
            </div>
          );
        })}
      </div>
      <div className="acciones" style={{ margin: '.8rem 0' }}>
        <button className="btn" onClick={() => setEditar({ rol: faltan[0] ?? 'atencion_cliente', activo: 1 })}>+ Nuevo usuario</button>
        <button className="btn btn-sec" onClick={() => setVerAccesos(!verAccesos)}>{verAccesos ? 'Ocultar' : 'Ver'} accesos por rol</button>
      </div>
      {verAccesos && roles.datos && (
        <div className="tabla-caja" style={{ marginBottom: '1rem' }}>
          <table>
            <thead><tr><th>Acceso</th>{Object.values(ROLES).map((n) => <th key={n} style={{ textAlign: 'center' }}>{n}</th>)}</tr></thead>
            <tbody>{ACCESOS.map(([clave, texto]) => (
              <tr key={clave}><td>{texto}</td>{Object.keys(ROLES).map((r) => (
                <td key={r} style={{ textAlign: 'center' }}>{roles.datos![r]?.includes(clave) ? '✓' : '—'}</td>
              ))}</tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <div className="tabla-caja">
        <table>
          <thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Telegram</th><th>Estado</th><th /></tr></thead>
          <tbody>{datos?.map((u) => (
            <tr key={u.id}>
              <td>{u.nombre}{u.id === yo.id && <span className="sub">(usted)</span>}</td><td>{u.email}</td><td>{ROLES[u.rol]}</td>
              <td>{u.tiene_telegram ? <Estado texto="Vinculado" tipo="ok" /> : <Estado texto="Sin vincular" tipo="alerta" />}</td>
              <td>{u.activo ? <Estado texto="Activo" tipo="ok" /> : <Estado texto="Sin acceso" tipo="neutro" />}</td>
              <td className="acc">
                {u.activo ? <button className="btn btn-sec btn-chico" onClick={() => generarEnlace(u)}>Enlace Telegram</button> : null}{' '}
                {u.tiene_telegram && u.id !== yo.id ? <button className="btn btn-sec btn-chico" onClick={() => quitarTelegram(u)}>Quitar Telegram</button> : null}{' '}
                <button className="btn btn-sec btn-chico" onClick={() => setEditar(u)}>Editar</button>
              </td>
            </tr>
          ))}</tbody>
        </table>
        {!datos && <Cargando />}
      </div>
      {enlace && (
        <Modal titulo={`Vincular Telegram de ${enlace.usuario.nombre}`} onCerrar={() => { setEnlace(null); recargar(); }} ancho={520}>
          <p>Envíe este enlace a <strong>{enlace.usuario.email}</strong>. Al abrirlo en Telegram y pulsar <strong>Iniciar</strong>, su cuenta queda vinculada. Vale 24 horas y un solo uso.</p>
          <input readOnly value={enlace.enlace} onFocus={(e) => e.target.select()} />
          <div className="acciones">
            <button className="btn btn-sec" onClick={() => { navigator.clipboard?.writeText(enlace.enlace); toast('Enlace copiado'); }}>Copiar enlace</button>
            <a className="btn" href={`https://wa.me/?text=${encodeURIComponent('Enlace para vincular tu Telegram al panel de TelTec Net: ' + enlace.enlace)}`} target="_blank" rel="noreferrer">Enviar por WhatsApp</a>
          </div>
        </Modal>
      )}
      {editar && (
        <Modal titulo={editar.id ? 'Editar usuario' : 'Nuevo usuario'} onCerrar={() => setEditar(null)} pie={<>
          <button className="btn btn-sec" onClick={() => setEditar(null)}>Cancelar</button><button className="btn" onClick={guardar}>Guardar</button>
        </>}>
          <div className="form">
            <Campo etiqueta="Nombre"><input value={editar.nombre ?? ''} onChange={(e) => setEditar({ ...editar, nombre: e.target.value })} autoFocus /></Campo>
            <Campo etiqueta="Correo"><input type="email" value={editar.email ?? ''} disabled={!!editar.id} onChange={(e) => setEditar({ ...editar, email: e.target.value })} /></Campo>
            <Campo etiqueta="Rol" ayuda={AYUDA_ROL[editar.rol ?? ''] ?? ''}>
              <select value={editar.rol} onChange={(e) => setEditar({ ...editar, rol: e.target.value })}>
                {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Campo>
            <Campo etiqueta={editar.id ? 'Cambiar chat id de Telegram (opcional)' : 'Chat id de Telegram'}
              ayuda={<>Antes, la persona abre el bot de TelTec en Telegram y pulsa <strong>Iniciar</strong>. Para saber su chat id, escribe a <strong>@userinfobot</strong> (es el número “Id”). Se comprueba enviándole un mensaje y se guarda cifrado. {editar.id ? 'Déjelo vacío para no cambiarlo.' : 'Si lo deja vacío, use “Enlace Telegram” después.'}</>}>
              <input inputMode="numeric" autoComplete="off" maxLength={20}
                placeholder={editar.id && editar.tiene_telegram ? '•••••••• (vinculado)' : 'Ej. 123456789'}
                value={editar.telegram_chat_id ?? ''} onChange={(e) => setEditar({ ...editar, telegram_chat_id: e.target.value.replace(/\D/g, '') })} />
            </Campo>
            {editar.id && (
              <Campo etiqueta="Acceso">
                <select value={editar.activo ? '1' : '0'} onChange={(e) => setEditar({ ...editar, activo: Number(e.target.value) })}>
                  <option value="1">Activo</option><option value="0">Sin acceso</option>
                </select>
              </Campo>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

function Auditoria() {
  const { datos, error, recargar } = useCarga(() => api.get<{ id: number; usuario: string; accion: string; entidad: string; entidad_id: number | null; detalle: string | null; creado_en: string }[]>('/auditoria'), []);
  if (error) return <ErrorCaja mensaje={error} onReintentar={recargar} />;
  if (!datos) return <Cargando />;
  return (
    <div className="tabla-caja">
      <table>
        <thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Detalle</th></tr></thead>
        <tbody>{datos.map((a) => (
          <tr key={a.id}>
            <td>{a.creado_en}</td><td>{a.usuario}</td><td>{a.accion} {a.entidad}{a.entidad_id ? ` #${a.entidad_id}` : ''}</td>
            <td style={{ fontSize: '.8rem', maxWidth: 380, wordBreak: 'break-word' }}>{a.detalle}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
