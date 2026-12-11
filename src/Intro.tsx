import { useEffect, useState } from 'react';

/**
 * Pantalla de entrada: una antena capta la señal (ondas que llegan, barras que se llenan)
 * y con ella se forma el logo de TelTec Net. Dura ~4 s; un toque o una tecla la salta.
 */
export default function Intro({ onFin }: { onFin: () => void }) {
  const reducido = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [estado, setEstado] = useState('Buscando señal…');
  const [saliendo, setSaliendo] = useState(false);

  useEffect(() => {
    const t: number[] = [];
    const salir = () => { setSaliendo(true); t.push(window.setTimeout(onFin, 450)); };
    if (reducido) {
      setEstado('Señal recibida');
      t.push(window.setTimeout(salir, 900));
    } else {
      t.push(window.setTimeout(() => setEstado('Recibiendo señal…'), 700));
      t.push(window.setTimeout(() => setEstado('Señal recibida ✓'), 2100));
      t.push(window.setTimeout(salir, 3900));
    }
    const tecla = () => salir();
    window.addEventListener('keydown', tecla);
    return () => { t.forEach(clearTimeout); window.removeEventListener('keydown', tecla); };
  }, [onFin, reducido]);

  return (
    <div className={`intro ${reducido ? 'intro-quieta' : ''} ${saliendo ? 'intro-sale' : ''}`} onClick={() => { setSaliendo(true); setTimeout(onFin, 300); }}
      role="img" aria-label="TelTec Net">
      <div className="intro-rejilla" aria-hidden />
      <div className="intro-escena" aria-hidden>
        <div className="intro-antena">
          {[0, 1, 2, 3, 4].map((i) => <span key={i} className={`onda onda-${i}`} />)}
          <svg viewBox="0 0 120 170" className="torre">
            <defs>
              <linearGradient id="gTorre" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#5ff0ff" /><stop offset="1" stopColor="#1a4fd6" />
              </linearGradient>
            </defs>
            {/* mástil reticulado */}
            <path pathLength={1} className="trazo" d="M60 30 L30 165 M60 30 L90 165 M42 112 L78 112 M36 140 L84 140 M48 84 L72 84 M53 58 L67 58
              M42 112 L72 84 M78 112 L48 84 M36 140 L78 112 M84 140 L42 112 M48 84 L67 58 M72 84 L53 58" />
            {/* antena receptora */}
            <path pathLength={1} className="trazo" d="M60 30 L60 8" />
            <path pathLength={1} className="trazo brazo" d="M44 22 Q60 6 76 22" />
            <circle cx="60" cy="8" r="5" className="led" />
          </svg>
          <div className="barras">{[0, 1, 2, 3].map((i) => <i key={i} className={`barra barra-${i}`} />)}</div>
        </div>
        <div className="intro-logo">
          <img src="/logo.webp" alt="" className="logo-capa logo-g1" />
          <img src="/logo.webp" alt="" className="logo-capa logo-g2" />
          <img src="/logo.webp" alt="" className="logo-capa logo-base" />
          <span className="escaneo" />
          <span className="destello" />
        </div>
      </div>
      <p className="intro-estado">{estado}</p>
      <span className="intro-saltar">Toque para continuar</span>
    </div>
  );
}
