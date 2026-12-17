# Unified Production Dockerfile (Fastify Backend + Admin/Owner Web Portal)
FROM node:20-alpine AS web-builder
WORKDIR /build/admin-web
COPY admin-web/package*.json ./
RUN npm ci
COPY admin-web/ ./
ENV VITE_API_URL=
RUN npm run build

FROM node:20-alpine AS backend-builder
WORKDIR /build/backend
COPY backend/package*.json ./
RUN npm ci
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV STORAGE_DRIVER=postgres
ENV AUTO_MIGRATE=true
ENV SERVE_WEB=true
ENV WEB_DIST_DIR=/app/public

COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY --from=backend-builder /build/backend/dist ./dist
COPY backend/migrations ./migrations
COPY --from=web-builder /build/admin-web/dist ./public

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health/ready || exit 1

CMD ["node", "dist/server.js"]
