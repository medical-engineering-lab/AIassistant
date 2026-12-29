#!/usr/bin/env bash
# 给已部署的系统绑定域名（在现有 nginx 上加一个独立 server 块，不影响原有站点）
# 用法：bash deploy/setup_domain.sh 你的域名
set -euo pipefail

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  echo "用法：bash deploy/setup_domain.sh 你的域名"
  exit 1
fi
PORT="${QB_PORT:-18080}"

command -v nginx >/dev/null 2>&1 || { echo "未检测到 nginx，请先安装：apt-get install -y nginx"; exit 1; }

CONF="/etc/nginx/conf.d/question-bank.conf"
cat > "$CONF" <<NGINX
server {
    listen 80;
    server_name ${DOMAIN} www.${DOMAIN};

    client_max_body_size 120m;   # 教案 ZIP 上传

    location / {
        proxy_pass http://127.0.0.1:${PORT};
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
    }
}
NGINX

nginx -t && (systemctl reload nginx 2>/dev/null || nginx -s reload)

IP="$(curl -fsS -4 ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}')"
echo
echo "=========================================================="
echo " 域名配置已写入：${CONF}"
echo " 请确认 DNS：${DOMAIN} 与 www.${DOMAIN} 的 A 记录指向 ${IP}"
echo " 生效后访问：http://${DOMAIN}"
echo " 注意：大陆服务器使用 80/443 需完成 ICP 备案，未备案会被拦截"
echo "=========================================================="
