#!/usr/bin/env bash
# 一键部署 / 更新 AI 题库管理系统（个人版）
# 用法：bash deploy/start.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
PORT="${QB_PORT:-18080}"

command -v docker >/dev/null 2>&1 || {
  echo "[1/4] 未检测到 Docker，开始安装…"
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update -qq
    apt-get install -y -qq docker.io docker-compose-plugin
  else
    curl -fsSL https://get.docker.com | sh
  fi
  systemctl enable --now docker >/dev/null 2>&1 || true
}

echo "[2/4] 构建镜像（首次较慢，含 LibreOffice）…"
if docker compose version >/dev/null 2>&1; then
  DC="docker compose"
else
  DC="docker-compose"
fi
$DC -f deploy/docker-compose.yml up -d --build

echo "[3/4] 等待服务就绪…"
for i in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 3
done

echo "[4/4] 初始化 / 校验题库（已有课程会自动跳过）…"
docker exec ai-question-bank python backend/scripts/import_xlsx.py 2>&1 | tail -6 || true

IP="$(curl -fsS -4 ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}')"
echo
echo "=========================================================="
echo " 部署完成"
echo " 访问地址：http://${IP}:${PORT}"
echo " 管理员账号：admin / admin123"
echo " 查看日志：docker logs -f ai-question-bank"
echo " 停止服务：docker compose -f deploy/docker-compose.yml down"
echo " 绑定域名：bash deploy/setup_domain.sh 你的域名"
echo "=========================================================="
