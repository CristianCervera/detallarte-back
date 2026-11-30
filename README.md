# detallarte-back

Servidor en JavaScript con el **panel de administración** de la web de Detallarte HANDMADE (`/admin`).

Se puede publicar **gratis en Cloudflare Workers** (igual que la web) o en cualquier servidor con **Node.js**: el código de la API es el mismo (`src/app.js`) y los datos se guardan en SQLite en los dos casos.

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

## Probar en local

Requiere Node.js 22.13 o superior.

```bash
npm install
cp .env.example .env      # pon ADMIN_PASSWORD y FRONT_URL
npm start                 # http://localhost:3000/admin  (versión Node.js)
```

O con el mismo entorno que Cloudflare: crea un archivo `.dev.vars` con `ADMIN_PASSWORD=…` y ejecuta `npm run dev:cloudflare` (http://localhost:8787/admin).

La primera vez el contenido se carga desde `data/seed.json`, que es una copia del catálogo actual de la web. Para actualizar esa copia con lo que haya en la web: `npm run import-front -- ../detallarte/public/js`.

## Conectar la web con el panel

**Si la web y el panel están en el mismo dominio** (ver «Mismo dominio que la web»), ya está todo conectado: no hay que hacer nada.

Si el back está en otro dominio hay dos maneras (se explican también en **Publicar y copias**):

1. **En directo:** en `public/index.html` de la web, cambia las tres líneas de datos por las de este servidor. Lo que se guarda en el panel se ve en la web al momento (caché de 1 minuto):

   ```html
   <script src="https://TU-SERVIDOR/js/config.js"></script>
   <script src="https://TU-SERVIDOR/js/data.js"></script>
   <script src="https://TU-SERVIDOR/js/i18n.js"></script>
   ```

   Si la web usa una cabecera `Content-Security-Policy` (`public/_headers`), añade el dominio del servidor en `script-src`, `img-src` y `connect-src`.

2. **Publicando archivos:** descarga `config.js`, `data.js` e `i18n.js` desde el panel y sustitúyelos en `public/js/` de la web. Tienen exactamente el mismo formato.

### Encargos y mensajes

La web ya los envía (además del email) a:

```http
POST /api/encargos
{ "ref": "DH-20261128-AB12", "nombre": "…", "email": "…", "telefono": "…", "direccion": "…", "idioma": "es",
  "items": [{ "productId": "bloom-bolso", "name": "Bolso para carro", "qty": 1, "price": 58, "options": "Tela: vichy beige…" }],
  "subtotal": 58, "descuento": "10 % primera compra", "total": 52.2, "notas": "…", "texto": "el email completo del encargo" }

POST /api/mensajes
{ "tipo": "contacto" | "idea", "nombre": "…", "email": "…", "telefono": "…", "mensaje": "…", …otros campos }
```

Solo se aceptan peticiones desde el propio dominio o desde `FRONT_URL` (o `ALLOWED_ORIGINS`), con un máximo de 30 por hora y dirección IP.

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

- Todo (contenido, encargos, mensajes, usuarios, copias, historial e imágenes) se guarda en SQLite: en Cloudflare, en el Durable Object; en Node.js, en `DATA_DIR/detallarte.sqlite`.
- Antes de cada cambio del contenido se guarda una copia (las 50 últimas), que se puede descargar o restaurar desde el panel.
- Imágenes: JPG, PNG, WebP y GIF (se comprueba el contenido, no la extensión), hasta 10 MB y con nombre único. El panel reduce antes las fotos grandes a 2000 px.
- La base de datos no se sube a Git: usa de vez en cuando **Exportar** en el panel como copia externa.

## Seguridad

- Contraseñas con PBKDF2-SHA256; sesión en cookie firmada `HttpOnly`, `SameSite=Strict` (y `Secure` en producción), 12 horas.
- Máximo 10 intentos de acceso cada 15 minutos por IP.
- Protección CSRF (cabecera obligatoria) y cabeceras de seguridad (`Content-Security-Policy`, `X-Frame-Options`, `nosniff`) en el panel.

## Mismo dominio que la web: `tudominio.com/admin` (recomendado)

La web (Worker `detallarte`) reenvía al back, por una conexión interna entre Workers (*service binding* `BACK`, gratuita), estas direcciones: `/admin`, `/admin/*`, `/uploads/*`, `/api/encargos`, `/api/mensajes`, `/api/content` y los datos `/js/config.js`, `/js/data.js` y `/js/i18n.js`. Así:

- el panel está en `https://tudominio.com/admin`;
- la web muestra al momento lo que se guarda en el panel (si el panel no respondiera, usa sus propios archivos de `public/js`);
- los encargos y mensajes de la web llegan al panel, además del email de siempre.

En este caso no hace falta poner `FRONT_URL` ni `PUBLIC_URL`: se usa el propio dominio. Pasos en el apartado siguiente.

## Despliegue gratuito en Cloudflare

Cuesta 0 €: usa el plan gratuito de Workers y la misma base de datos (Durable Object con SQLite) que ya usa la web para el Club. No hay que crear bases de datos ni discos: Cloudflare la crea sola al publicar.

1. En el panel de Cloudflare: **Workers & Pages** › **Create** › **Import a repository** y elige `detallarte-back` (la rama que quieras publicar).
2. Configuración:
   - **Project name:** `detallarte-back` (si usas otro, cámbialo también en `wrangler.jsonc`)
   - **Build command:** *(vacío)*
   - **Deploy command:** `npx wrangler deploy`
3. Pulsa **Deploy**. El panel quedará en `https://detallarte-back.<tu-cuenta>.workers.dev/admin`.
4. En el Worker › **Settings** › **Variables and Secrets** añade:
   - `ADMIN_PASSWORD` como **Secret** (tipo *Secret*, no texto): tu contraseña, o mejor su versión cifrada (`npm run hash-password -- "tu contraseña"`).
   - (Opcional) `ADMIN_USER` si no quieres que el usuario sea `admin`.
   - (Solo si el back va en un dominio distinto al de la web) `FRONT_URL` con la dirección de la web.

   Estas variables no se borran al volver a publicar (`keep_vars` en `wrangler.jsonc`).
5. Publica después la web (`detallarte`), que se conecta a este Worker por su nombre (`detallarte-back`).
6. Tu dominio se añade **a la web**, no al back: Worker `detallarte` › **Settings** › **Domains & Routes** › **Add** › **Custom domain** › `tudominio.com` (y si quieres, otra vez con `www.tudominio.com`). El dominio debe estar gestionado por Cloudflare (sus *nameservers*).
7. Entra en `https://tudominio.com/admin` con `admin` y tu contraseña. Desde **Usuarios** puedes añadir más personas.
8. (Recomendado) En el Worker `detallarte-back` › **Settings** › **Domains & Routes**, desactiva `workers.dev` para que el panel solo se abra desde tu dominio.

Cada `push` a esa rama se publica solo.

**Límites del plan gratuito** (de sobra para la tienda): unas 100 000 peticiones al día y varios GB de base de datos. Las imágenes se guardan en la propia base de datos; el panel reduce las fotos grandes a 2000 px antes de subirlas para que ocupen poco.

## Despliegue en un servidor Node.js (alternativa)

Cualquier servidor con Node.js 22.13+ y disco persistente (VPS, Railway, Render, Fly.io…):

```bash
npm ci --omit=dev
NODE_ENV=production TRUST_PROXY=1 node src/server.js     # con pm2 o systemd para que se reinicie
# o con Docker:
docker build -t detallarte-back .
docker run -d --restart unless-stopped -p 3000:3000 --env-file .env -e TRUST_PROXY=1 -v detallarte-datos:/app/data detallarte-back
```

La base de datos es `DATA_DIR/detallarte.sqlite` (por defecto `data/`). Ponlo detrás de HTTPS (Caddy, Nginx…).

## Pruebas

```bash
npm test
```

## Estructura

```
wrangler.jsonc       Configuración de Cloudflare Workers
src/app.js          API pública y del panel (común a Cloudflare y Node.js)
src/worker.js       Arranque en Cloudflare Workers (Durable Object con SQLite)
src/server.js       Arranque en Node.js (node:sqlite)
src/store.js        Base de datos: contenido, copias, historial, encargos, mensajes, usuarios e imágenes
src/auth.js         Contraseñas, sesión y limitador de intentos
src/validate.js     Comprobaciones del contenido antes de guardar
src/front-build.js  Genera config.js / data.js / i18n.js
public/admin/       Panel de administración (HTML, CSS y JS sin dependencias)
public/_headers     Cabeceras de seguridad del panel
scripts/            import-front (copiar el catálogo de la web) y hash-password
data/seed.json      Contenido inicial (copia del catálogo de la web)
test/               Pruebas de la API (npm test; TEST_URL=… para probar un servidor arrancado)
```
