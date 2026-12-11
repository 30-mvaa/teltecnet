import { useEffect, useState } from 'react';
import { api, qs, usd, type Paginado } from '../api';
import { useDebounce } from '../ui';

export interface ClienteBreve {
  id: number; cedula: string; nombres: string; apellidos: string; estado: string;
  plan: string | null; deuda_centavos: number; meses_deuda: number; telefono: string | null; sector: string | null;
}

/** Buscador de clientes con sugerencias (el campo nunca se bloquea mientras busca). */
export default function BuscarCliente({ onElegir, placeholder, autoFocus }: {
  onElegir: (c: ClienteBreve) => void; placeholder?: string; autoFocus?: boolean;
}) {
  const [texto, setTexto] = useState('');
  const [lista, setLista] = useState<ClienteBreve[]>([]);
  const q = useDebounce(texto.trim(), 250);
  useEffect(() => {
    if (q.length < 2) { setLista([]); return; }
    let vigente = true;
    api.get<Paginado<ClienteBreve>>('/clientes' + qs({ q, size: 8 })).then((r) => vigente && setLista(r.datos)).catch(() => {});
    return () => { vigente = false; };
  }, [q]);
  return (
    <div>
      <input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus={autoFocus}
        placeholder={placeholder ?? 'Buscar por nombre, cédula, teléfono o email…'} aria-label="Buscar cliente" />
      {lista.length > 0 && (
        <div className="sugerencias">
          {lista.map((c) => (
            <button key={c.id} onClick={() => { onElegir(c); setTexto(''); setLista([]); }}>
              <strong>{c.nombres} {c.apellidos}</strong> · {c.cedula}
              <span className="sub">
                {c.plan ?? 'Sin plan'} · {c.sector ?? 'Sin sector'}
                {c.deuda_centavos > 0 ? ` · Debe ${usd(c.deuda_centavos)} (${c.meses_deuda} mes${c.meses_deuda === 1 ? '' : 'es'})` : ' · Al día'}
                {c.estado !== 'activo' ? ` · ${c.estado}` : ''}
              </span>
            </button>
          ))}
        </div>
      )}
      {q.length >= 2 && lista.length === 0 && <small className="sub">Sin resultados para “{q}”.</small>}
    </div>
  );
}
