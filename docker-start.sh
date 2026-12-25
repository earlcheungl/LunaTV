#!/bin/bash

# Docker 启动脚本 - 同时启动 Kvrocks 和 Next.js

# 如果启用了 Kvrocks，启动 Kvrocks 服务
if [ "$KVROCKS_ENABLED" = "true" ]; then
  echo "🚀 Starting Kvrocks on port ${KVROCKS_PORT:-6666}..."

  # 创建数据目录
  mkdir -p ${KVROCKS_DIR:-/app/data/kvrocks}

  # 创建 Kvrocks 配置文件（只使用有效的配置项）
  cat > /tmp/kvrocks.conf << EOF
bind 0.0.0.0
port ${KVROCKS_PORT:-6666}
dir ${KVROCKS_DIR:-/app/data/kvrocks}
workers ${KVROCKS_WORKERS:-2}
maxclients ${KVROCKS_MAX_CLIENTS:-512}
# 默认 Kvrocks block cache 为 4096MB，低内存服务器上容易和 Node 争抢内存，这里收紧
rocksdb.block_cache_size ${KVROCKS_BLOCK_CACHE_MB:-256}
rocksdb.write_buffer_size ${KVROCKS_WRITE_BUFFER_MB:-32}
rocksdb.max_write_buffer_number ${KVROCKS_MAX_WRITE_BUFFERS:-2}
rocksdb.max_total_wal_size ${KVROCKS_MAX_TOTAL_WAL_MB:-256}
rocksdb.max_open_files ${KVROCKS_MAX_OPEN_FILES:-1024}
EOF

  # 使用配置文件启动 Kvrocks
  /usr/local/bin/kvrocks -c /tmp/kvrocks.conf &
  KVROCKS_PID=$!

  # 等待 Kvrocks 启动
  echo "⏳ Waiting for Kvrocks to start..."
  sleep 3

  # 检查 Kvrocks 是否在监听端口
  if netstat -tlnp 2>/dev/null | grep -q ":${KVROCKS_PORT:-6666}" || \
     ss -tlnp 2>/dev/null | grep -q ":${KVROCKS_PORT:-6666}"; then
    echo "✅ Kvrocks started successfully"
  else
    echo "⚠️ Kvrocks port check failed, but process may still be running"
  fi

  # 设置默认存储类型为 kvrocks（如果没有设置）
  if [ -z "$NEXT_PUBLIC_STORAGE_TYPE" ]; then
    export NEXT_PUBLIC_STORAGE_TYPE=kvrocks
  fi

  # 设置 Kvrocks URL（始终设置，覆盖 .env 文件）
  export KVROCKS_URL=redis://localhost:${KVROCKS_PORT:-6666}
  export REDIS_URL=redis://localhost:${KVROCKS_PORT:-6666}
fi

# 限制 Node 堆内存，避免低内存服务器上 Node 与 Kvrocks 互相抢内存
if [ -z "${NODE_OPTIONS:-}" ]; then
  export NODE_OPTIONS="--max-old-space-size=${NODE_HEAP_MB:-512}"
fi

# 启动 Next.js 应用
echo "🚀 Starting Next.js application..."
exec node start.js
