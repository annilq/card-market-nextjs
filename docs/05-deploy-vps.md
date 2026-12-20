# VPS 部署

单机 Docker 部署，服务器 `153.115.43.228`，Ubuntu 24.04，8 核 CPU、7.7G 内存、96G 磁盘。公网入口是 `https://www.koduckya.jp`，Caddy 终止 TLS 并反代到 `app:3100`。生产库是 Xserver 内网 PostgreSQL。发版用服务器上的 `deploy.sh`。

## 1. 架构

```
访客
  └─ 云安全组 22、80、443
       └─ ufw
            └─ Caddy :80、:443       TLS、301、限流、访问日志
                 └─ app :3100        Next.js + Payload
                      └─ PostgreSQL 172.16.3.42:5432（内网）
```

- Caddy 是唯一的 HTTP 入口。`app` 只绑 `127.0.0.1:3100`。
- Dozzle 和 Uptime Kuma 也只绑 loopback，通过 SSH 隧道访问。
- 数据库不在 VPS 上，本机没有 PostgreSQL 日志。库侧排查见 [09 运维手册](09-operations-runbook.md)。

## 2. 容器

| 服务 | 构建方式 | 端口 | 说明 |
| --- | --- | --- | --- |
| `app` | 本地构建，Next.js standalone | `127.0.0.1:3100` | `/api/health` 健康检查，内存上限 2G，日志 10 MiB × 3 |
| `caddy` | `caddy/Dockerfile`，xcaddy 构建 | `80`、`443` | TLS、反代、限流、访问日志，日志 20 MiB × 5 |
| `logs` | `amir20/dozzle` | `127.0.0.1:8080` | 容器日志界面 |
| `uptime` | `louislam/uptime-kuma` | `127.0.0.1:3001` | 存活监控与告警 |

命名卷有 `media`、`caddy_data`、`caddy_config`、`uptime-kuma`。上传文件实际存在 B2，`media` 卷保留备用。

## 3. Caddy

Caddy 是 web 服务器和反向代理，负责四件事。

- 为 `www.koduckya.jp` 自动申请和续期 Let's Encrypt 证书。后台口令和登录 Cookie 只走 HTTPS。
- 把根域 `koduckya.jp` 301 到 `www`，避免同一内容出现两个 canonical。
- 按客户端 IP 限流。`/admin*` 和 `/api/*` 600 次/分，排除 `/api/media/*` 和 `/api/health`；登录、找回密码 20 次/分。超过返回 429。
- 把 JSON 访问日志写到 `caddy_data` 卷的 `/data/access.log`，50 MiB 滚动，保留 10 份。

反代目标是 `app:3100`。Caddy 转发 `Host` 和 `X-Forwarded-*`，前台的 canonical 与 OG 跟随请求 host。上游超时为连接 5 秒、响应头 30 秒、两次读之间 45 秒。服务器级另有 `read_body 30s`、`read_header 15s`、`write_idle 30s`、`write 120s`、`idle 5m`，防止慢请求或卡住的响应一直占用连接。

**镜像。** 官方 `caddy:2` 不含 `rate_limit` 模块。`caddy/Dockerfile` 用 xcaddy 把 `mholt/caddy-ratelimit` 编进 Caddy，Caddy 固定 2.11.9，插件固定到 commit。`docker compose build` 会同时构建 `app` 和 `caddy`。

**构建网络。** compose 给 caddy 的 build 配了 `network: host`。VPS 上 Docker bridge 的 MTU 与外部路径不一致，容器里能连上但 TLS 握手包会被丢掉，Go 模块下载会超时（2026-12-08 实测）。这只影响构建，运行时 Caddy 仍通过 compose 网络连 `app`。

**修改。** 只改 `Caddyfile` 时执行 `docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`，连接不会断。改 `caddy/Dockerfile` 或升级版本时重建 caddy 镜像。验证用 `docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile` 和 `docker compose exec caddy caddy list-modules | grep rate_limit`。访问日志和限流的排查命令见 [09 运维手册](09-operations-runbook.md) 第 8.3、8.4 节。

## 4. 构建与环境变量

- `NEXT_PUBLIC_SITE_URL`、`NEXT_PUBLIC_SENTRY_DSN`、`NEXT_PUBLIC_DEFAULT_LOCALE` 是构建参数。`NEXT_PUBLIC_*` 构建后冻结，改值要重新构建。
- `SITE_URL` 是运行时变量，决定 Payload 的 `serverURL`。生产应设为 `https://www.koduckya.jp`。改完 `docker compose up -d app` 生效，不需要重建镜像。
- 服务器 env 文件是 `/srv/card-market/.env`，权限 `600`，只放本项目需要的键。compose 通过 `env_file` 注入。
- `.dockerignore` 排除 `.env*`、`docs`、`scripts`、`.next`、`node_modules`。镜像里没有 `.env`。
- `PAYLOAD_SECRET` 随机生成。compose 不为数据库口令和密钥提供默认值。

## 5. 发版与验证

服务器只需要 Docker、Compose 和 git。`npm ci` 与 `next build` 都在构建镜像时完成。

部署前先在本地 commit 并 push 到 `main`。在服务器 `/srv/card-market` 执行：

```bash
./deploy.sh
```

本地也可以用 `./deploy-vps.sh` 通过 SSH 触发同一脚本。

`deploy.sh` 依次执行 `git pull --ff-only`、`docker compose build`、`docker compose up -d`，然后每 5 秒请求一次 `/api/health`，最多 30 次。构建失败时旧容器不动。健康检查失败时脚本打印日志命令和回滚命令，并返回 1。不要在服务器上直接改代码，否则下次 `git pull` 会冲突。

回滚到上一个提交：

```bash
git checkout <commit>
docker compose build
docker compose up -d
```

发版后确认：

1. `docker compose ps` 里 `app` 是 `healthy`，`caddy` 是 `running`。
2. `curl -sS https://www.koduckya.jp/api/health` 返回 200，JSON 里 `"status":"ok"`。
3. 首页、`/admin`、`/api/cards`、`/ja`、`/en` 逐个 200。
4. canonical 是 `https://www.koduckya.jp`。
5. 从公网访问 `http://153.115.43.228:3100` 不可达。

`/api/health` 会真的查一次 `cards` 表。它返回 200，就说明 Next、Payload 和数据库整条链路通。

### 5.1 在 VPS 上运行指纹同步脚本

指纹脚本需要生产库和 B2 凭据，只能在这台能连内网的机器上跑。`fingerprints` 服务是 compose 的 `tools` profile，不会随 `deploy.sh` 构建或启动；它的镜像里有完整 devDependencies（tsx）和 `djxl`（`libjxl-tools`），`env_file` 读取 `/srv/card-market/.env`，并走 host 网络访问内网库与 B2。

```bash
cd /srv/card-market
git pull --ff-only
docker compose --profile tools build fingerprints   # 首次或代码变更后构建
docker compose --profile tools run --rm fingerprints
```

- 失败明细会实时打印（`! media #…`），末尾有失败原因汇总；成功的指纹下次自动复用。
- 可选环境变量通过 `-e` 传入，例如强制全量重算：
  ```bash
  docker compose --profile tools run --rm -e FINGERPRINT_FORCE=1 fingerprints
  ```
- 脚本不会改动 S3 原文件；JXL 图片只在容器临时目录里用 `djxl` 解码后计算指纹。

## 6. 数据库

- Xserver PostgreSQL 16.14，地址 `172.16.3.42:5432`，与 VPS 同内网。
- 不开 SSL。连接串不要带 `sslmode=require`。
- 账号有 CREATE 权限，`pg_trgm` 已启用。
- 生产启动时 `prodMigrations` 自动跑迁移，不需要手动 `payload migrate`。
- Neon 的表和业务数据已导入，导入后校验通过。Neon 现在只用于本地和测试，生产不依赖它。
- 容器里跑不了种子脚本。空库首次启动时，用 `/admin` 的首次用户流程建管理员。维度集合和 SiteSettings 需要手工补。
- 连接池上限 10，取连接 5 秒超时，语句 120 秒，锁 15 秒，事务空闲 60 秒。参数可用 `DB_*` 覆盖，见 `.env.example`。

## 7. 安全

- 云安全组应只放行 22、80、443。22 限制到自己的出口 IP。不要放行 5432、3100、8080、3001。
- ufw 应放行同样的三个端口，22 用 `limit` 限速。`app` 只绑 loopback，3100 不需要对外。
- SSH 关掉密码登录，`PermitRootLogin prohibit-password`，保留 root 密钥登录作为应急入口。部署统一走 `ssh root`，因为 `annilq` 没有免密 sudo，也不在 docker 组。
- 导入数据里的默认管理员账号 `admin@example.com` 使用默认口令，必须改掉。
- B2 桶 CORS 要允许 `https://www.koduckya.jp`，`allowedOperations` 写 `s3_put`、`s3_get`、`s3_head`。Payload 硬编码的 `If-None-Match: *` 由 `src/lib/s3/b2-client-uploads.ts` 重签去掉，因为 B2 不支持条件写。细节见 [06 清单第 2 节](06-console-checklist.md)。
- 凭据轮换见第 9 节。

## 8. 监控与日常

| 数据 | 位置 | 用途 |
| --- | --- | --- |
| 异常 | Sentry | 服务端异常和前端崩溃。请求挂起不会产生事件，卡死时不要指望它 |
| 访问日志 | Caddy `/data/access.log` | 来源 IP、状态码、耗时、429 |
| 指标快照 | `/var/log/card-market/health.log` | 每 5 分钟记录负载、内存、磁盘、重启次数、TCP 与数据库连接数、健康检查、公网首页、429 数 |
| 自动重启 | `/var/log/card-market/autoheal.log` | 每分钟检查，`unhealthy` 时重启 app，10 分钟冷却 |
| 容器日志 | Dozzle `127.0.0.1:8080` | 搜索 app 与 caddy 的 stdout |
| 存活与证书 | Uptime Kuma `127.0.0.1:3001` | `/api/health`、首页、证书到期 |

安装 cron：

```bash
install -m 0644 /srv/card-market/deploy/card-market-ops.cron /etc/cron.d/card-market-ops
chown root:root /etc/cron.d/card-market-ops
```

日常排查先看三样。

```bash
docker compose ps
docker compose logs --tail=100 app
curl -sS http://127.0.0.1:3100/api/health
```

三样都正常但外面打不开，就查 ufw、安全组或 DNS。完整的分诊命令、日志读取和回滚步骤见 [09 运维手册](09-operations-runbook.md)。

## 9. 待办

1. 改掉默认管理员口令。
2. 轮换数据库、Neon、B2、Sentry 凭据。数据库口令改完更新 VPS `.env` 并重启 `app`。Neon 也用于本地开发，轮换后同步本地 `.env`。
3. 确认 VPS 已部署最新运维提交，并安装第 8 节的 cron。
4. 配 Uptime Kuma 的两个监控项和告警渠道。`/api/health` 用关键字 `"status":"ok"`，首页期望 200。
5. 部署后在 `/admin` 重传一张大图，确认 B2 上传链路。
6. 触发一条测试异常，确认 Sentry 收到。
7. 加每日 `pg_dump` 备份，保留 7 天，每季度做一次恢复演练。
8. 公网首页耗时高于服务器内部，差距来自跨境网络，值得持续观察。
