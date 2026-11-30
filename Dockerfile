FROM oven/bun:1.4.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build
FROM node:22-bookworm-slim
ARG GIT_SHA=local
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg chromium fonts-dejavu-core fonts-noto-color-emoji ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/backend ./backend
COPY --from=build /app/demo ./demo
COPY package.json ./
RUN mkdir -p /data/assets && chown -R node:node /data /app
USER node
ENV CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium PORT=8080 NODE_ENV=production DATA_DIR=/data ASSET_DIR=/data/assets APP_GIT_SHA=$GIT_SHA
EXPOSE 8080
CMD ["node","dist/server/server.js"]
