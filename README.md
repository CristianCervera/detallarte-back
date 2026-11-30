# detallarte-back

Servidor en **Node.js** con el **panel de administración** de la web de Detallarte HANDMADE (`/admin`).

Desde el panel se gestiona todo lo que muestra la web (catálogo, telas, colores, colecciones, configuración, textos en inglés e imágenes) y además los **encargos** y **mensajes** que llegan desde la web.

## Qué se puede hacer en `/admin`

| Sección | Para qué sirve |
| --- | --- |
| **Resumen** | Encargos nuevos y en curso, total encargado, mensajes sin leer, telas agotadas o en últimos metros y últimos cambios. |
| **Encargos** | Lista con buscador y filtro por estado (`nuevo`, `confirmado`, `en confección`, `listo`, `enviado`, `entregado`, `cancelado`). Ficha con los datos de la clienta (email y WhatsApp con un clic), piezas, total, marca de «pagado» y notas internas. Se pueden crear encargos a mano (Instagram, WhatsApp…). |
| **Mensajes** | Mensajes de contacto e «ideas propias»: leídos, archivados, responder por email. |
| **Productos** | Crear, editar, duplicar, eliminar y ordenar. Nombre, colección y línea, precio, nota de precio, pack, NEW, descripciones, ficha técnica, zonas de tela, bordado, volantes, cremallera, toalla, bies, asas, cintas, charms, fotos (principal, fotos reales y modelos), traducción al inglés y un editor JSON con todos los campos. |
| **Colecciones y líneas** | Nombre, frase, introducción, imagen, líneas («Próximamente» incluido) y sus textos en inglés. |
| **Telas** | Telas generales y de fajín: foto, nombre (ES/EN), estado (disponible / últimos metros / agotada), tono, tamaño del estampado y reversible. |
| **Colores, cintas y charms** | Hilos de bordado, toallas, bies, cremalleras, cursores, asas, cada tipo de cinta, charms (precio e icono) y letras del bordado. |
| **Configuración** | Todo `config.js`: emails, contacto, Instagram, fotos del sitio, precios de bordado y volantes, descuentos de pack, primera compra y club… |
| **Textos en inglés** | Todos los textos de la interfaz (`i18n.ui`) con buscador y filtro «sin traducir». |
| **Imágenes** | Subir fotos (arrastrando), organizarlas por carpetas, copiar su URL y borrar. |
| **Publicar y copias** | Cómo conectar la web, descarga de `config.js` / `data.js` / `i18n.js`, exportar e importar todo, copias de seguridad automáticas (se restaura con un clic) e historial de cambios. |
| **Usuarios** | Añadir personas al panel y cambiar la contraseña. |

Antes de guardar, el servidor comprueba que el contenido no rompa la web (identificadores repetidos, productos en colecciones que no existen, precios no numéricos…). Si dos personas editan a la vez, la segunda recibe un aviso en lugar de pisar los cambios de la primera.

## Puesta en marcha

Requiere Node.js 20 o superior.

```bash
npm install
cp .env.example .env      # y rellena ADMIN_PASSWORD, SESSION_SECRET y FRONT_URL
npm start                 # http://localhost:3000/admin
```

La primera vez el contenido se carga desde `data/seed.json`, que es una copia del catálogo actual de la web. Para volver a importarlo desde los archivos de la web:

```bash
npm run import-front -- ../detallarte/public/js          # sustituye el contenido actual
npm run import-front -- ../detallarte/public/js --seed   # solo actualiza data/seed.json
```

### Variables de entorno (`.env`)

| Variable | Para qué sirve |
| --- | --- |
| `PORT` | Puerto (3000 por defecto). |
| `ADMIN_USER` / `ADMIN_PASSWORD` | Usuario principal del panel. La contraseña puede guardarse cifrada: `npm run hash-password -- "mi contraseña"` y pegar el resultado. |
| `SESSION_SECRET` | Cadena larga y aleatoria para firmar la sesión (si falta, las sesiones se cierran al reiniciar). |
| `FRONT_URL` | Dirección de la web (p. ej. `https://detallarte.pages.dev`). Se usa para ver sus imágenes en el panel y es el único origen que puede enviar encargos y mensajes. |
| `ALLOWED_ORIGINS` | (Opcional) Varios orígenes permitidos, separados por comas. Por defecto, `FRONT_URL`. |
| `PUBLIC_URL` | (Opcional) Dirección pública de este servidor, para las URL de las imágenes subidas. |
| `DATA_DIR` / `UPLOADS_DIR` | Carpetas de datos e imágenes. **Deben ser persistentes** en el servidor. |
| `NODE_ENV=production` | Activa la cookie `Secure` (requiere HTTPS). |

## Conectar la web con el panel

Hay dos maneras (se explican también en **Publicar y copias**):

1. **En directo (recomendado):** en `public/index.html` de la web, cambia las tres líneas de datos por las de este servidor. Lo que se guarda en el panel se ve en la web al momento (caché de 1 minuto):

   ```html
   <script src="https://TU-SERVIDOR/js/config.js"></script>
   <script src="https://TU-SERVIDOR/js/data.js"></script>
   <script src="https://TU-SERVIDOR/js/i18n.js"></script>
   ```

   Si la web usa una cabecera `Content-Security-Policy` (`public/_headers`), añade el dominio del servidor en `script-src`, `img-src` y `connect-src`.

2. **Publicando archivos:** descarga `config.js`, `data.js` e `i18n.js` desde el panel y sustitúyelos en `public/js/` de la web. Tienen exactamente el mismo formato.

### Encargos y mensajes

Para que aparezcan en el panel, la web debe enviarlos (además del email) a:

```http
POST /api/encargos
{ "ref": "DH-20261128-AB12", "nombre": "…", "email": "…", "telefono": "…", "direccion": "…", "idioma": "es",
  "items": [{ "productId": "bloom-bolso", "name": "Bolso para carro", "qty": 1, "price": 58, "options": "Tela: vichy beige…" }],
  "subtotal": 58, "descuento": "10 % primera compra", "total": 52.2, "notas": "…", "texto": "el email completo del encargo" }

POST /api/mensajes
{ "tipo": "contacto" | "idea", "nombre": "…", "email": "…", "telefono": "…", "mensaje": "…", …otros campos }
```

Solo se aceptan peticiones desde `FRONT_URL` (o `ALLOWED_ORIGINS`), con un máximo de 30 por hora y dirección IP.

## API

**Pública**

| | |
| --- | --- |
| `GET /js/config.js`, `/js/data.js`, `/js/i18n.js` | Contenido en el formato de la web. |
| `GET /api/content` | Todo el contenido en JSON. |
| `POST /api/encargos`, `POST /api/mensajes` | Ver arriba. |
| `GET /uploads/<carpeta>/<imagen>` | Imágenes subidas. |
| `GET /health` | Comprobación del servidor. |

**Panel** (`/admin/api/*`, con sesión y la cabecera `X-Admin: 1` en las peticiones que cambian algo): `login`, `logout`, `me`, `stats`, `content` (GET / PUT), `export`, `import`, `download/:archivo`, `backups`, `history`, `orders`, `messages`, `uploads`, `users`.

## Datos y copias

- Todo se guarda en `data/store.json` (escritura atómica). Antes de cada cambio del contenido se guarda una copia en `data/backups/` (las 50 últimas).
- Las imágenes subidas van a `uploads/<carpeta>/` con un nombre único. Solo se aceptan JPG, PNG, WebP y GIF (se comprueba el contenido, no la extensión), hasta 10 MB.
- `data/store.json`, `data/backups/` y `uploads/` no se suben a Git: haz copia de esas carpetas o usa **Exportar** en el panel.

## Seguridad

- Contraseñas con scrypt; sesión en cookie firmada `HttpOnly`, `SameSite=Strict` (y `Secure` en producción), 12 horas.
- Máximo 10 intentos de acceso cada 15 minutos por IP.
- Protección CSRF (cabecera obligatoria) y cabeceras de seguridad (`Content-Security-Policy`, `X-Frame-Options`, `nosniff`) en el panel.

## Despliegue

Necesita un servidor Node con **disco persistente** (los datos y las fotos viven en archivos). Cloudflare Pages/Workers no sirve para este servidor.

### Railway (recomendado)

1. En [railway.com](https://railway.com) › **New Project** › **Deploy from GitHub repo** › `detallarte-back`. Usará el `Dockerfile`. En **Settings › Source** elige la rama que quieras publicar (p. ej. `main`).
2. En el servicio: clic derecho › **Attach volume** con *Mount path* `/data`.
3. En **Variables**:
   ```
   NODE_ENV=production
   DATA_DIR=/data/data
   UPLOADS_DIR=/data/uploads
   ADMIN_USER=admin
   ADMIN_PASSWORD=<resultado de: npm run hash-password -- "tu contraseña">
   SESSION_SECRET=<cadena larga aleatoria: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))">
   FRONT_URL=https://<dirección de la web>
   ```
   (Railway pone `PORT` solo.)
4. En **Settings › Networking** › **Generate Domain** (o **Custom Domain**, p. ej. `admin.tudominio.com`, creando en el DNS de Cloudflare el registro CNAME que indique Railway).
5. Entra en `https://<dominio>/admin`. Pon esa dirección en `PUBLIC_URL` si usas dominio propio.

### Otro servidor con Docker (VPS, Fly.io…)

```bash
docker build -t detallarte-back .
docker run -d --restart unless-stopped -p 3000:3000 --env-file .env \
  -e DATA_DIR=/data/data -e UPLOADS_DIR=/data/uploads -v detallarte-datos:/data detallarte-back
```

Ponlo detrás de HTTPS (Caddy, Nginx…) con `NODE_ENV=production`: la cookie de sesión solo funciona por HTTPS.

### Sin Docker

```bash
npm ci --omit=dev
NODE_ENV=production node src/server.js   # con un gestor como pm2 o systemd para que se reinicie
```

## Pruebas

```bash
npm test
```

## Estructura

```
src/server.js       Servidor Express: API pública y API del panel
src/store.js        Almacén JSON con copias de seguridad e historial
src/auth.js         Contraseñas, sesión y limitador de intentos
src/validate.js     Comprobaciones del contenido antes de guardar
src/front-files.js  Lee y genera config.js / data.js / i18n.js
admin/              Panel de administración (HTML, CSS y JS sin dependencias)
scripts/            import-front (importar la web) y hash-password
data/seed.json      Contenido inicial (copia del catálogo de la web)
test/               Pruebas de la API
```
