# 运维排查手册

面向单机 Docker 部署。遇到「网站打不开」「后台报错」「接口超时」时，按本文顺序排查。

## 1. 生产环境速查

| 项 | 值 |
| --- | --- |
| 服务器 | `153.115.43.228`，Ubuntu 24.04 |
| 项目目录 | `/srv/card-market` |
| 公网入口 | `https://www.koduckya.jp`，Caddy 反代到 `app:3100` |
| 应用容器 | `app`，Next.js standalone，只监听 `127.0.0.1:3100` |
| 生产数据库 | Xserver 托管 PostgreSQL 16.14，`172.16.3.42`，内网，不开 SSL |
| 本地 / 测试库 | Neon，与生产无关。排查生产时不要看它 |
| 日志面板 | Dozzle，`127.0.0.1:8080` |
| 存活监控 | Uptime Kuma，`127.0.0.1:3001` |
| 健康检查 | `GET /api/health`，200 表示 Next + Payload + 数据库整条链路通 |
| 访问日志 | Caddy `/data/access.log`（JSON，50 MiB × 10 份）。`docker compose exec caddy tail -n 200 /data/access.log` |
| 限流 | `/admin*`、`/api/*`（排除 `/api/media/*`、`/api/health`）600 次/分/IP；登录与找回密码 20 次/分/IP；超出返回 429 |
| 指标快照 | `/var/log/card-market/health.log`，cron 每 5 分钟一行 |
| 自动重启 | `/var/log/card-market/autoheal.log`，cron 每分钟检查，`unhealthy` 时重启 app（10 分钟冷却） |
| 连接池 | 上限 10；取连接 5s 超时；语句 120s；锁 15s；事务空闲 60s。env 可覆盖（`DB_*`，见 `.env.example`） |

生产数据库不在 VPS 上，本机没有 Postgres 日志可看。库侧的证据只能来自 `pg_stat_activity` 和 Xserver 控制面板。

**凭据只在 VPS 的 `/srv/card-market/.env` 里。不要把它打印到终端、贴进聊天或提交到仓库。**

## 2. 第一原则，先取证再重启

重启会清掉连接池和进程现场，让根因一起消失。你上次用 `docker compose restart` 恢复了，但也因此不知道原因。

下次卡住时，先跑完第 3 节的取证命令，再动容器。

## 3. 30 秒分诊

在 VPS 上执行。

```bash
cd /srv/card-market

# 容器状态、健康、是否被 OOM、是否自己重启过
docker compose ps
docker compose ps -q app | xargs docker inspect \
  --format 'status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} oom={{.State.OOMKilled}} exit={{.State.ExitCode}} restarts={{.RestartCount}} started={{.State.StartedAt}}'

# 应用本身与公网入口分别测，带超时，避免命令也卡住
curl --max-time 10 -sS -o /dev/null -w 'local  %{http_code} %{time_total}s\n' http://127.0.0.1:3100/api/health
curl --max-time 10 -sS -o /dev/null -w 'public %{http_code} %{time_total}s\n' https://www.koduckya.jp/api/health
```

健康检查会真的查一次 `cards` 表，所以它能验证整条链路。

再看最近 5 条指标快照和自动重启记录。快照里 `app=` 后面依次是状态 / 健康 / 重启次数 / OOM，`db_conn` 是 app 到 PostgreSQL 的连接数。

```bash
tail -n 5 /var/log/card-market/health.log
tail -n 20 /var/log/card-market/autoheal.log 2>/dev/null
```

看访问日志里的限流命中和来源 IP（不依赖 jq）：

```bash
docker compose exec -T caddy sh -c 'tail -n 5000 /data/access.log' \
  | grep -o '"remote_ip":"[^"]*"' | sort | uniq -c | sort -rn | head
docker compose exec -T caddy sh -c 'tail -n 5000 /data/access.log' \
  | grep -c '"status":429'
```

装了 `jq` 的话，可以按状态码 / 慢请求查看：

```bash
docker compose exec -T caddy sh -c 'tail -n 5000 /data/access.log' \
  | jq -r '[.ts,.request.remote_ip,.request.method,.request.uri,.status,.duration] | @tsv' \
  | tail -50
```

## 4. 完整取证，重启前执行

```bash
docker stats --no-stream
free -m
df -h /
dmesg -T | grep -iE 'oom|killed process' | tail -20

docker compose logs --since 3h --tail 400 app   > /tmp/app-hang.log
docker compose logs --since 3h --tail 200 caddy > /tmp/caddy-hang.log
journalctl -u docker --since '3 hours ago' --no-pager > /tmp/docker-hang.log

grep -Ei 'timeout|ECONNRESET|ETIMEDOUT|terminated|too many clients|slots|getaddrinfo|ENOTFOUND|OOM|out of memory' /tmp/app-hang.log
```

重点看三样东西。

- `started` 时间。如果早于你手动重启的时间，说明容器自己重启过。
- `oom=true` 或 `exit=137`。内存超限。
- `docker stats` 里 CPU 接近 0、内存不涨。通常是在等数据库，不是死循环。

## 5. 分清是数据库还是应用

这是最关键的一步。用一个**独立的新进程**从 app 容器里查数据库。如果应用进程卡死但新进程能查通，问题就在应用；如果新进程也查不通，问题在数据库或内网。

```bash
timeout 25 docker compose exec -T app node -e '
const { Client } = require("pg");
const t0 = Date.now();
const c = new Client({
  connectionString: process.env.DATABASE_URI,
  connectionTimeoutMillis: 5000,
  query_timeout: 8000,
});
(async () => {
  await c.connect();
  console.log("connected in", Date.now() - t0, "ms");
  console.log("select 1 ->", (await c.query("select 1 as ok")).rows[0]);
  console.log("max_connections", (await c.query("show max_connections")).rows[0].max_connections);
  const st = await c.query(
    "select state, count(*)::int as n from pg_stat_activity group by state order by n desc"
  );
  console.log("sessions", st.rows);
  const long = await c.query(`
    select pid, state, now() - query_start as running,
           wait_event_type, wait_event, left(query, 80) as query
    from pg_stat_activity
    where state <> $$idle$$ and query_start is not null
    order by query_start limit 10`);
  console.log("active", long.rows);
  await c.end();
})().catch((e) => { console.error("DB probe failed:", e.message); process.exit(1); });
'
```

如果提示找不到 `pg`，先用 `docker compose exec -T app sh -c 'ls node_modules/pg/package.json'` 确认，再退回到下面的 TCP 探测和 `/api/health`。

纯网络探测，用来和上面的结果对照。

```bash
timeout 15 docker compose exec -T app node -e '
const net = require("net");
const u = new URL(process.env.DATABASE_URI);
const t = Date.now();
const s = net.connect({ host: u.hostname, port: Number(u.port) || 5432 });
s.setTimeout(5000, () => { console.log("tcp timeout", Date.now() - t, "ms"); process.exit(1); });
s.on("connect", () => { console.log("tcp ok", Date.now() - t, "ms"); s.destroy(); });
s.on("error", (e) => { console.log("tcp error", e.code, Date.now() - t, "ms"); process.exit(1); });
'
```

### 结果怎么读

| 新进程的探测结果 | 判断 | 处理 |
| --- | --- | --- |
| `select 1` 秒回，但网站卡着 | 数据库和网络正常，app 进程卡死 | 看第 4 节日志和内存，重启 app |
| `select 1` 卡住或报错，TCP 正常 | 数据库接受连接但不处理 | 看 `pg_stat_activity`、`max_connections`、Xserver 面板 |
| TCP 超时或失败 | 内网链路或数据库不可达 | 查 Xserver 面板的库状态和维护通知 |
| `sessions` 里有长时间 `active` 或 `idle in transaction` | 有慢查询或事务没提交 | 记下 `pid` 和 `query`，联系 Xserver 或处理对应请求 |
| `/api/health` 快速返回 500 | 数据库返回了错误 | 直接看响应 JSON 里的 `error` |
| `oom=true` 或 `exit=137` | 容器内存超限 | 看 `dmesg`，评估 2G 上限是否够 |

## 6. 常见故障对照

| 现象 | 最可能原因 | 处理 |
| --- | --- | --- |
| 页面一直转圈，最后超时 | app 卡在数据库等待，或进程内存问题 | 按第 5 节分诊，重启 app |
| 公网 502，且返回很快 | app 没在监听 | `docker compose up -d --force-recreate app` |
| `/api/health` 返回 500 | Next、Payload 或数据库报错 | 看响应里的 `error` 和 app 日志 |
| `HTTP Error 431 Request Header Fields Too Large` | 请求头超过上限，常见于旧域名残留的大 Cookie | 看失败请求的 Cookie 长度。上限已提到 64KB，改动在 `Dockerfile`，需要重新构建镜像才生效 |
| 后台空白，或控制台报 React #441 | 数据库缺列，迁移没跑或失败 | 看启动日志里的 migration，必要时 `docker compose exec app npx payload migrate` |
| 后台能登录但图片不显示 | 媒体走 302 到 B2，属于正常设计 | 确认浏览器直接访问图片 URL 能 200 或 302，不要用 `next/image` |
| 部署后页面无样式或一片资源 500 | 构建产物不一致 | 重新 `docker compose build` 并 `up -d`，不要只重启 |
| 磁盘告警 | 镜像或日志占满 | `docker system df`，删旧镜像，日志已有 10m x 3 轮转 |

## 7. 恢复动作，按代价从低到高

先完成第 5 节分诊，再选动作。

1. 数据库探针正常，只重启应用，`docker compose restart app`。
2. 应用重启无效，换新容器，`docker compose up -d --force-recreate app`。
3. 数据库探针也失败，先查 Xserver 面板。库那边的问题，重启 app 没有用。
4. app 正常但公网不通，重启 Caddy，`docker compose restart caddy`。
5. 最后手段，`docker compose down && docker compose up -d`。`media` 是命名卷，数据不会丢。

## 8. 监控与自动恢复

Dozzle 和 Uptime Kuma 都只绑在 `127.0.0.1`，通过 SSH 隧道访问。

```bash
ssh -L 3001:127.0.0.1:3001 -L 8080:127.0.0.1:8080 root@153.115.43.228
```

- `http://localhost:3001` 是 Uptime Kuma。建两个 HTTP(s) 监控：
  - `https://www.koduckya.jp/api/health`，关键字 `"status":"ok"`，间隔 60 秒，超时 10 秒，失败 2 次告警。
  - `https://www.koduckya.jp/`，期望 HTTP 200，间隔 60 秒，失败 2 次告警。
  - 再接一个告警渠道（Telegram / Discord / 邮件）。Uptime Kuma 的监控项存在它自己的 SQLite 里，不在这个仓库，换机器时记得重新配。
- `http://localhost:8080` 是 Dozzle，实时看 app、caddy、uptime 日志。

### 8.1 主机指标快照（cron）

`scripts/vps-health-snapshot.sh` 每 5 分钟往 `/var/log/card-market/health.log` 追加一行，内容：

| 字段 | 含义 |
| --- | --- |
| `load` | 1/5/15 分钟负载 |
| `mem_avail_mb` | 可用内存（MB） |
| `disk_used` | 根分区使用率 |
| `app` | `状态/健康/restarts=N/oom=false` |
| `cpu_mem` | 容器 CPU% 与内存用量 |
| `tcp` | app 网络命名空间内 ESTABLISHED 连接总数 |
| `db_conn` | 其中连到 PostgreSQL 5432 的数量。**连接池耗尽会先在这里体现**（空闲时通常个位数到 10；长期贴近上限且不回落时警惕连接泄漏） |
| `health` | 本地 `/api/health` 的状态码/耗时 |
| `public` | 公网首页状态码/耗时/字节数 |
| `429_last2000` | 最近 2000 行访问日志里被限流的请求数 |

安装（在 VPS 上，仓库已 `git pull` 后）：

```bash
install -m 0644 /srv/card-market/deploy/card-market-ops.cron /etc/cron.d/card-market-ops
# cron.d 文件的属主与权限必须正确，否则 cron 会静默忽略
chown root:root /etc/cron.d/card-market-ops
```

查询：

```bash
tail -n 20 /var/log/card-market/health.log
# 连接数趋势（最近 50 条）
tail -n 50 /var/log/card-market/health.log | grep -o 'db_conn=[0-9-]*' | tail -20
```

5 MiB 时自动滚动为 `health.log.1`，只保留一代，够事故回溯，不会撑爆磁盘。

### 8.2 自动重启（cron）

`scripts/vps-autoheal.sh` 每分钟检查一次 app 的 Docker 健康状态。Docker healthcheck 已经配了 `retries: 10`（约 150 秒连续失败才判 `unhealthy`），因此看到 `unhealthy` 基本可确认不是瞬时抖动。

脚本还会再用 8 秒超时请求一次本地 `/api/health`（必须大于连接池取连接的 5s，否则池满时 curl 会先超时拿到 `000`，把「快速失败」误判成「卡死」），**只对「超时 / 连不上」重启**：

- curl 超时或连接失败（`000`）：进程卡死，重启；
- 快速返回 4xx/5xx：进程还在响应，通常是数据库/业务错误，重启没用，交给 Sentry 和错误信息处理。

满足条件时：记录一行到 `/var/log/card-market/autoheal.log`，执行 `docker restart`，再写 10 分钟冷却文件，避免数据库短暂变慢时反复重启。

```bash
tail -n 50 /var/log/card-market/autoheal.log
cat /var/log/card-market/.autoheal-last   # 上次自动重启的 epoch 秒
```

注意：自动重启是止血，不是根治。重启后仍应按第 4、5 节取证，确认为什么会进入 `unhealthy`。**如果你的排查需要保留现场，先临时停掉 cron 里的自动重启**（注释 `/etc/cron.d/card-market-ops` 第二行），否则重启会清掉现场。

### 8.3 访问日志与限流

Caddy 把访问日志以 JSON 写到 `caddy_data` 卷的 `/data/access.log`，50 MiB 滚动、保留 10 份（`roll_keep_for 720h`）。路径在 `Caddyfile` 的 `log` 指令里，改动后执行：

```bash
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

限流同样在 `Caddyfile` 的 `rate_limit` 指令里，按客户端 IP 生效：

- `admin_api_per_ip`：`/admin*`、`/api/*`，600 次/分钟（10/s）。后台批量上传会连续打 `/api/media` 与 `/api/cards`，阈值太低会误伤；扫描器通常远高于此。**排除** `/api/media/*`（前台图片走它，限了会裂图）和 `/api/health`（监控）。
- `login_per_ip`：`/api/users/login`、`/api/users/forgot-password`、`/api/users/reset-password`，20 次/分钟。
- 超出返回 `429 Too Many Requests`，带 `Retry-After`。`log_key` 打开，命中时日志里能直接看到 key（IP）。

调整限流时先看 429 的分布，不要凭感觉改：

```bash
docker compose exec -T caddy sh -c 'tail -n 10000 /data/access.log' \
  | grep '"status":429' | grep -o '"uri":"[^"]*"' | sort | uniq -c | sort -rn | head
```

**如果以后把 DNS 切到 Cloudflare 橙云（Proxied）**：Caddy 看到的远端地址会变成 Cloudflare 的边缘 IP，所有访客会共用同一个限流桶。切换时必须同时：

1. 在 Caddy 全局块加 `trusted_proxies`（Cloudflare 的 IP 段）；
2. 把 `key {remote_host}` 改成 `key {client_ip}`（Caddy 2.7+ 读取可信代理头后提供的占位符）。

否则「按 IP 限流」会退化成「全站共享额度」，很容易误伤正常用户。

监控的价值不只是报警，还在于保留事故开始的时间点。下次卡住时先看它，能直接缩小排查范围。

### 8.4 部署对监控的影响

- `caddy` 现在是 `caddy/Dockerfile` 用 xcaddy 构建的镜像（官方镜像没有限流模块），`docker compose build` 会一起构建；首次构建需要下载 Go 模块。**compose 里给 caddy 的 build 配了 `network: host`**：VPS 的 Docker bridge MTU 与外部路径 MTU 不一致，容器内 TCP 能连上但 TLS 握手包被丢，goproxy / proxy.golang.org / github.com 全部超时（2026-12-08 实测；宿主机 `curl` 正常，`docker run --network host` 正常）。Dockerfile 里另用 `GOPROXY=https://goproxy.cn|https://proxy.golang.org|direct` 和 `GOSUMDB=sum.golang.google.cn` 作为候选源，失败会自动回退。
- 只改 `Caddyfile`：`docker compose restart caddy` 或 `caddy reload`，不需要重建镜像。
- 改 `caddy/Dockerfile`（升级 Caddy 或限流插件）：需要 `docker compose build caddy && docker compose up -d caddy`。

## 9. 部署与回滚

服务端发版。

```bash
cd /srv/card-market
./deploy.sh
```

它依次执行 `git pull --ff-only`、`docker compose build`、`up -d`，然后轮询 `/api/health`。构建失败时旧容器不动。健康检查未通过时，脚本会打印日志命令和回滚命令。

本地触发同一套流程。

```bash
./deploy-vps.sh
```

回滚到上一个提交。

```bash
git checkout <上一个 commit>
docker compose build
docker compose up -d
```

代码和 Dockerfile 的改动需要重新构建镜像。只改 `.env` 时，`docker compose up -d` 就够了。

`docker compose build` 现在会构建两个镜像：`app`（Next.js）和 `caddy`（Caddy + 限流模块）。caddy 镜像由 `caddy/Dockerfile` 用 xcaddy 构建，首次构建要下载 Go 模块；compose 里给它配了 `build.network: host`，绕开 VPS 上 Docker bridge 的 MTU 问题（见上一节）。2026-12-08 已在 VPS 上用 compose 实际构建验证，并通过 `caddy validate`、`caddy list-modules`（含 `http.handlers.rate_limit`）、运行时 429 与 JSON 访问日志冒烟测试。构建失败时 `deploy.sh` 会在 `up -d` 之前退出，旧容器保持不动。

只改 `Caddyfile` 时不需要重建镜像，重新加载即可，不断连接：

```bash
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

## 10. 日常巡检

每周或每次发版后跑一遍。

```bash
docker compose ps
curl --max-time 10 -sS https://www.koduckya.jp/api/health
docker stats --no-stream
df -h /
docker system df
```

确认四件事。

- `app` 是 `running` 且 `healthy`。
- 健康检查返回 200 和 `"status":"ok"`。
- 磁盘使用率没有持续上涨。
- 没有反复重启的容器。

## 11. 已知隐患

### 11.1 已在 2026-12-05 加固

| 项 | 现状 |
| --- | --- |
| 访问日志缺失 | Caddy 写 `/data/access.log`（JSON，滚动）。事故时能回溯来源 IP、路径、状态码、耗时 |
| 无限流 | `/admin*`、`/api/*` 600 次/分/IP；登录类 20 次/分/IP；超出 429 + `Retry-After` |
| Caddy 无上游超时 | `transport http` 配了 `dial_timeout 5s`、`response_header_timeout 30s`、`read_timeout 45s`；服务器级 `write_idle 30s`、`write 120s`。上游卡住时不再永久占用连接 |
| 卡死不会自动恢复 | `scripts/vps-autoheal.sh` 每分钟检查，`unhealthy` 时重启，10 分钟冷却 |
| 没有资源趋势 | `scripts/vps-health-snapshot.sh` 每 5 分钟记录负载、内存、磁盘、重启次数、TCP/DB 连接数、健康检查、公网首页、429 数 |
| 数据库连接池无超时 | `src/payload.config.ts` 的 `pool` 现在配了取连接 5s、语句 120s、锁 15s、事务空闲 60s、空闲连接回收与 `keepAlive`，并给 `pool` 挂了 `error` 监听（否则空闲连接出错会让 Node 退出）。它把「池耗尽后无限挂起」降级成「5 秒内返回 500，随后自愈」；上传事务跨 S3 I/O 的根因见 §11.2 |

### 11.2 仍然存在，出问题时优先怀疑

**B2 / S3 请求会 8 秒超时（噪音 + 偶发失败）。** `src/payload.config.ts` 的 `s3Config` 配了 `requestTimeout: 8000`、`throwOnRequestTimeout: true`。B2 偶发吞掉 TLS 握手时，请求会在 8 秒后以 `AbortError` 失败，被 Payload logger 以 ERROR 级别打出来（日志里成批的 `Request aborted`）。日志不带命令名和对象 Key，无法判断是上传、删除还是读取路径。建议：
- 给 S3 client 加 middleware，记录 `commandName` / `key` / 耗时；
- 评估 `maxAttempts` 重试与是否放宽 `requestTimeout`；
- 把这类可恢复错误降到 WARN，避免刷满日志。

**pg 并发查询告警。** 日志出现过 `Calling client.query() when the client is already executing a query is deprecated … pg@9.0`。同一个 `Client` 上并发查询不安全，可能导致协议错位或请求卡住。项目里没有直接 `client.query`，大概率来自 `@payloadcms/db-postgres` / drizzle 内部。定位方法：容器内用 `NODE_OPTIONS=--trace-deprecation` 重启一次，抓调用栈；确认后评估升级 Payload / 适配器。

**媒体上传在数据库事务里做 S3 I/O（批量上传会占满连接池）。** Payload 的 `create` 先 `initTransaction`（占一个池连接并 BEGIN），然后才回读 B2 原图、sharp 生成四个尺寸、回传四个对象，最后 INSERT/COMMIT。整个 B2 阶段都占着这个连接；B2 慢时单张可达数十秒到约 2 分钟。后台批量页自己限制 3 并发，但外部 AI 工具直连 `/api/media` 没有这个限制，并发一高就能占满 `DB_POOL_MAX`（默认 10）。池超时只能把「整站挂起」降级为「快速失败」，根治方向：限制 `/api/media` 的并发/速率，或让媒体创建不走事务（`payload.create({ disableTransaction: true })` 的自定义端点，或评估适配器的 `transactionOptions: false`）。现场数据见 §12。

**431 的修复需要重建镜像。** 上限在 `Dockerfile` 的启动参数里，只重启容器不会生效。

**Sentry 里没有生产（VPS）事件。** 2026-12-07 核对 `koduckya/card-market-nextjs`：近 30 天事件全部来自本机 `192.168.5.*`（本地 `.env` 连的是 Neon），`server_name` 为 VPS 的事件一条都没有；VPS 容器里的 DSN/Key 与构建内联值一致，从容器直接向 Sentry 发 envelope 返回 200，说明上报通道本身正常。卡死是「请求挂起」而不是抛异常，本来就不会产生 error 事件，定位仍以 Caddy access log + `health.log` + `autoheal.log` 为准，不要指望 Sentry。另：项目开启了 `web-crawlers` inbound filter，爬虫请求触发的错误会被 Sentry 直接丢弃。

## 12. 事故记录：2026-12-04 首页卡死

### 症状

- `https://www.koduckya.jp/` 返回 **HTTP 200 和响应头很快**，但 body 只传约 38 KB 后永久停滞。
- 停滞处正好在 Next 的 RSC 流：layout（含 header/footer）已经输出，页面主体的异步数据一直没回来。
- `/api/health`、`/admin` 也完全无响应（只返回 0 字节直到超时）。
- VPS `load average 0.00`，CPU 空闲；app 内存 836 MiB / 2 GiB。
- `card-market-app-1` 显示 **Up 19 hours (unhealthy)**，健康检查 `FailingStreak 187`，错误全是 `Health check exceeded timeout (5s)`。
- 日志里曾出现大量 `このアクションは許可されていません`（Payload 未授权），以及少量 `Next-Action: x` 的 Server Action 扫描。

### 判断

- 不是进程退出：Caddy 仍能把请求转给 app，app 能返回 200 和 HTML 骨架。
- 卡在「等数据」：打库的入口（`/api/health`、`/admin`、首页数据）全部挂起，CPU 空闲，符合「在等一个不返回的数据库/连接」。
- 原始根因没有抓到：没有 access log，挂起的 SSR 请求也不会主动打日志。重启清掉了现场。
- 重启后恢复：`healthy`，首页 224 KB / 2.2s，`/api/health` 0.78s。

### 根因补充：AI 批量上传把数据库连接池拖死（2026-12-07 核实）

客户反馈卡死发生在用 AI 批量上传商品图片之后；数据库与代码链路都对得上：

- `media` 表：2026-12-03 06:00–11:00 UTC 共新增 **3,679 条**、388 MB。按小时是 722 / 797 / 356 / 848 / 888 / 11 条，11:00 之后骤停（当天只剩 11 条）。这是站内唯一一次这种量级的上传。
- 每张图的服务端链路（`@payloadcms/db-postgres` + `payload/dist/collections/operations/create.js`）：
  1. `create` 一开始就 `initTransaction`，**先占用一个数据库连接并 BEGIN**；
  2. `clientUploads` 的图需要回读原图生成尺寸，`getFileContentRequirement` 返回 `full`，于是从 B2 `GetObject` 整张原图（`requestTimeout: 8000`，最多 3 次尝试）；
  3. sharp 生成原图 webp + thumb/card/banner 四个产物；
  4. `uploadFiles` 把四个产物逐个 `PutObject` 回 B2（每次同样 8s × 3 次）；
  5. 最后才 INSERT + COMMIT。
- 也就是说，**一张图从 BEGIN 到最后 COMMIT 期间，一直占着一个池连接**；B2 一慢，单张就可能占几十秒到约 2 分钟。池上限 10，AI 工具若绕过后台批量页的 3 并发限制直连 `/api/media`，10 个连接很快会被全部占住。
- 日志侧证据：当前保留的 3 天日志里有 733 次 `ERROR: Request aborted`、25 次 `8000 ms requestTimeout`（`attempts: 3`）、2 次 pg 的 `Calling client.query() when the client is already executing a query`；12-07 07:39–07:50 又一批 187 张上传时出现 3 次 `current transaction is aborted`。
- 当时 `pool` 没有 `connectionTimeoutMillis`、`statement_timeout`、`idle_in_transaction_session_timeout`：池被占满后，`/api/health`、首页数据、`/admin` 全部无限等待，CPU 空闲、首页只出 38 KB 骨架；没有 autoheal，于是挂到人工重启。

说明：12-03 的容器日志已被 12-04 14:42 的重建覆盖，无法逐请求回放；上面的链路来自数据库上传时间线 + 当前版本代码 + 后续同版本日志的同类错误。

### 已采取

1. 重启 app 容器恢复服务。
2. 本次加固：Caddy 访问日志 + 限流 + 上游超时；主机指标快照 cron；`unhealthy` 自动重启 cron。
3. 2026-12-05 补上连接池超时：取连接 5s、语句 120s、锁 15s、事务空闲 60s、空闲连接回收、`keepAlive`，并监听 `pool` 的 `error` 事件。参数可用 `DB_*` 环境变量覆盖，见 `.env.example`。

### 部署状态（2026-12-07 核实）

生产仍在跑 2026-12-04 14:42 UTC 构建的镜像：镜像里没有 `DB_*` 池配置，`/etc/cron.d/card-market-ops` 和 `/var/log/card-market/` 都不存在，Caddy 还是 `caddy:2`。也就是说第 2、3 项加固**尚未部署**，当前站点仍具备复现条件；部署后才会生效。

### Sentry 侧核对（2026-12-07）

结论：**Sentry 没有这次卡死的日志，生产环境实际上没有向 Sentry 上报事件。**

- 近 30 天按 `server_name` 分组，全部是 `192.168.5.x` 本机（`development`），以及本机 production 构建（`localhost:3200`）；VPS 一条都没有。
- `2026-12-04 10:54–11:00 UTC` 的 `cannot connect to Postgres`（3 次）和 `<anonymous>`（4 次）：URL 是 `http://localhost:3200/admin`，`server_name=192.168.5.201/195`，macOS —— 是本机生产构建在连 Neon，不是 VPS。VPS 连的是内网 `172.16.3.42`。
- `2026-12-05 13:40 UTC` 的 `cannot connect to Postgres: Connection terminated due to connection timeout` 同样是本机 `localhost:3100`（Neon）。
- 项目接收统计：12-04 收到 10 条、12-05 收到 2 条，与上述本机事件吻合；12-06、12-07 为 0。
- 性能类 issue（`Slow DB Query` 735 次、`Consecutive DB Queries` 120 次）也都是 `development` 的本机数据；其中最多的是 `/api/media/file/...` 按 filename 查 media 的慢查询。
- VPS 容器的 DSN/Key 与构建产物中内联的值一致；从容器内手工发送 envelope 返回 `200`，说明不是网络或 DSN 问题。
- 卡死时的表现是 `200 + 38KB 后停住`、`/api/health` 无响应、CPU 空闲 —— 没有异常抛出，Sentry 自然没有事件可报。

### 下次复发时怎么抓现场

1. 先看 `/var/log/card-market/autoheal.log` 有没有自动重启记录（自动重启会清现场；需要保留时先注释 cron）。
2. 按第 3、4 节取证：`docker compose ps`、`docker inspect`、`docker stats`、`docker compose logs`。
3. 按第 5 节用**独立新进程**查库：`select 1`、`pg_stat_activity`、`max_connections`、`idle in transaction`。
4. 看 `/var/log/card-market/health.log` 的 `db_conn` 是否在卡死前持续升高（连接池耗尽）或掉到 0（数据库不可达）。
5. 看 Caddy 访问日志里卡死前后的请求来源与路径，确认是否有异常流量。
6. 连接池超时已经配置。若怀疑超时值不适合当前负载（例如迁移被 120s 语句超时打断），用 `DB_STATEMENT_TIMEOUT_MS` / `DB_CONNECT_TIMEOUT_MS` 等环境变量临时调整，改完 `docker compose up -d app` 生效，不需要改代码。
7. 若客户刚做过批量上传：先查 `media` 每小时新增数量和 `pg_stat_activity`（`state = 'idle in transaction'`、每个 `application_name` 的连接数）。上传期间池连接被事务占住，`idle in transaction` 长时间不降就是前兆；先让客户暂停上传，再决定是否重启。
