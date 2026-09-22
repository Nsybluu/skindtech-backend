FROM node:22-bookworm-slim AS builder

WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY migrations ./migrations
RUN npm run build \
    && npm prune --omit=dev

FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app
RUN groupadd --gid 10001 skindtech \
    && useradd --uid 10001 --gid skindtech --no-create-home --home-dir /app --shell /usr/sbin/nologin skindtech

COPY package.json package-lock.json ./
COPY --from=builder --chown=skindtech:skindtech /build/node_modules ./node_modules
COPY --from=builder --chown=skindtech:skindtech /build/dist ./dist
COPY --chown=skindtech:skindtech migrations ./migrations

USER 10001:10001

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]

CMD ["node", "dist/server.js"]
