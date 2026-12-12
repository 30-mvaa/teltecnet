import { useEffect, useState } from 'react';
import { Modal } from './ui';
import { useInstalacion } from './instalar';

/** Ventana "Descargar app móvil": instalar en el teléfono o escanear el QR desde la computadora. */
export default function DescargarApp({ onCerrar }: { onCerrar: () => void }) {
  const { puedeInstalar, instalada, sistema, instalar } = useInstalacion();
  const [qr, setQr] = useState('');
  const [resultado, setResultado] = useState('');
  const url = `${location.origin}/?app=1`;

  useEffect(() => {
    if (sistema !== 'escritorio') return;
    import('qrcode-generator').then(({ default: qrcode }) => {
      const q = qrcode(0, 'M');
      q.addData(url);
      q.make();
      setQr(q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }));
    });
  }, [sistema, url]);

  return (
    <Modal titulo="Descargar app móvil" onCerrar={onCerrar} ancho={520}>
      <div className="app-movil">
        <img src="/icono-192.png" alt="" width={72} height={72} />
        <div>
          <strong>TelTec Net en su teléfono</strong>
          <p>Cobre, registre clientes y revise deudas desde el celular. Se abre a pantalla completa con su propio ícono y usa el mismo ingreso por Telegram.</p>
        </div>
      </div>

      {instalada && <p className="nota">✓ Ya está usando la app instalada.</p>}

      {!instalada && puedeInstalar && (
        <>
          <button className="btn btn-ok btn-grande" onClick={async () => {
            setResultado((await instalar()) ? 'Listo: busque “TelTec Net” en su pantalla de inicio.' : 'Instalación cancelada.');
          }}>⬇ Instalar la app ahora</button>
          {resultado && <p className="nota">{resultado}</p>}
        </>
      )}

      {!instalada && !puedeInstalar && sistema === 'ios' && (
        <ol className="pasos">
          <li>Abra esta página en <strong>Safari</strong>.</li>
          <li>Toque el botón <strong>Compartir</strong> <IconoCompartir /> (cuadro con flecha hacia arriba, en la barra de abajo).</li>
          <li>Elija <strong>“Agregar a pantalla de inicio”</strong> y luego <strong>Agregar</strong>.</li>
        </ol>
      )}

      {!instalada && !puedeInstalar && sistema === 'android' && (
        <ol className="pasos">
          <li>Abra esta página en <strong>Chrome</strong>.</li>
          <li>Toque el menú <strong>⋮</strong> (arriba a la derecha).</li>
          <li>Elija <strong>“Instalar aplicación”</strong> o <strong>“Agregar a pantalla principal”</strong>.</li>
        </ol>
      )}

      {sistema === 'escritorio' && (
        <div className="qr-caja">
          <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} aria-label="Código QR para abrir el panel en el teléfono" />
          <div>
            <strong>Desde el teléfono:</strong>
            <ol className="pasos">
              <li>Escanee este código con la cámara.</li>
              <li>Se abre el panel: toque <strong>“Descargar app móvil”</strong> en el menú.</li>
              <li>Toque <strong>Instalar</strong> (Android) o siga los pasos de “Agregar a inicio” (iPhone).</li>
            </ol>
            <small className="sub">{url}</small>
            {puedeInstalar && <button className="btn btn-sec" style={{ marginTop: '.6rem' }} onClick={() => instalar()}>Instalar también en esta computadora</button>}
          </div>
        </div>
      )}
      <p className="sub">Los cobros y registros necesitan internet: así nunca quedan pagos sin guardar ni duplicados.</p>
    </Modal>
  );
}

/** Ícono "Compartir" de Safari en iPhone (cuadro con flecha hacia arriba). */
function IconoCompartir() {
  return (
    <svg aria-hidden width="17" height="20" viewBox="0 0 17 20" fill="none" stroke="#0a84ff" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: '-3px', margin: '0 2px' }}>
      <path d="M8.5 1.5v11M4.8 5.2 8.5 1.5l3.7 3.7" />
      <path d="M5.5 8H3a1.5 1.5 0 0 0-1.5 1.5v7A1.5 1.5 0 0 0 3 18h11a1.5 1.5 0 0 0 1.5-1.5v-7A1.5 1.5 0 0 0 14 8h-2.5" />
    </svg>
  );
}
