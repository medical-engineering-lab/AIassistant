# 服务器部署（Docker）

与服务器已有系统（nginx 80、Tomcat 8080 等）**互不干扰**：

- 独立端口：宿主 `18080`（可在 `deploy/.env` 里改 `QB_PORT`），容器内固定 8000
- 独立容器：`ai-question-bank`
- 独立镜像：`ai-question-bank:2.0`
- 独立数据目录：`backend/data`（bind mount，重建容器不丢数据）
- 不改动任何已有的 nginx / Tomcat 配置

## 一、上传

**方式 A：scp 上传（本地有部署包时）**

```bash
scp deploy/_package/question-bank-deploy.tar.gz root@<SERVER_IP>:/opt/
```

**方式 B：服务器直接拉取（部署机无法直连 SSH 时用）**

在服务器控制台 WebShell 里粘贴一条命令即可，无需任何本地上传：

```bash
curl -fsSL <DEPLOY_PACKAGE_URL> -o /tmp/qb.tgz \
  && mkdir -p /opt/question-bank \
  && tar xzf /tmp/qb.tgz -C /opt/question-bank --strip-components=1 \
  && cd /opt/question-bank \
  && bash deploy/start.sh
```

> 该包含程序 + 前端 + 数据库（含默认管理员账号），解压即用；请按实际情况导入自己的课程与题库，并尽快修改默认密码。
> 精简包（slim）不含教案 PDF/DOCX，部署后在「课程表」页重新上传即可。
> 若需要连历史教案 PDF 一起迁移，改用完整包 `question-bank-deploy-full.tar.gz`（scp 上传方式）。

## 二、部署

```bash
ssh root@<SERVER_IP>
mkdir -p /opt && cd /opt
tar -xzf question-bank-deploy.tar.gz        # 解压出 question-bank-YYYYmmdd-HHMMSS/
cd question-bank-*                          # 或改名为 question-bank
bash deploy/start.sh                        # 自动装 Docker → 构建镜像 → 启动
```

启动完成后访问：`http://<SERVER_IP>:18080`
管理员账号：`admin` / `admin123`

> 首次构建约 5–10 分钟（需下载 LibreOffice + Python 依赖）。

## 三、常用命令

```bash
docker logs -f ai-question-bank                              # 看日志（或 bash deploy/logs.sh）
docker compose -f deploy/docker-compose.yml restart           # 重启
docker compose -f deploy/docker-compose.yml down              # 停止（数据保留）
bash deploy/start.sh                                          # 更新代码后重新构建并启动
```

## 四、安全组 / 防火墙

需要在腾讯云控制台 → 防火墙（安全组）放行 **18080** 端口（TCP）。
若只想本机/内网访问，可不放行，用 SSH 端口转发：`ssh -L 18080:127.0.0.1:18080 root@服务器`。

## 五、绑定域名

```bash
bash deploy/setup_domain.sh 你的域名      # 在现有 nginx 上加独立 server 块，不影响原站点
```

- 需先把域名的 A 记录指向本机公网 IP（`@` 与 `www` 各一条）。
- 服务器地域为**香港**时无需 ICP 备案即可使用 80/443；大陆地域需先备案。
- 只加 `server_name` 精确匹配的 server 块，不会抢占原有站点的 default_server。
- 想上 HTTPS：可运行 `certbot --nginx -d 你的域名` 申请免费证书（服务器地域与备案要求按实际情况确认）。

## 六、服务器模式与个人版的差异

| 能力 | 个人版（local，Windows 本机） | 服务器版（server，Docker） |
|---|---|---|
| 教案导入 | 浏览本机文件夹导入 | 上传 ZIP 压缩包（后端 `/api/fs/*` 目录浏览已禁用） |
| docx → PDF | Word COM（Windows） | LibreOffice（镜像内已装 + 中文字体） |
| .doc → .docx | Word COM | LibreOffice |
| 数据位置 | `backend/data` | 同上（bind mount 到容器） |

环境变量 `QB_DEPLOY_MODE=server` 控制；前端会读取 `/api/health` 自动切换导入界面。

## 七、数据备份

```bash
cp -r /opt/question-bank/backend/data /opt/qb-backup-$(date +%F)
```

数据库是单个 SQLite 文件 `backend/data/app.db`，复制即备份。
