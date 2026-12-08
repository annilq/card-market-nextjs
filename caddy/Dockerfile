# 官方 caddy:2 镜像不含 rate_limit 模块。这里用 xcaddy 把
# mholt/caddy-ratelimit 编进 Caddy，供 Caddyfile 的 rate_limit 使用。
#
# 版本说明：
# - Caddy 固定 2.11.9，和 caddy:2.11.9 / 2.11.9-builder 镜像一致。
# - 插件固定到 commit，而不是 latest，避免某次重建悄悄换实现。
#   升级时同时改 Caddyfile 与 docs/09-operations-runbook.md 的说明。
#
# 首次构建要下载 Go 模块。VPS 的 Docker bridge 网络与外部路径 MTU 不一致
# （2026-12-08 实测：容器里 TCP 能连上，但 TLS 握手包被丢，goproxy / proxy.golang.org
# / github.com 全部超时），所以 docker-compose.yml 给这个 build 配了
# `network: host`，用宿主机网络构建。Dockerfile 里仍默认走 goproxy.cn，并用 `|`
# 在失败时回退到官方 proxy 和 direct；校验数据库也用国内镜像。
# 本地构建时如不需要镜像，可 `--build-arg GOPROXY=https://proxy.golang.org,direct` 覆盖。
FROM caddy:2.11.9-builder AS builder

ARG CADDY_VERSION=v2.11.9
ARG RATELIMIT_COMMIT=5625512f24f6f59d6f64fb3aafe5eecff0b286db
ARG GOPROXY=https://goproxy.cn|https://proxy.golang.org|direct
ENV GOPROXY=${GOPROXY} \
    GOSUMDB=sum.golang.google.cn

# 输出到已存在的 /usr/bin（xcaddy 不会自动创建 --output 的父目录）。
RUN xcaddy build "${CADDY_VERSION}" \
    --with "github.com/mholt/caddy-ratelimit@${RATELIMIT_COMMIT}" \
    --output /usr/bin/caddy

FROM caddy:2.11.9

COPY --from=builder /usr/bin/caddy /usr/bin/caddy
