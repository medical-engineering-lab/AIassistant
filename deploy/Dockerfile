# ---------- AI 题库管理系统（个人版）· 服务器部署镜像 ----------
# 构建（在项目根目录 question-bank/ 下执行）：
#   docker build -f deploy/Dockerfile -t ai-question-bank:2.0 .
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DEBIAN_FRONTEND=noninteractive \
    TZ=Asia/Shanghai \
    QB_DEPLOY_MODE=server \
    QB_DATA_DIR=/app/backend/data \
    QB_FRONTEND_DIST=/app/frontend/dist

# LibreOffice Writer（docx → PDF、.doc → .docx）+ 中文字体
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        libreoffice-writer \
        fonts-wqy-zenhei \
        fonts-wqy-microhei \
        fontconfig \
        tzdata \
    && fc-cache -f >/dev/null 2>&1 || true \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 依赖优先安装，代码变更时可复用缓存
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -i https://pypi.tuna.tsinghua.edu.cn/simple -r /app/backend/requirements.txt

COPY backend /app/backend
COPY frontend/dist /app/frontend/dist

# 数据与教案文件（容器卷会覆盖该目录）
VOLUME ["/app/backend/data"]

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4).status==200 else 1)"

CMD ["python", "backend/run.py", "--host", "0.0.0.0", "--port", "8000"]
