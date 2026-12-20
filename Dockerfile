# ---- deps ----
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ---- build ----
FROM node:24-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_DEFAULT_LOCALE=zh
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN \
    NEXT_PUBLIC_DEFAULT_LOCALE=$NEXT_PUBLIC_DEFAULT_LOCALE
RUN npm run build

# ---- runtime ----
FROM node:24-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3100
ENV HOSTNAME=0.0.0.0
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=deps /app/node_modules/sharp ./node_modules/sharp
COPY --from=builder /app/src/migrations ./src/migrations
RUN mkdir -p media
EXPOSE 3100
# 允许 64KB 请求头（Node 默认 16KB）。
# 后台反复「列表 → 详情 → 返回」时，浏览器会同时带上 payload-token、主题 cookie、
# Next 的 next-router-state-tree 等头；长期使用的浏览器上还可能有旧域名留下的
# cookie。一旦整块超过 Node 默认的 16KB，请求在进入应用之前就被节点以
# 431 Request Header Fields Too Large 拒绝，中间件与页面代码都看不到这次请求。
# 放到 Node 启动参数而不是应用代码里：这是传输层限制，没有应用层的位置能兜住。
CMD ["node", "--max-http-header-size=65536", "server.js"]

# ---- 一次性脚本（指纹同步等）----
# 独立镜像，不随 app 启动；在 VPS 上通过 compose 的 tools profile 按需运行：
#   docker compose --profile tools build fingerprints
#   docker compose --profile tools run --rm fingerprints
# 需要完整 devDependencies（tsx）与源码，并安装 libjxl-tools 提供 djxl 解码 JXL 图片。
FROM node:24-slim AS tool-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:24-slim AS fingerprint-runner
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends libjxl-tools \
    && rm -rf /var/lib/apt/lists/*
COPY --from=tool-deps /app/node_modules ./node_modules
COPY package.json package-lock.json tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
RUN mkdir -p media
CMD ["node", "--import", "tsx", "scripts/fingerprint-cards.ts"]
