// Exportar e importar Excel. Las librerías se cargan solo cuando se usan (el panel queda liviano).

export type Columna<T> = { titulo: string; valor: (fila: T) => string | number | null | undefined; ancho?: number };

export async function exportarExcel<T>(nombreArchivo: string, columnas: Columna<T>[], filas: T[]) {
  const { default: writeExcelFile } = await import('write-excel-file/browser');
  const cab = columnas.map((c) => ({ value: c.titulo, fontWeight: 'bold' as const }));
  const datos = filas.map((f) => columnas.map((c) => {
    const v = c.valor(f);
    if (v === null || v === undefined || v === '') return null;
    return typeof v === 'number' ? { value: v, type: Number } : { value: String(v), type: String };
  }));
  await writeExcelFile([cab, ...datos] as never, { columns: columnas.map((c) => ({ width: c.ancho ?? 16 })) } as never)
    .toFile(nombreArchivo.endsWith('.xlsx') ? nombreArchivo : nombreArchivo + '.xlsx');
}

/** Normaliza un encabezado: "Fecha de registro" -> "fecha_de_registro" */
function clave(s: unknown): string {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function aTexto(v: unknown): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

/** Lee CSV (coma o punto y coma) o Excel y devuelve filas como objetos con claves normalizadas. */
export async function leerArchivo(archivo: File): Promise<Record<string, string>[]> {
  let filas: unknown[][];
  if (/\.xlsx$/i.test(archivo.name)) {
    const { readSheet } = await import('read-excel-file/browser');
    filas = (await readSheet(archivo)) as unknown[][];
  } else if (/\.(csv|txt)$/i.test(archivo.name)) {
    filas = parsearCsv(await archivo.text());
  } else {
    throw new Error('Formato no soportado. Use un archivo .xlsx o .csv');
  }
  // Ignora filas vacías y comentarios ("# ...").
  filas = filas.filter((f) => f.some((c) => aTexto(c)) && !aTexto(f[0]).startsWith('#'));
  if (filas.length < 2) throw new Error('El archivo no tiene datos (se necesita una fila de encabezados y al menos una fila).');
  const cab = filas[0].map(clave);
  return filas.slice(1).map((f) => Object.fromEntries(cab.map((k, i) => [k, aTexto(f[i])]).filter(([k]) => k)));
}

function parsearCsv(texto: string): string[][] {
  texto = texto.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const primera = texto.split('\n')[0] ?? '';
  const sep = (primera.match(/;/g)?.length ?? 0) > (primera.match(/,/g)?.length ?? 0) ? ';' : ',';
  const filas: string[][] = [];
  let fila: string[] = [], celda = '', comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (comillas) {
      if (ch === '"' && texto[i + 1] === '"') { celda += '"'; i++; }
      else if (ch === '"') comillas = false;
      else celda += ch;
    } else if (ch === '"') comillas = true;
    else if (ch === sep) { fila.push(celda); celda = ''; }
    else if (ch === '\n') { fila.push(celda); filas.push(fila); fila = []; celda = ''; }
    else celda += ch;
  }
  if (celda || fila.length) { fila.push(celda); filas.push(fila); }
  return filas;
}
