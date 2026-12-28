# --- install the packages (compiles better-sqlite3 if there is no ready-made build) ---
FROM node:22-bookworm AS packages
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# --- the image that runs ---
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=3100
COPY --from=packages /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src
COPY views ./views
COPY public ./public
COPY seed ./seed

# The database and the pictures live in /data: keep it on a volume.
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://localhost:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--import", "tsx", "src/index.ts"]
