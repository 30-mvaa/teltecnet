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

| Permiso | Administrador | Economía | Atención al cliente |
|---|:-:|:-:|:-:|
| Ver/crear/editar clientes, cobrar, deudas, avisos, reportes | ✓ | ✓ | ✓ |
| Borrar clientes, anular pagos | ✓ | | |
| Gastos, planes, sectores, usuarios, configuración | ✓ | | |

Los permisos se comprueban en el servidor, no solo en el menú.

## Reglas de cobro

- La fecha de pago de cada mes es **el mismo día del mes en que se registró el cliente** (si el mes es más corto, el último día).
- Cada mes genera una **cuota** con el precio del plan vigente en esa fecha. Solo se generan para clientes **activos**.
- **Deuda** = cuotas vencidas sin pagar. Es el mismo resultado que daba el sistema anterior (meses transcurridos × precio − pagado).
- Un mes no se puede pagar dos veces: la base de datos lo impide, aunque dos personas cobren a la vez o se pulse dos veces el botón.
- Todo el dinero se guarda en centavos (sin errores de redondeo) y las fechas en hora de Ecuador.

---

## Instalación paso a paso

Necesita: una cuenta gratis en [Cloudflare](https://dash.cloudflare.com/sign-up), [Node.js 20 o superior](https://nodejs.org) y Python 3 (solo para migrar los datos).

### 1. Preparar el proyecto

```bash
npm install
npx wrangler login          # abre el navegador para autorizar su cuenta de Cloudflare
```

### 2. Crear la base de datos

```bash
npx wrangler d1 create teltec
```

Copie el `database_id` que aparece y péguelo en `wrangler.jsonc` (reemplace `REEMPLAZAR-CON-EL-ID-DE-TU-BASE-D1`). Luego cree las tablas:

```bash
npm run db:crear
```

### 3. Pasar los datos del sistema anterior (Neon)

```bash
mkdir -p datos
pg_dump "postgresql://USUARIO:CLAVE@HOST/neondb?sslmode=require" --data-only --no-owner \
  -t clientes -t planes -t sectores -t clientes_planes -t pagos -t gastos -t usuarios > datos/anterior.sql
python3 scripts/migrar_desde_postgres.py datos/anterior.sql migracion-datos.sql
npx wrangler d1 execute teltec --remote --file migracion-datos.sql
```

El script muestra cuántos clientes, pagos y cuotas pasó y la deuda total, para compararla con el sistema anterior.
**La carpeta `datos/` y `migracion-datos.sql` tienen datos personales: no se suben a git (están en `.gitignore`). Bórrelos cuando termine.**

### 4. Crear el bot de Telegram (lo usa el ingreso y los avisos)

1. En Telegram, hable con [@BotFather](https://t.me/BotFather), envíe `/newbot` y guarde el **token** y el **nombre de usuario** del bot. **Si el token anterior estuvo en GitHub, no lo reutilice: revóquelo con `/revoke`.**
2. Ponga el nombre de usuario del bot (sin @) en `wrangler.jsonc` → `TELEGRAM_BOT_USERNAME`.
3. Guarde los secretos (no van en `wrangler.jsonc`):
   ```bash
   npx wrangler secret put AUTH_SECRET               # una clave larga inventada (40+ caracteres)
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_WEBHOOK_SECRET   # otra clave inventada, solo letras y números
   ```

### 5. Publicar

```bash
npm run deploy
```

Se publica en `https://teltecnet.<su-subdominio>.workers.dev`. Conecte el bot a esa dirección (reemplace los valores):

```bash
curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://teltecnet.<su-subdominio>.workers.dev/telegram/webhook&secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

### 6. Vincular el Telegram del primer administrador

```bash
node scripts/vincular-telegram.mjs su-correo@gmail.com --bot NombreDelBot --remote
```

(Si su usuario no existe en la base, agregue `--crear "Su Nombre"` y se crea como administrador.)
El comando muestra un enlace `https://t.me/...`: ábralo en su teléfono y pulse **Iniciar**. Listo: entre al panel con su correo y el código que le llegará.

Para los demás usuarios: **Configuración → Usuarios → Nuevo usuario**, luego **Enlace Telegram** y envíele ese enlace (vale 24 horas y un solo uso).
Los clientes, en cambio, escriben `/start` al bot y luego su cédula para recibir avisos de pago y comprobantes.
En **Configuración → General** puede activar los avisos automáticos (se crean cada día a las 9:00 y se envían por tandas cada hora).

### 7. Comprobantes de gastos (opcional)

```bash
npx wrangler r2 bucket create teltec-archivos
```

Quite el comentario de `r2_buckets` en `wrangler.jsonc` y vuelva a publicar.

---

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
- Copia completa cuando quiera: `npx wrangler d1 export teltec --remote --output respaldo.sql` (guárdela fuera del repositorio).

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
