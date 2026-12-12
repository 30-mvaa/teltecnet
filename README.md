# TelTec Net · Panel de administración

Panel para administrar los clientes, cobros, deudas, gastos, reportes y avisos de TelTec Net.
Corre completo en **Cloudflare, plan gratis**: sin servidores que se duerman ni que mantener.

| Pieza | Tecnología | Costo |
|---|---|---|
| Pantallas del panel | React + Vite (archivos estáticos, ~60 KB comprimidos) | $0 |
| API | Cloudflare Worker con Hono | $0 (100.000 peticiones/día) |
| Base de datos | Cloudflare D1 (SQLite), con 7 días de "viaje en el tiempo" para restaurar | $0 |
| Inicio de sesión | Correo + código de 6 dígitos que llega por Telegram | $0 |
| Avisos | Telegram automático + enlaces de WhatsApp | $0 |
| Comprobantes de gastos (opcional) | Cloudflare R2 | $0 hasta 10 GB |

## Módulos

- **Clientes**: alta, edición, búsqueda (sin tildes ni mayúsculas), filtros por estado, deuda, sector y plan; importación desde Excel/CSV; exportación a Excel; cambio de plan con historial. Un cliente con pagos no se puede borrar (se marca *inactivo*).
- **Cobrar**: se eligen los meses a pagar (vencidos marcados por defecto; también se puede pagar por adelantado o hacer un abono parcial). Cada cobro genera un comprobante numerado (`TT-000001`) para imprimir o guardar en PDF.
- **Pagos**: listado por fechas y método, exportación y **anulación con motivo** (solo administrador; el comprobante queda marcado como ANULADO).
- **Deudas**: clientes con meses vencidos, filtros por sector y atraso, exportación.
- **Avisos**: recordatorios antes de la fecha de pago, aviso de vencido y de corte. Por Telegram se envían solos; por WhatsApp, con un clic.
- **Gastos** (solo administrador): registro con categoría y comprobante (foto o PDF).
- **Reportes**: recaudado, facturado, eficiencia de cobro, gastos y utilidad mes a mes; deuda por sector.
- **Entrada animada**: una antena capta la señal y el logo se construye poco a poco (~5 s). Al terminar aparece el botón **Iniciar**, que lleva al ingreso. Se muestra al abrir la app y al cerrar sesión. Abrir o recargar la app cierra la sesión anterior: siempre se pide el código.
- **Ingreso**: se escribe el correo, llega un código por Telegram y con ese código se entra. El código vence en 5 minutos y permite 5 intentos; la sesión dura 12 horas (3 horas sin uso la cierran). Cada ingreso se avisa por Telegram.
- **App móvil**: el botón **Descargar app móvil** (en el menú) instala el panel en Android o iPhone con su propio ícono, a pantalla completa y con barra inferior (Inicio, Cobrar, Clientes, Deudas). Desde la computadora muestra un código QR para abrirlo en el teléfono. Mantener presionado el ícono ofrece accesos directos a *Cobrar* y *Nuevo cliente*. Los comprobantes se pueden **Compartir** (WhatsApp, etc.). La app necesita internet para cobrar y registrar: así no quedan pagos sin guardar ni duplicados.
- **Configuración**: datos de la empresa, reglas de avisos, planes, sectores, usuarios y auditoría (quién hizo qué).

### Roles

El sistema necesita **al menos 3 usuarios, uno por rol**, cada uno con su propio Telegram. Configuración → Usuarios avisa qué rol falta y muestra la tabla de accesos; `npm run publicar` ofrece crearlos.

| Acceso | Administrador | Economía | Atención al cliente |
|---|:-:|:-:|:-:|
| Ver clientes, deudas y enviar avisos | ✓ | ✓ | ✓ |
| Cobrar | ✓ | ✓ | ✓ |
| Crear, editar e importar clientes | ✓ | | ✓ |
| Ver los pagos de todos | ✓ | ✓ | solo los suyos ("Mis cobros") |
| Anular pagos | ✓ | ✓ | |
| Reportes y resumen financiero | ✓ | ✓ | |
| Gastos | ✓ | ✓ | |
| Borrar clientes | ✓ | | |
| Planes, sectores, usuarios, configuración y auditoría | ✓ | | |

Los permisos se comprueban en el servidor en cada petición, no solo en el menú. Todos pueden abrir el comprobante de un pago para reimprimirlo.

## Reglas de cobro

- La fecha de pago de cada mes es **el mismo día del mes en que se registró el cliente** (si el mes es más corto, el último día).
- Cada mes genera una **cuota** con el precio del plan vigente en esa fecha. Solo se generan para clientes **activos**.
- **Deuda** = cuotas vencidas sin pagar. Es el mismo resultado que daba el sistema anterior (meses transcurridos × precio − pagado).
- Un mes no se puede pagar dos veces: la base de datos lo impide, aunque dos personas cobren a la vez o se pulse dos veces el botón.
- Todo el dinero se guarda en centavos (sin errores de redondeo) y las fechas en hora de Ecuador.

---

## Publicar en Cloudflare (producción)

Necesita: una cuenta gratis en [Cloudflare](https://dash.cloudflare.com/sign-up), [Node.js 20 o superior](https://nodejs.org) y un bot de Telegram (créelo con [@BotFather](https://t.me/BotFather) → `/newbot`). **No reutilice el token del bot anterior que estuvo en GitHub: revóquelo con `/revoke`.**

### 1. (Opcional) Traer los datos del sistema anterior

```bash
mkdir -p datos
pg_dump "postgresql://USUARIO:CLAVE@HOST/neondb?sslmode=require" --data-only --no-owner \
  -t clientes -t planes -t sectores -t clientes_planes -t pagos -t gastos -t usuarios > datos/anterior.sql
python3 scripts/migrar_desde_postgres.py datos/anterior.sql datos/migracion.sql
```

El script muestra cuántos clientes, pagos y cuotas pasó y la deuda total, para compararla con el sistema anterior.
Hágalo justo antes de publicar, para no perder pagos registrados en el sistema viejo.
**La carpeta `datos/` tiene datos personales: no se sube a git (está en `.gitignore`). Bórrela cuando termine.**

### 2. Publicar

```bash
npm install
npm run publicar
```

El asistente hace todo y se puede repetir cuando quiera (lo que ya está hecho se salta):

1. Inicia sesión en Cloudflare (abre el navegador la primera vez).
2. Crea la base D1 `teltec` y pone su id en `wrangler.jsonc`.
3. Crea o actualiza las tablas.
4. Si la base está vacía, ofrece cargar `datos/migracion.sql`.
5. Comprueba el bot de Telegram (toma el token de `.dev.vars` o se lo pide sin mostrarlo).
6. Compila y publica en `https://teltecnet.<su-subdominio>.workers.dev`.
7. Guarda los secretos en Cloudflare: `AUTH_SECRET` (se genera solo), `TELEGRAM_BOT_TOKEN` y `TELEGRAM_WEBHOOK_SECRET`. Nunca quedan en el proyecto.
8. Conecta el bot con el panel (webhook).
9. Vincula el Telegram del administrador (copia el de sus pruebas locales o le da un enlace `t.me/...`).
10. Comprueba que el panel, la API, la base y el bot respondan.

Para publicar cambios después: `npm run publicar` otra vez (o solo `npm run deploy` si no cambió nada más).

### 3. Después de publicar

- **Otros usuarios**: Configuración → Usuarios → **Nuevo usuario**: correo, nombre, rol y su **chat id de Telegram** (la persona primero abre el bot y pulsa *Iniciar*; su chat id lo obtiene escribiendo a @userinfobot). Al guardar, el bot le envía un mensaje de bienvenida para comprobar que el número es correcto. Si no tiene el chat id a mano, deje el campo vacío y use **Enlace Telegram** (vale 24 horas, un solo uso).
- **Clientes**: escriben `/start` al bot y luego su cédula para recibir avisos de pago y comprobantes.
- **Avisos automáticos**: Configuración → General (se crean cada día a las 9:00 y se envían por tandas cada hora, de 8:00 a 20:00).
- **App en el teléfono**: abra la dirección publicada y toque **Descargar app móvil**.
- **Dominio propio** (opcional, ej. `panel.teltecnet.com`): Cloudflare → Workers & Pages → teltecnet → Settings → Domains & Routes.
- **Comprobantes de gastos** (opcional): `npx wrangler r2 bucket create teltec-archivos`, quite el comentario de `r2_buckets` en `wrangler.jsonc` y publique de nuevo.

### Seguridad en producción

- Sin `AUTH_SECRET` (32+ caracteres) el ingreso queda bloqueado (error 503): nunca funciona con una clave por defecto.
- El chat id de Telegram de cada usuario se guarda **cifrado** (AES-256-GCM, clave derivada de `AUTH_SECRET`), más un hash (HMAC) solo para impedir que un Telegram quede en dos usuarios. Si alguien copia la base, no obtiene los números; el panel tampoco los muestra a nadie. (No se usa solo un hash porque el servidor necesita el número para enviar los códigos.) Si cambia `AUTH_SECRET`, hay que volver a vincular los Telegram.
- El token del bot es uno solo para todo el sistema y vive como secreto cifrado en Cloudflare, nunca en la base ni en el código.
- `DEV_MOSTRAR_CODIGO` y `DEV_USER_EMAIL` solo funcionan en `localhost`; `.dev.vars` no se sube a Cloudflare.
- El panel envía cabeceras de seguridad (CSP, HSTS, no se puede incrustar en otra página, no se indexa en buscadores).
- Solo hay una dirección pública: las direcciones de vista previa por versión están desactivadas.
- Registros de errores: Cloudflare → Workers & Pages → teltecnet → Logs.

## Desarrollo local

```bash
npm install
npm run db:local                                  # crea la base local
# (opcional) cargar datos del sistema anterior:
#   python3 scripts/migrar_desde_postgres.py datos/anterior.sql datos/migracion.sql
#   npx wrangler d1 execute teltec --local --file datos/migracion.sql
printf "DEV_MOSTRAR_CODIGO=1\n" > .dev.vars        # ver el código en pantalla (sin Telegram)
npm run build && npx wrangler dev                 # http://localhost:8787
```

- Con `DEV_MOSTRAR_CODIGO=1` el código aparece en la pantalla de ingreso en lugar de enviarse por Telegram. Sirve para cualquier usuario activo de la base local.
- Con `DEV_USER_EMAIL=correo` se entra directo sin código.
- Ambas opciones **solo funcionan en localhost**; publicadas en Cloudflare se ignoran.
- Para trabajar en las pantallas con recarga automática: `npx wrangler dev` en una terminal y `npm run dev` en otra (http://localhost:5173).

## Respaldos

- D1 guarda 7 días de historial: **Workers & Pages → D1 → teltec → Time Travel** para restaurar a cualquier minuto.
- Copia completa cuando quiera: `npm run respaldo` → `respaldos/teltec-AAAAMMDD-HHMM.sql` (no se sube a git; guárdela en un lugar seguro).

## Límites del plan gratis

100.000 peticiones al día, 10 ms de CPU por petición (el tiempo de espera de la base no cuenta), 5 millones de filas leídas y 100.000 escritas al día en D1, 500 MB por base, 5 tareas programadas por cuenta y 50 llamadas externas por ejecución (por eso Telegram se envía por tandas de 30). Para una empresa del tamaño de TelTec sobra. Si algún día se queda corto, el plan Workers Paid cuesta $5 al mes y quita casi todos los límites sin cambiar código.

## Estructura

```
worker/            API (Cloudflare Worker)
  index.ts         rutas, webhook de Telegram, tarea programada
  lib/             fechas (Ecuador), cuotas, avisos, autenticación, utilidades
  routes/          clientes, pagos, reportes y deudas, gastos, avisos, catálogos
src/               panel (React)
  paginas/         una pantalla por sección
migrations/        esquema de la base D1
scripts/           migración desde el sistema anterior
```
