#!/usr/bin/env bash
#
# 修复本机普通用户访问 Docker 的权限问题（需要 root，请用 sudo 运行）。
#
# 用法：
#   sudo ./scripts/fix-docker-permission.sh
#
# 执行内容：
#   1. 确保存在 docker 组，并把当前调用用户加入 docker 组；
#   2. 修正 /var/run/docker.sock 的所有者与权限（root:docker 0660）；
#   3. 在 SELinux 系统上尝试恢复 socket 的默认上下文。
#
set -euo pipefail

if [ "${EUID:-$(id -u)}" -ne 0 ]; then
  echo "请使用 sudo 运行：sudo $0" >&2
  exit 1
fi

# 使用 sudo 时的原始用户，而不是 root
TARGET_USER="${SUDO_USER:-${USER:-root}}"
if [ "$TARGET_USER" = "root" ]; then
  echo "警告：未检测到普通用户（SUDO_USER 为空），将只修复 socket 权限。" >&2
fi

if ! getent group docker >/dev/null 2>&1; then
  echo "==> 创建 docker 组"
  groupadd -r docker
fi

if [ "$TARGET_USER" != "root" ]; then
  echo "==> 将用户 ${TARGET_USER} 加入 docker 组"
  usermod -aG docker "$TARGET_USER"
fi

if [ -S /var/run/docker.sock ]; then
  echo "==> 修复 /var/run/docker.sock 权限为 root:docker 0660"
  chown root:docker /var/run/docker.sock
  chmod 0660 /var/run/docker.sock
else
  echo "==> 未发现 /var/run/docker.sock，尝试启动 docker.socket"
  systemctl start docker.socket 2>/dev/null || true
  if [ -S /var/run/docker.sock ]; then
    chown root:docker /var/run/docker.sock
    chmod 0660 /var/run/docker.sock
  else
    echo "⚠️ 仍未找到 /var/run/docker.sock，请确认 Docker 已安装并启动：systemctl status docker" >&2
  fi
fi

if command -v restorecon >/dev/null 2>&1; then
  echo "==> 恢复 SELinux socket 上下文（如已启用）"
  restorecon -v /var/run/docker.sock >/dev/null 2>&1 || true
fi

echo
echo "✅ 完成。请执行以下操作之一使组权限生效："
echo "   - 重新登录当前桌面会话/SSH；或"
echo "   - 在当前终端执行：newgrp docker"
echo "然后验证：docker ps"
echo
echo "如果仍提示 permission denied，请检查："
echo "   systemctl cat docker.socket   # SocketGroup 应为 docker"
echo "   ls -lZ /var/run/docker.sock   # 所有者为 root:docker，权限 0660"
