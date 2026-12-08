#!/bin/sh
# 追加一行主机 / 容器健康快照，供事故回溯（每 5 分钟由 cron 调用）。
#
# 记录内容：负载、可用内存、根分区使用率、app 状态与重启次数、CPU/内存、
# app 网络命名空间里的 TCP 连接数与数据库连接数、本地健康检查、公网首页、
# 最近 2000 行访问日志里的 429 数量。
#
# 安装方法见 docs/09-operations-runbook.md 第 8 节。
# 可用环境变量覆盖：APP_DIR（默认 /srv/card-market）、LOG_DIR（默认 /var/log/card-market）。

set -u

APP_DIR=${APP_DIR:-/srv/card-market}
LOG_DIR=${LOG_DIR:-/var/log/card-market}
LOG="$LOG_DIR/health.log"
MAX_BYTES=5242880 # 5 MiB，超过后改名为 health.log.1

mkdir -p "$LOG_DIR" 2>/dev/null || exit 0
touch "$LOG" 2>/dev/null || exit 0
cd "$APP_DIR" 2>/dev/null || exit 0

APP_ID=$(docker compose ps -q app 2>/dev/null || true)
if [ -n "$APP_ID" ]; then
	APP_INFO=$(docker inspect --format \
		'{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}/restarts={{.RestartCount}}/oom={{.State.OOMKilled}}' \
		"$APP_ID" 2>/dev/null || echo 'unknown/none/restarts=?/oom=?')
	APP_PID=$(docker inspect --format '{{.State.Pid}}' "$APP_ID" 2>/dev/null || echo 0)
	APP_STATS=$(docker stats --no-stream --format '{{.CPUPerc}}/{{.MemUsage}}' "$APP_ID" 2>/dev/null | head -1 || true)
else
	APP_INFO='missing/none/restarts=?/oom=?'
	APP_PID=0
	APP_STATS=''
fi
[ -n "${APP_STATS:-}" ] || APP_STATS='-'

# 容器网络命名空间内的 TCP 连接：总数与到 PostgreSQL(5432) 的数量。
# 数据库连接数能提前暴露连接池耗尽（本次卡死的首要怀疑对象）。
TCP_CONNS='-'
DB_CONNS='-'
if [ "${APP_PID:-0}" -gt 0 ] 2>/dev/null; then
	TCP_CONNS=$(nsenter -t "$APP_PID" -n ss -Htn state established 2>/dev/null | wc -l | tr -d ' ')
	DB_CONNS=$(nsenter -t "$APP_PID" -n ss -Htn state established '( dport = :5432 )' 2>/dev/null | wc -l | tr -d ' ')
	[ -n "$TCP_CONNS" ] || TCP_CONNS='-'
	[ -n "$DB_CONNS" ] || DB_CONNS='-'
fi

# 超时略大于连接池取连接的 5s：池满时能记录到明确的 500，而不是一律记成 000。
HEALTH=$(curl -m 8 -s -o /dev/null -w '%{http_code}/%{time_total}s' http://127.0.0.1:3100/api/health 2>/dev/null || true)
[ -n "${HEALTH:-}" ] || HEALTH='000/-'
PUBLIC=$(curl -m 10 -s -o /dev/null -w '%{http_code}/%{time_total}s/%{size_download}b' https://www.koduckya.jp/ 2>/dev/null || true)
[ -n "${PUBLIC:-}" ] || PUBLIC='000/-/-'

LOAD=$(cut -d' ' -f1-3 /proc/loadavg 2>/dev/null || echo '-')
MEM_AVAIL=$(awk '/^MemAvailable:/{printf "%.0f", $2/1024}' /proc/meminfo 2>/dev/null || echo '-')
DISK=$(df -P / 2>/dev/null | awk 'NR==2{print $5}' || echo '-')

# 限流命中情况：读最近 2000 行访问日志。取不到就记 -。
RATE_LIMITED='-'
CADDY_ID=$(docker compose ps -q caddy 2>/dev/null || true)
if [ -n "$CADDY_ID" ]; then
	RATE_LIMITED=$(docker exec "$CADDY_ID" sh -c 'tail -n 2000 /data/access.log 2>/dev/null' 2>/dev/null | grep -c '"status":429' 2>/dev/null || true)
	[ -n "$RATE_LIMITED" ] || RATE_LIMITED='-'
fi

printf '%s load=%s mem_avail_mb=%s disk_used=%s app=%s cpu_mem=%s tcp=%s db_conn=%s health=%s public=%s 429_last2000=%s\n' \
	"$(date +%Y-%m-%dT%H:%M:%S%z)" "$LOAD" "$MEM_AVAIL" "$DISK" "$APP_INFO" "$APP_STATS" \
	"$TCP_CONNS" "$DB_CONNS" "$HEALTH" "$PUBLIC" "$RATE_LIMITED" >>"$LOG"

# 简单滚动：超过 5 MiB 就保留一份上一代。
if [ "$(wc -c <"$LOG" 2>/dev/null || echo 0)" -gt "$MAX_BYTES" ]; then
	mv "$LOG" "$LOG.1" 2>/dev/null || true
fi
