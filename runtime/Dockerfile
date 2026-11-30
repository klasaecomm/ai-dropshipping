FROM node:22-bookworm-slim

# Tools the agents use inside their session directory (shell, git, downloads, simple scripts, media).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git python3 ripgrep ffmpeg file unzip \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src

ENV NODE_ENV=production \
    PORT=8090 \
    RUNTIME_DATA_DIR=/data/runtime \
    HOME=/data/home
RUN mkdir -p /data/runtime /data/home && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8090)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "src/server.mjs"]
