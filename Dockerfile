# 1. Imagen oficial de Node.js 22 (LTS) sobre Debian 12 "bookworm".
#    Antes era node:20-bullseye-slim: Debian 11 y Node 20 ya no tienen soporte
#    y apt-get fallaba con 404 al descargar paquetes de seguridad.
FROM node:22-bookworm-slim

# 2. OpenSSL (para Prisma) y certificados raíz. Las librerías gráficas de
#    Chromium las instala Playwright en el paso 9 (--with-deps).
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# 3. Establecemos el directorio de trabajo
WORKDIR /app

# 4. Instalamos pnpm globalmente
RUN npm install -g pnpm@10

# 5. Copiamos los archivos de dependencias y Prisma
COPY package.json pnpm-lock.yaml* ./
COPY prisma ./prisma

# 6. Instalamos dependencias IGNORANDO los scripts automáticos (para que tsr no falle)
RUN pnpm install --frozen-lockfile --ignore-scripts

# 7. Ahora sí, copiamos el resto de tu código al contenedor (incluyendo src/routes)
COPY . .

# 8. Ejecutamos los generadores manualmente, ahora que todo el código ya existe
RUN npx prisma generate
RUN npx tsr generate

# 9. Descargamos el navegador invisible de Playwright (Chromium)
RUN npx playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/*

# 10. Construimos la aplicación.
# La validación de env.ts necesita valores durante el build. Se pasan SOLO a
# este comando (no con ENV), para que no queden dentro de la imagen: antes un
# JWT_SECRET conocido quedaba activo en producción si se olvidaba inyectar el
# real, y cualquiera podía falsificar sesiones de administrador.
RUN NODE_ENV=production \
    ADMIN_PASSWORD=build-only \
    JWT_SECRET=build-only-placeholder-not-used-at-runtime \
    GEMINI_API_KEY=build-only \
    S3_ENDPOINT=http://build-only.invalid \
    S3_ACCESS_KEY=build-only \
    S3_SECRET_KEY=build-only \
    DATABASE_URL=postgresql://build:build@localhost:5432/build \
    pnpm run build

ENV NODE_ENV=production

# 11. Exponemos el puerto que usará Render
EXPOSE 3000

# 12. El comando que encenderá tu servidor
CMD ["pnpm", "start"]
