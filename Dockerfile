FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN mkdir -p data uploads
EXPOSE 3000
# Los datos (DATA_DIR) y las imágenes (UPLOADS_DIR) deben ir en un disco persistente
# del proveedor (volumen de Railway, Fly.io, Docker -v…). Ver README › Despliegue.
CMD ["node", "src/server.js"]
