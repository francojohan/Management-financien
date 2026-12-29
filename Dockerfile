# Stage 1: Build standalone frontend (zero Firebase / zero external font links)
FROM node:22.24-slim AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --legacy-peer-deps; else npm install --legacy-peer-deps --no-audit --no-fund; fi

COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src

ENV VITE_STANDALONE_ONLY=true
RUN npm run build

# Stage 2: Minimal production runtime with built-in Node 22 SQLite (zero native compilers)
FROM node:22.24-slim AS runtime

WORKDIR /app

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --legacy-peer-deps; else npm install --omit=dev --legacy-peer-deps --no-audit --no-fund; fi

COPY --from=builder /app/dist ./dist
COPY server.ts ./server.ts
COPY server ./server
COPY scripts ./scripts

RUN mkdir -p /app/data/accounts /app/data/backups && chown -R node:node /app/data

USER node

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/app/data
ENV AI_REQUIRE_AUTH=true
ENV BACKUP_RETENTION_COUNT=10

EXPOSE 3000

VOLUME ["/app/data"]

STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.json().then(d=>process.exit(r.ok&&d.status==='ok'?0:1))).catch(()=>process.exit(1))"

CMD ["node", "server.ts"]
