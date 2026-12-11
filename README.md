# TelTec Net · Panel de administración

Panel para administrar los clientes, cobros, deudas, gastos, reportes y avisos de TelTec Net.
Corre completo en **Cloudflare, plan gratis**: sin servidores que se duerman ni que mantener.

| Pieza | Tecnología | Costo |
|---|---|---|
| Pantallas del panel | React + Vite (archivos estáticos, ~60 KB comprimidos) | $0 |
| API | Cloudflare Worker con Hono | $0 (100.000 peticiones/día) |
| Base de datos | Cloudflare D1 (SQLite), con 7 días de "viaje en el tiempo" para restaurar | $0 |
| Inicio de sesión | Cloudflare Access: código al correo, hasta 50 usuarios | $0 |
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

### 4. Publicar

En `wrangler.jsonc`, ponga su correo en `ADMIN_EMAIL` (será el primer administrador si la tabla de usuarios está vacía). Luego:

```bash
npm run deploy
```

Se publica en `https://teltecnet.<su-subdominio>.workers.dev`.

### 5. Activar el inicio de sesión (obligatorio)

1. En el panel de Cloudflare: **Workers & Pages → teltecnet → Settings → Domains & Routes**.
2. En `workers.dev`, pulse **Enable Cloudflare Access**.
3. En la ventana que aparece, copie el **AUD** y el **team domain** y péguelos en `wrangler.jsonc` (`ACCESS_AUD` y `ACCESS_TEAM_DOMAIN`). Vuelva a publicar con `npm run deploy`.
4. Pulse **Manage Cloudflare Access** y agregue los correos de las personas que usarán el panel.
5. En el panel, vaya a **Configuración → Usuarios** y agregue a cada persona con su rol.

Sin el paso 3, la API rechaza todas las peticiones: no hay forma de entrar sin sesión.

### 6. Telegram (opcional, para avisos automáticos)

1. Cree un bot con [@BotFather](https://t.me/BotFather) (`/newbot`) y guarde el token. **Si el token anterior estuvo en GitHub, revóquelo (`/revoke`) y use uno nuevo.**
2. Guarde los secretos (no van en `wrangler.jsonc`):
   ```bash
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_WEBHOOK_SECRET     # invente una clave larga, solo letras y números
   ```
3. Permita que Telegram llegue al webhook sin iniciar sesión: en **Zero Trust → Access → Applications**, cree una aplicación *Self-hosted* para `teltecnet.<su-subdominio>.workers.dev/telegram/webhook` con una política de acción **Bypass** para *Everyone*. (El webhook está protegido por el secreto del paso 2.)
4. Conecte el bot (reemplace los valores):
   ```bash
   curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://teltecnet.<su-subdominio>.workers.dev/telegram/webhook&secret_token=<SECRETO>"
   ```
5. Los clientes escriben `/start` al bot y luego su cédula; desde ese momento reciben avisos y comprobantes por Telegram.
6. En **Configuración → General**, active los avisos automáticos (se crean cada día a las 9:00 y se envían por tandas cada hora).

### 7. Comprobantes de gastos (opcional)

```bash
npx wrangler r2 bucket create teltec-archivos
```

Quite el comentario de `r2_buckets` en `wrangler.jsonc` y vuelva a publicar.

---

## Desarrollo local

```bash
cp .dev.vars.example .dev.vars        # ponga su correo en DEV_USER_EMAIL y ADMIN_EMAIL
npm run db:local                       # crea la base local
npm run build && npx wrangler dev      # http://localhost:8787
```

Para trabajar en las pantallas con recarga automática: `npx wrangler dev` en una terminal y `npm run dev` en otra (http://localhost:5173).
`DEV_USER_EMAIL` solo funciona en `localhost`; en Cloudflare se ignora.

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
