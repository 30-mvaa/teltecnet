// Cliente HTTP del panel. La sesión la maneja Cloudflare Access (cookie), no hay tokens en el navegador.

export class ApiError extends Error {
  constructor(message: string, public status: number, public campos?: Record<string, string>) {
    super(message);
  }
}

async function pedir<T>(metodo: string, url: string, cuerpo?: unknown, tipo?: string): Promise<T> {
  const init: RequestInit = { method: metodo, credentials: 'same-origin', redirect: 'manual', headers: {} };
  if (cuerpo !== undefined) {
    if (cuerpo instanceof Blob || cuerpo instanceof ArrayBuffer) {
      init.body = cuerpo;
      (init.headers as Record<string, string>)['Content-Type'] = tipo ?? 'application/octet-stream';
    } else {
      init.body = JSON.stringify(cuerpo);
      (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
    }
  }
  let res: Response;
  try {
    res = await fetch('/api' + url, init);
  } catch {
    throw new ApiError('No hay conexión con el servidor. Revise su internet.', 0);
  }
  // Cloudflare Access redirige al login cuando la sesión venció.
  if (res.type === 'opaqueredirect' || res.redirected || res.status === 401) {
    window.location.reload();
    throw new ApiError('Sesión vencida', 401);
  }
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(datos.error ?? `Error ${res.status}`, res.status, datos.campos);
  return datos as T;
}

export const api = {
  get: <T>(url: string) => pedir<T>('GET', url),
  post: <T>(url: string, cuerpo?: unknown) => pedir<T>('POST', url, cuerpo ?? {}),
  put: <T>(url: string, cuerpo?: unknown) => pedir<T>('PUT', url, cuerpo ?? {}),
  del: <T>(url: string) => pedir<T>('DELETE', url),
  subir: <T>(url: string, archivo: File) => pedir<T>('POST', url, archivo, archivo.type),
};

export function qs(params: Record<string, unknown>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== '' && v !== undefined && v !== null && v !== false) p.set(k, String(v));
  const s = p.toString();
  return s ? '?' + s : '';
}

// ---- Formatos ----
const fmtUsd = new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD' });
export const usd = (centavos: number | null | undefined) => fmtUsd.format((centavos ?? 0) / 100);
export const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const periodoNombre = (p: string) => `${MESES[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
export const fecha = (f: string | null | undefined) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '—');
export function hoyEC(): string {
  return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
}
export const METODOS: Record<string, string> = {
  efectivo: 'Efectivo', transferencia: 'Transferencia', deposito: 'Depósito', tarjeta: 'Tarjeta', cheque: 'Cheque',
};
export const ROLES: Record<string, string> = {
  administrador: 'Administrador', economia: 'Economía', atencion_cliente: 'Atención al cliente',
};

export interface Usuario {
  id: number; email: string; nombre: string; rol: keyof typeof ROLES; permisos: string[];
}
export interface Paginado<T> { datos: T[]; total: number; page: number; size: number; suma_centavos?: number }
export interface Plan { id: number; nombre: string; precio_centavos: number; descripcion: string | null; activo: number; clientes: number }
export interface Sector { id: number; nombre: string; descripcion: string | null; activo: number; clientes: number }
