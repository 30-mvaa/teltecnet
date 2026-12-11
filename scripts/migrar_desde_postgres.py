#!/usr/bin/env python3
"""
Convierte un volcado de PostgreSQL del sistema anterior (pg_dump en formato texto)
en un archivo SQL para la base D1 del nuevo panel.

Uso:
    pg_dump "$DATABASE_URL" --data-only --no-owner -t clientes -t planes -t sectores \
        -t clientes_planes -t pagos -t gastos -t usuarios > datos/anterior.sql
    python3 scripts/migrar_desde_postgres.py datos/anterior.sql migracion-datos.sql [AAAA-MM-DD]

Luego:
    npx wrangler d1 execute teltec --remote --file migracion-datos.sql

Qué hace:
- Copia sectores, planes, usuarios, clientes, historial de planes, pagos y gastos.
- Genera las cuotas mensuales de cada cliente activo desde su registro hasta hoy.
- Reparte los pagos existentes entre esas cuotas: primero al mes que dice el
  concepto del pago ("Pago mensual - Enero 2025 - ..."), el resto a la cuota
  pendiente más antigua. La deuda resultante es la misma que calculaba el
  sistema anterior (meses transcurridos × precio − total pagado).
- No incluye notificaciones antiguas.

Este archivo NO contiene datos: los datos solo están en el volcado y en el SQL
generado, que NO deben subirse a git (están en .gitignore).
"""
import re
import sys
import unicodedata
from datetime import date, datetime, timedelta, timezone
from calendar import monthrange

MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
         'septiembre', 'octubre', 'noviembre', 'diciembre']
CATEGORIAS = ['Proveedores', 'Transporte', 'Mantenimiento', 'Oficina', 'Servicios', 'Otros']
METODOS = ['efectivo', 'transferencia', 'tarjeta', 'cheque', 'deposito']
ROLES = ['administrador', 'economia', 'atencion_cliente']


def leer_copy(texto, tabla):
    m = re.search(r'^COPY (?:public\.)?' + tabla + r' \(([^)]*)\) FROM stdin;\n(.*?)^\\\.$', texto, re.S | re.M)
    if not m:
        return []
    cols = [c.strip().strip('"') for c in m.group(1).split(',')]
    filas = []
    for linea in m.group(2).split('\n'):
        if not linea:
            continue
        valores = [None if v == '\\N' else v.replace('\\t', '\t').replace('\\n', '\n').replace('\\\\', '\\')
                   for v in linea.split('\t')]
        filas.append(dict(zip(cols, valores)))
    return filas


def q(v):
    if v is None:
        return 'NULL'
    if isinstance(v, (int, float)):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"


def arreglar(s):
    """Corrige textos con codificación rota (ej. 'B√°sico' -> 'Básico')."""
    if s is None:
        return None
    try:
        r = s.encode('mac_roman').decode('utf-8')
        return r
    except (UnicodeEncodeError, UnicodeDecodeError):
        return s


def normalizar(s):
    s = unicodedata.normalize('NFD', s or '')
    s = ''.join(ch for ch in s if unicodedata.category(ch) != 'Mn')
    return re.sub(r'\s+', ' ', s.lower()).strip()


def centavos(v):
    return int(round(float(v) * 100))


def fecha(v):
    return v[:10] if v else None


def sumar_meses(d, n, dia_base):
    total = d.year * 12 + (d.month - 1) + n
    y, m = divmod(total, 12)
    m += 1
    return date(y, m, min(dia_base, monthrange(y, m)[1]))


def periodo_del_concepto(concepto):
    if not concepto:
        return None
    m = re.search(r'(' + '|'.join(MESES) + r')\s+(\d{4})', normalizar(concepto))
    if not m:
        return None
    return f"{m.group(2)}-{MESES.index(m.group(1)) + 1:02d}"


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    origen, destino = sys.argv[1], sys.argv[2]
    hoy = date.fromisoformat(sys.argv[3]) if len(sys.argv) > 3 else (datetime.now(timezone.utc) - timedelta(hours=5)).date()
    texto = open(origen, encoding='utf-8').read()
    sql = ['PRAGMA defer_foreign_keys = ON;']
    avisos = []

    # ---- Sectores ----
    for s in leer_copy(texto, 'sectores'):
        sql.append(f"INSERT INTO sectores (id, nombre, descripcion, activo) VALUES ({int(s['id_sector'])}, "
                   f"{q(arreglar(s['nombre_sector']).strip())}, {q(arreglar(s.get('descripcion')))}, {1 if s.get('estado', 'activo') == 'activo' else 0});")

    # ---- Planes ----
    precio_plan = {}
    nombres_usados = set()
    for p in leer_copy(texto, 'planes'):
        nombre = arreglar(p['tipo_plan']).strip() or f"Plan {p['id_plan']}"
        if normalizar(nombre) in nombres_usados:
            nombre = f"{nombre} ({p['id_plan']})"
        nombres_usados.add(normalizar(nombre))
        precio_plan[int(p['id_plan'])] = centavos(p['precio'])
        sql.append(f"INSERT INTO planes (id, nombre, precio_centavos, descripcion, activo) VALUES ({int(p['id_plan'])}, {q(nombre)}, "
                   f"{centavos(p['precio'])}, {q(arreglar(p.get('descripcion')))}, {1 if p.get('estado') == 'activo' else 0});")

    # ---- Usuarios ----
    for u in leer_copy(texto, 'usuarios'):
        rol = u.get('rol') if u.get('rol') in ROLES else 'atencion_cliente'
        sql.append(f"INSERT INTO usuarios (email, nombre, rol, activo) VALUES ({q(u['email'].lower().strip())}, "
                   f"{q(arreglar(u.get('nombre')) or u['email'])}, {q(rol)}, {1 if u.get('activo') in ('t', 'true', '1') else 0});")

    # ---- Clientes ----
    clientes = {}
    for c in leer_copy(texto, 'clientes'):
        cid = int(c['id'])
        cedula = re.sub(r'\D', '', c['cedula'] or '')
        if len(cedula) in (9, 12):  # se perdió el 0 inicial (provincias 01-09)
            avisos.append(f"Cliente {cid}: se agregó el 0 inicial a '{cedula}'.")
            cedula = '0' + cedula
        if len(cedula) not in (10, 13):
            avisos.append(f"Cliente {cid}: cédula/RUC '{c['cedula']}' no tiene 10 ni 13 dígitos; se omitió.")
            continue
        estado = c.get('estado') if c.get('estado') in ('activo', 'suspendido', 'inactivo') else 'activo'
        nombres, apellidos = arreglar(c['nombres']).strip(), arreglar(c['apellidos']).strip()
        email = (c.get('email') or '').strip().lower() or None
        telefono = re.sub(r'[^\d+]', '', c.get('telefono') or '') or None
        registro = fecha(c['fecha_registro']) or hoy.isoformat()
        busqueda = normalizar(' '.join([cedula, nombres, apellidos, email or '', telefono or '']))
        clientes[cid] = {'registro': date.fromisoformat(registro), 'estado': estado}
        sql.append(
            "INSERT INTO clientes (id, cedula, nombres, apellidos, fecha_nacimiento, direccion, email, telefono, sector_id, "
            "estado, fecha_registro, telegram_chat_id, busqueda) VALUES "
            f"({cid}, {q(cedula)}, {q(nombres)}, {q(apellidos)}, {q(fecha(c.get('fecha_nacimiento')))}, {q(arreglar(c.get('direccion')))}, "
            f"{q(email)}, {q(telefono)}, {c['id_sector'] if c.get('id_sector') else 'NULL'}, {q(estado)}, {q(registro)}, "
            f"{q(c.get('telegram_chat_id') or None)}, {q(busqueda)});")

    # ---- Historial de planes (un solo plan abierto por cliente) ----
    tramos = {}
    for cp in leer_copy(texto, 'clientes_planes'):
        cid = int(cp['id_cliente'])
        if cid not in clientes:
            continue
        tramos.setdefault(cid, []).append({
            'plan': int(cp['id_plan']), 'desde': fecha(cp['fecha_inicio']) or clientes[cid]['registro'].isoformat(),
            'hasta': fecha(cp.get('fecha_fin')), 'activo': cp.get('estado') == 'activo'})
    for cid, lista in tramos.items():
        lista.sort(key=lambda t: (t['desde'], t['activo']))
        for i, t in enumerate(lista):
            if t['hasta'] is None and i < len(lista) - 1:
                t['hasta'] = lista[i + 1]['desde']
            if i == len(lista) - 1 and not t['activo'] and t['hasta'] is None:
                t['hasta'] = t['desde']
            if t['hasta'] is not None and t['hasta'] <= t['desde'] and i < len(lista) - 1:
                continue  # tramo vacío
            sql.append(f"INSERT INTO clientes_planes (cliente_id, plan_id, precio_centavos, desde, hasta) VALUES "
                       f"({cid}, {t['plan']}, {precio_plan.get(t['plan'], 100)}, {q(t['desde'])}, {q(t['hasta'])});")

    def precio_en(cid, dia):
        lista = tramos.get(cid, [])
        elegido = None
        for t in lista:
            if t['desde'] <= dia and (t['hasta'] is None or t['hasta'] > dia):
                if not elegido or t['desde'] > elegido['desde']:
                    elegido = t
        if elegido:
            return precio_plan.get(elegido['plan'])
        if lista and dia < lista[0]['desde']:
            return precio_plan.get(lista[0]['plan'])
        return None

    # ---- Cuotas hasta hoy ----
    cuotas = {}  # cid -> lista ordenada de dicts
    for cid, cli in clientes.items():
        if cli['estado'] != 'activo' or cid not in tramos:
            continue
        reg = cli['registro']
        lista = []
        n = 1
        while True:
            vence = sumar_meses(reg, n, reg.day)
            if vence > hoy:
                break
            precio = precio_en(cid, vence.isoformat())
            if precio:
                lista.append({'periodo': vence.isoformat()[:7], 'vence': vence.isoformat(), 'monto': precio, 'pagado': 0, 'asign': []})
            n += 1
        cuotas[cid] = lista

    def cuota_futura(cid):
        """Crea la siguiente cuota (pago adelantado)."""
        reg = clientes[cid]['registro']
        lista = cuotas[cid]
        n = len(lista) + 1
        while True:
            vence = sumar_meses(reg, n, reg.day)
            if not any(x['periodo'] == vence.isoformat()[:7] for x in lista):
                break
            n += 1
        precio = precio_en(cid, vence.isoformat()) or (lista[-1]['monto'] if lista else None)
        if not precio:
            return None
        nueva = {'periodo': vence.isoformat()[:7], 'vence': vence.isoformat(), 'monto': precio, 'pagado': 0, 'asign': []}
        lista.append(nueva)
        return nueva

    # ---- Pagos ----
    pagos = sorted(leer_copy(texto, 'pagos'), key=lambda p: (p['fecha_pago'] or '', int(p['id'])))
    numeros = set()
    sin_aplicar = 0
    for p in pagos:
        cid = int(p['cliente_id'])
        if cid not in clientes:
            avisos.append(f"Pago {p['id']}: el cliente {cid} no se migró; se omitió.")
            continue
        monto = centavos(p['monto'])
        if monto <= 0:
            continue
        numero = p.get('numero_comprobante') or f"MIG-{p['id']}"
        if numero in numeros:
            numero = f"{numero}-{p['id']}"
        numeros.add(numero)
        estado = 'anulado' if p.get('estado') in ('anulado', 'cancelado', 'rechazado') else 'valido'
        metodo = (p.get('metodo_pago') or 'efectivo').lower()
        metodo = metodo if metodo in METODOS else 'efectivo'
        obs = ' | '.join(x for x in [arreglar(p.get('concepto')), arreglar(p.get('observaciones'))] if x)
        sql.append(f"INSERT INTO pagos (id, numero, cliente_id, fecha, monto_centavos, metodo, observaciones, estado, idem_key) VALUES "
                   f"({int(p['id'])}, {q(numero)}, {cid}, {q(fecha(p['fecha_pago']))}, {monto}, {q(metodo)}, {q(obs[:500] or None)}, "
                   f"{q(estado)}, {q('migracion-' + p['id'])});")
        if estado != 'valido' or cid not in cuotas:
            continue
        resto = monto
        lista = cuotas[cid]
        objetivo = periodo_del_concepto(p.get('concepto'))
        orden = sorted(lista, key=lambda x: (x['periodo'] != objetivo, x['periodo']))
        for cu in orden:
            if resto <= 0:
                break
            falta = cu['monto'] - cu['pagado']
            if falta > 0:
                aplica = min(falta, resto)
                cu['pagado'] += aplica
                cu['asign'].append((int(p['id']), aplica))
                resto -= aplica
        while resto > 0:
            cu = cuota_futura(cid)
            if not cu:
                break
            aplica = min(cu['monto'], resto)
            cu['pagado'] += aplica
            cu['asign'].append((int(p['id']), aplica))
            resto -= aplica
        if resto > 0:
            sin_aplicar += 1

    for cid, lista in cuotas.items():
        for cu in lista:
            estado = 'pagada' if cu['pagado'] >= cu['monto'] else 'pendiente'
            sql.append(f"INSERT INTO cuotas (cliente_id, periodo, vence, monto_centavos, pagado_centavos, estado) VALUES "
                       f"({cid}, {q(cu['periodo'])}, {q(cu['vence'])}, {cu['monto']}, {cu['pagado']}, {q(estado)});")
            for pago_id, aplica in cu['asign']:
                sql.append(f"INSERT INTO pago_cuotas (pago_id, cuota_id, monto_centavos) VALUES ({pago_id}, "
                           f"(SELECT id FROM cuotas WHERE cliente_id = {cid} AND periodo = {q(cu['periodo'])}), {aplica});")

    # ---- Gastos ----
    for g in leer_copy(texto, 'gastos'):
        monto = centavos(g['monto'])
        if monto <= 0:
            continue
        cat = next((c for c in CATEGORIAS if normalizar(c) == normalizar(g.get('categoria'))), 'Otros')
        metodo = normalizar(g.get('metodo_pago') or 'efectivo')
        metodo = metodo if metodo in METODOS else 'efectivo'
        sql.append(f"INSERT INTO gastos (fecha, categoria, descripcion, monto_centavos, proveedor, metodo) VALUES "
                   f"({q(fecha(g['fecha_gasto']))}, {q(cat)}, {q(arreglar(g['descripcion']) or 'Gasto')}, {monto}, "
                   f"{q(arreglar(g.get('proveedor')) or None)}, {q(metodo)});")

    open(destino, 'w', encoding='utf-8').write('\n'.join(sql) + '\n')

    deuda_total = sum(cu['monto'] - cu['pagado'] for l in cuotas.values() for cu in l)
    con_deuda = sum(1 for l in cuotas.values() if any(cu['monto'] > cu['pagado'] for cu in l))
    print(f"Listo: {destino}")
    print(f"  clientes: {len(clientes)} | pagos: {len(numeros)} | cuotas: {sum(len(l) for l in cuotas.values())}")
    print(f"  clientes con deuda: {con_deuda} | deuda total: ${deuda_total / 100:,.2f} (al {hoy.isoformat()})")
    if sin_aplicar:
        print(f"  pagos con saldo sin aplicar: {sin_aplicar}")
    for a in avisos:
        print('  AVISO:', a)


if __name__ == '__main__':
    main()
