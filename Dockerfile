# ============================================================================
# TerraNova Intelligence™ — Multi-Stage Production Dockerfile
# Works on Google Cloud Run, Docker Compose, Coolify, Render, Railway,
# Fly.io, DigitalOcean App Platform, AWS App Runner, Azure Container Apps, VPS
# ============================================================================
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json ./
RUN npm install

COPY . .
RUN npm run build && node desktop-windows/bundle-server.mjs

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV GRMAS_HOST=0.0.0.0
ENV GRMAS_DATA_DIR=/app/data
ENV GRMAS_DIST_DIR=/app/dist

RUN mkdir -p /app/data && chown -R node:node /app

COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/dist-desktop/server.cjs ./dist-desktop/server.cjs
COPY --from=builder --chown=node:node /app/desktop-windows ./desktop-windows
COPY --from=builder --chown=node:node /app/desktop-macos ./desktop-macos
COPY --from=builder --chown=node:node /app/mobile-capacitor ./mobile-capacitor
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/src ./src
COPY --from=builder --chown=node:node /app/server.ts ./server.ts
COPY --from=builder --chown=node:node /app/serverOfficialLayers.ts ./serverOfficialLayers.ts
COPY --from=builder --chown=node:node /app/tsconfig.json ./tsconfig.json
COPY --from=builder --chown=node:node /app/vite.config.ts ./vite.config.ts
COPY --from=builder --chown=node:node /app/index.html ./index.html
COPY --from=builder --chown=node:node /app/metadata.json ./metadata.json
COPY --from=builder --chown=node:node /app/.env.example ./.env.example

USER node
EXPOSE 3000
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/auth/status || exit 1

CMD ["node", "dist-desktop/server.cjs"]
