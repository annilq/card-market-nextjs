#!/bin/sh
# app 在 Docker 里变成 unhealthy、且健康检查确实无响应（卡死）时自动重启容器
# （每 1 分钟由 cron 调用）。
#
# 为什么需要它：Docker 的 restart: unless-stopped 只处理进程退出，不处理进程卡死。
# 2026-12-04 的卡死就是容器长时间停在 unhealthy、页面一直转圈，直到人工重启。
# healthcheck 已配置 retries=10（约 150 秒），所以这里看到 unhealthy 基本可以确认
# 不是瞬时抖动。再加 10 分钟冷却，避免数据库短暂变慢时反复重启。
#
# 另外只对「超时/无响应」重启：如果 /api/health 快速返回 4xx/5xx，说明进程还活着，
# 通常是数据库或业务报错，重启没有用，会掩盖现场甚至反复抖动。
#
# 安装方法见 docs/09-operations-runbook.md 第 8 节。

set -u

APP_DIR=${APP_DIR:-/srv/card-market}
LOG_DIR=${LOG_DIR:-/var/log/card-market}
LOG="$LOG_DIR/autoheal.log"
STATE="$LOG_DIR/.autoheal-last"
COOLDOWN=600 # 秒

mkdir -p "$LOG_DIR" 2>/dev/null || exit 0
cd "$APP_DIR" 2>/dev/null || exit 0

APP_ID=$(docker compose ps -q app 2>/dev/null || true)
[ -n "$APP_ID" ] || exit 0

STATUS=$(docker inspect --format \
	'{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
	"$APP_ID" 2>/dev/null || echo unknown)

[ "$STATUS" = "unhealthy" ] || exit 0

# 只对「卡死」重启，不对「快速返回 500」重启。
# - curl 超时 / 连不上 = 000：进程卡住或没在听，重启有意义。
# - 返回 4xx/5xx：进程还在快速响应，通常是数据库/业务报错，重启解决不了，
#   交给 Sentry 和 /api/health 的错误信息处理，避免数据库故障时反复重启。
# 超时必须大于连接池取连接的 5s（DB_CONNECT_TIMEOUT_MS），否则池耗尽时
# curl 会先超时拿到 000，把「快速失败」误判成「卡死」而重启。
CODE=$(curl -m 8 -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/api/health 2>/dev/null || true)
[ "$CODE" = "000" ] || [ -z "$CODE" ] || exit 0

NOW=$(date +%s)
LAST=$(cat "$STATE" 2>/dev/null || echo 0)
case "$LAST" in '' | *[!0-9]*) LAST=0 ;; esac

if [ $((NOW - LAST)) -lt "$COOLDOWN" ]; then
	exit 0
fi

RESTARTS=$(docker inspect --format '{{.RestartCount}}' "$APP_ID" 2>/dev/null || echo '?')
printf '%s unhealthy restarts=%s -> docker restart %s\n' "$(date +%Y-%m-%dT%H:%M:%S%z)" "$RESTARTS" "$APP_ID" >>"$LOG"
docker restart "$APP_ID" >>"$LOG" 2>&1 || true
echo "$NOW" >"$STATE"
