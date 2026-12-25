#!/usr/bin/env bash
#
# 本机 Docker 调试脚本（需在可访问 Docker 守护进程的真实终端运行）。
#
# 用法：
#   PASSWORD=test USERNAME=admin ./scripts/docker-debug.sh
#
# 如果当前 shell 没有 docker 组权限，脚本会自动尝试通过 `sg docker` 重新执行；
# 仍失败时请根据终端提示运行 sudo ./scripts/fix-docker-permission.sh。
#
set -euo pipefail

SCRIPT_PATH="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
cd "$(dirname "$0")/.."

IMAGE="${IMAGE:-lunatv:debug}"
PORT="${PORT:-3000}"
USERNAME="${USERNAME:-admin}"
PASSWORD="${PASSWORD:-admin123}"
VOLUME="${VOLUME:-lunatv-debug-data}"
CONTAINER="${CONTAINER:-lunatv-debug}"
BASE="http://127.0.0.1:${PORT}"

ensure_docker() {
  if docker info >/dev/null 2>&1; then
    return 0
  fi

  local err
  err="$(docker info 2>&1 || true)"

  if printf '%s' "$err" | grep -qi 'permission denied'; then
    echo "==> 当前 shell 无权访问 Docker，尝试通过 docker 组重新执行..."
    if getent group docker >/dev/null 2>&1 && command -v sg >/dev/null 2>&1; then
      if sg docker -c 'docker info >/dev/null 2>&1'; then
        exec sg docker -c "$(printf '%q ' "$SCRIPT_PATH" "$@")"
      fi
    fi

    echo "无法通过 docker 组访问 Docker。诊断信息：" >&2
    echo "  当前用户组: $(id -nG)" >&2
    echo "  docker 组成员: $(getent group docker || echo '无 docker 组')" >&2
    ls -l /var/run/docker.sock >&2 || true

    if [ "$(cat /proc/1/comm 2>/dev/null || true)" = "bwrap" ] && \
       grep -qE '^NoNewPrivs:[[:space:]]*1' /proc/self/status 2>/dev/null; then
      cat >&2 <<'MSG'

⚠️ 检测到当前终端运行在受限沙箱（bwrap）中：sg/sudo 都会被沙箱拒绝。
   请在本机真实终端（桌面 Terminal 或 SSH 登录的 shell）中运行本脚本；
   若真实终端里也提示 permission denied，请执行：
       sudo ./scripts/fix-docker-permission.sh
   然后重新登录（或 newgrp docker）再运行。
MSG
      exit 1
    fi

    cat >&2 <<'MSG'

请任选其一修复：
  1. 临时在当前终端生效：
       newgrp docker
     （如果提示需要密码，说明当前用户不在 docker 组，请先执行第 2 步）
  2. 永久修复（需要 sudo 密码，执行后重新登录或执行 newgrp docker）：
       sudo ./scripts/fix-docker-permission.sh
  3. 仅调试本脚本（临时用 sudo 运行）：
       sudo -E PASSWORD=test USERNAME=admin ./scripts/docker-debug.sh
MSG
    exit 1
  fi

  echo "无法连接 Docker 守护进程：" >&2
  printf '%s\n' "$err" >&2
  echo "可尝试：sudo systemctl start docker" >&2
  exit 1
}

ensure_docker "$@"

COOKIE_JAR="$(mktemp)"
trap 'rm -f "$COOKIE_JAR"' EXIT

echo "==> 构建镜像 ${IMAGE}（构建阶段会内联 NEXT_PUBLIC_STORAGE_TYPE=kvrocks）"
docker build -t "$IMAGE" .

echo "==> 启动容器 ${CONTAINER}"
docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker run -d --name "$CONTAINER" \
  -p "127.0.0.1:${PORT}:3000" \
  -e "USERNAME=${USERNAME}" \
  -e "PASSWORD=${PASSWORD}" \
  -v "${VOLUME}:/app/data/kvrocks" \
  "$IMAGE" >/dev/null

echo "==> 等待服务就绪"
for _ in $(seq 1 60); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "${BASE}/login" || true)"
  if [ "$code" = "200" ]; then
    break
  fi
  sleep 2
done

echo "==> 容器内构建产物中的存储类型（应为 kvrocks）"
docker exec "$CONTAINER" sh -c \
  "grep -rho 'StorageType:\"[a-z]*\"' .next/server | sort -u" || true

echo "==> 登录"
login_code="$(curl -s -o /dev/null -w '%{http_code}' -c "$COOKIE_JAR" \
  -X POST "${BASE}/api/login" -H 'Content-Type: application/json' \
  -d "{\"username\":\"${USERNAME}\",\"password\":\"${PASSWORD}\"}")"
echo "login -> ${login_code}"

echo "==> 关键接口检查（登录态）"
for path in / /douban /search /warning \
  "/api/douban/recommends?kind=movie&limit=20&start=0" \
  "/api/douban/recommends?kind=tv&limit=20&start=0" \
  "/api/cache?key=debug-check" \
  "/api/sources"; do
  code="$(curl -s -o /dev/null -w '%{http_code}' -b "$COOKIE_JAR" "${BASE}${path}")"
  echo "${path} -> ${code}"
done

echo "==> 最近日志"
docker logs --tail=80 "$CONTAINER"

cat <<INFO

调试完成后可执行：
  docker logs -f ${CONTAINER}    # 查看日志
  docker exec -it ${CONTAINER} sh
  docker rm -f ${CONTAINER}      # 删除容器（数据卷保留）
INFO
