# Belegvia in a container: Node 22 for the app, Java 21 for the official validator.
# Build:  docker build -t belegvia .
# This file was written with care but not built in the workspace it came from. Build it once and run
# "docker run --rm belegvia npm run preflight" before you rely on it.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
# Java 21 comes from the Temurin image.
COPY --from=eclipse-temurin:21-jre /opt/java/openjdk /opt/java/openjdk
ENV JAVA_HOME=/opt/java/openjdk PATH="/opt/java/openjdk/bin:${PATH}"
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates unzip \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm install --no-save tsx
COPY --from=build /app/dist ./dist
COPY . .
# The validator and its rules are fetched at build time, so the running container needs no download.
RUN node scripts/install-official-validator.mjs
RUN useradd --create-home belegvia && mkdir -p /app/data && chown -R belegvia /app/data /app/.pipeline
USER belegvia
VOLUME /app/data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/src/server/main.js"]
