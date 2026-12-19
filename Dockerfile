# 1. Usamos una imagen oficial de Node.js ligera pero completa
FROM node:20-bullseye-slim

# 2. Instalamos OpenSSL (para Prisma) y las librerías gráficas para Playwright
RUN apt-get update && apt-get install -y \
    openssl \
    libnss3 \
    libnspr4 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libxkbcommon0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxrandr2 \
    libgbm1 \
    libasound2 \
    && rm -rf /var/lib/apt/lists/*

# 3. Establecemos el directorio de trabajo
WORKDIR /app

# 4. Instalamos pnpm globalmente
RUN npm install -g pnpm

# 5. Copiamos los archivos de dependencias y Prisma
COPY package.json pnpm-lock.yaml* ./
COPY prisma ./prisma

# 6. Instalamos dependencias IGNORANDO los scripts automáticos (para que tsr no falle)
RUN pnpm install --ignore-scripts

# 7. Ahora sí, copiamos el resto de tu código al contenedor (incluyendo src/routes)
COPY . .

# 8. Ejecutamos los generadores manualmente, ahora que todo el código ya existe
RUN npx prisma generate
RUN npx tsr generate

# 9. Descargamos el navegador invisible de Playwright (Chromium)
RUN npx playwright install chromium
RUN npx playwright install-deps chromium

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
