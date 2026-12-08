# 开发问题 FAQ

> 记录本项目实际遇到过的问题与处理办法。每条只写「现象 / 原因 / 处理」，
> 详细取证与操作步骤见 [09-operations-runbook.md](09-operations-runbook.md)。
>
> 本项目是 Next.js 16.4.3，改代码前先读 `node_modules/next/dist/docs/`，不要按旧版约定写。
> 最后更新：2026-12-08。

## 本地开发

**Q1 访问 `127.0.0.1:3100`，页面能显示但按钮、表单没反应？**
dev 的 HMR WebSocket 在 `127.0.0.1` 下握手失败，React 不 hydrate。统一用 `http://localhost:3100`；3100 已有 dev 时不要另起。

**Q2 `next build` 和 `next dev` 同时跑后，页面无样式、资源大量 500？**
两者共用 `.next/`，build 覆盖了 dev chunk。停 dev → `rm -rf .next` → 重启 dev。

**Q3 本地正常，Vercel 部署后 500 或类型检查失败？**
Vercel 的环境变量与本地 `.env` 是两套。按 [04-deploy-vercel.md](04-deploy-vercel.md) 逐项核对必填项。

**Q4 后台登录成功，却又跳回登录页？**
`serverURL` 非空时 Payload 会把它写进 CSRF 校验，后台 RSC 导航请求不匹配。生产/自托管保持 `serverURL` 为空（走相对路径），本地回退 `localhost:3100`；见 `src/payload.config.ts`。

**Q5 后台右上角头像裂图？**
默认 gravatar 依赖外网。已换成 `AdminAccountAvatar`：优先显示账户上传的头像，没有则显示首字母圆。

**Q6 改了后台自定义组件，页面没生效或报找不到组件？**
跑 `npx payload generate:importmap`，确认 `src/app/(payload)/admin/importMap.js` 的 diff。

**Q7 浏览器自动化验证总是误判？**
SSR 会先输出骨架屏，react-select 选项又是异步的。等 React hydrate、表单可交互后再操作；下拉打开后等选项稳定再取快照。登录用 `POST /api/users/login` 注入 `payload-token`，不要把明文密码写进仓库。

## Payload 与数据库

**Q8 批量上传商品图片时，首页和后台整个卡死？**
Payload 创建 media 时先在数据库事务里占一条连接，再回读/回传 B2；批量上传把 `DB_POOL_MAX`（默认 10）占满，全站都在等连接。
代码已加池超时（取连接 5s、语句 120s、事务空闲 60s），运维侧用 `vps-autoheal.sh` 自动重启；根治是限制 `/api/media` 并发，或把 S3 I/O 移出事务。详见 [09 运维手册](09-operations-runbook.md) §11.2/§12，上线后重点看 `health.log` 的 `db_conn`。

**Q9 数据库只在内网、没有公网端口，还能调连接池吗？**
能。连接池在应用进程里（`src/payload.config.ts` 的 `pool`），不需要数据库开公网端口。改 `DB_*` 环境变量后重启 app 即可。

**Q10 后台报 `column users.avatar_id does not exist` / React #441？**
生产没跑迁移。`prodMigrations: migrations` 已挂上，生产启动会自动执行；本地保持 `push: false`。

**Q11 dev 启动后，手建的 `pg_trgm` 索引消失？**
Payload dev 的 schema push 会删掉模型外的数据库对象。已关 `push`；索引写进迁移（`20261101_080000_search_indexes.ts`），变更走 `payload migrate`。

**Q12 手写迁移后字段/枚举对不上，后台崩？**
Postgres 列名是 snake_case（`cardStatus` → `card_status`），select 字段是 ENUM（`enum_<表>_<字段>`）。以 `payload migrate:create` 的生成结果为准，不要自创列名。

**Q13 进程偶尔因 pg 空闲连接错误直接退出？**
pg-pool 的 `error` 事件没有监听会变成未捕获异常。已在 `onInit` 里挂 `pool.on('error')` 记录日志。

## 媒体与 S3

**Q14 后台上传 B2 返回 501 `If-None-Match`？**
B2 的 S3 API 不支持条件写，而 Payload 3.90+ 为修 CVE-2026-105867 硬编码了该头。`b2ClientUploadsPlugin` 用同一个对象 Key 重签不带该头的 PUT；上游修复后自动空转。

**Q15 日志里批量出现 8s `AbortError` / S3 请求偶发挂起？**
B2 偶发吞掉 TLS 握手。`s3Config` 已设 `requestTimeout: 8000`、`throwOnRequestTimeout`、`socketTimeout: 10000`，把 hang 变成可重试的超时；8s AbortError 目前属已知噪音。

**Q16 图片用 `next/image` 不显示或返回 400？**
媒体 URL 是 `/api/media/file/...` 302 到 B2 临时签名地址，优化器不跟随重定向。一律用原生 `<img>`（已封装在 `CardImage`）。

**Q17 Vercel 上传大图失败？**
Serverless 请求体上限 4.5MB，且文件系统是临时的。已开 `clientUploads`，浏览器直传 S3。

## Next.js 与构建

**Q18 `/robots.txt` 返回 HTML 首页？**
Next 16 下 `robots.ts` 放在 `(frontend)` 路由组里不会注册。放 `src/app/robots.ts`；`sitemap.ts` 在路由组里可以正常生成。

**Q19 后台报 431 Request Header Fields Too Large？**
Node 默认请求头上限 16KB，长会话 cookie + Next 状态树会超。`Dockerfile` 启动参数已提到 64KB；**必须重建镜像**，只重启容器不生效。

## 部署与运维

**Q20 VPS 构建 caddy 镜像时，goproxy / GitHub 的 TLS 握手超时或连接被重置？**
不是代理地址的问题，是 Docker bridge 的 MTU 与外部路径不一致，TLS 握手包被丢（宿主机 `curl` 正常不代表容器正常）。`docker-compose.yml` 的 caddy build 已配 `network: host`。

**Q21 官方 `caddy:2` 不认识 `rate_limit`？**
官方镜像不含该插件。`caddy/Dockerfile` 用 xcaddy 编入 `mholt/caddy-ratelimit`；只改 `Caddyfile` 用 `caddy reload`，改 Dockerfile 才需要重建。

**Q22 Sentry 上没有生产报错，卡死时怎么查？**
卡死是请求挂起、不抛异常，本来就不会产生 error 事件；2026-12-07 核对时 VPS 也没有事件。用 Caddy `access.log` + `/var/log/card-market/health.log` + `autoheal.log` 取证，Sentry 只作为异常补充。

**Q23 容器卡死后会自动恢复吗？会不会误重启？**
Docker 的 `restart` 只处理进程退出，不处理卡死。`vps-autoheal.sh` 每分钟检查：容器已 `unhealthy` 且 `/api/health` 返回 `000`（或空值，表示无响应）才重启，10 分钟冷却；快速 500 不重启，避免数据库故障时反复抖动。

**Q24 以后接 Cloudflare 橙云，限流会不会把所有人算成一个 IP？**
会。Caddy 看到的是 CF 边缘 IP。启用时加 `trusted_proxies`（CF 地址段），并把限流 key 从 `{remote_host}` 改成 `{client_ip}`。

**Q25 为什么后台批量页限制 3 并发，仍可能占满数据库连接？**
限制只在后台页面里，外部 AI 工具直连 `/api/media` 没有这个限制。服务端还要再做并发/速率限制，或按 Q8 的根治方向处理。

## 维护约定

- 只记录实际发生过的问题；新增条目写清现象、原因、处理。
- 细节较多时链接到 09 运维手册或 04 部署文档，不在这里重复。
