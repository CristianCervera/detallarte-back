FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN mkdir -p data
EXPOSE 3000
# La base de datos (DATA_DIR/detallarte.sqlite) debe ir en un disco persistente.
CMD ["node", "src/server.js"]
