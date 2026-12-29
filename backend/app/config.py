"""全局配置：从环境变量 / .env 读取。"""
import os

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.getenv("QB_DATA_DIR", os.path.join(BASE_DIR, "data"))
DB_PATH = os.getenv("QB_DB_PATH", os.path.join(DATA_DIR, "app.db"))
FRONTEND_DIST = os.getenv("QB_FRONTEND_DIST", os.path.join(os.path.dirname(BASE_DIR), "frontend", "dist"))

# 部署模式：local = 单机个人版（可浏览本机目录）；server = 服务器/公网部署（目录浏览受限，改用上传）
DEPLOY_MODE = os.getenv("QB_DEPLOY_MODE", "local").strip().lower()
IS_SERVER = DEPLOY_MODE == "server"

# 服务器模式下允许浏览的根目录（多个用路径分隔符分隔：Linux ':'、Windows ';'）
FS_ROOTS = [p for p in os.getenv("QB_FS_ROOTS", "").split(os.pathsep) if p.strip()]

JWT_SECRET = os.getenv("JWT_SECRET", "question-bank-local-secret-key-please-change-2026")
JWT_EXPIRE_DAYS = int(os.getenv("JWT_EXPIRE_DAYS", "7"))

# 大模型（OpenAI 兼容接口，可选；未配置时 AI 出题自动降级为演示生成）
LLM_PROVIDER = os.getenv("LLM_PROVIDER", "deepseek").lower()
LLM_API_KEY = os.getenv("OPENAI_API_KEY") if LLM_PROVIDER == "openai" else os.getenv("DEEPSEEK_API_KEY")
LLM_BASE_URL = (
    os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1")
    if LLM_PROVIDER == "openai"
    else os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1")
)
LLM_MODEL = (
    os.getenv("OPENAI_MODEL", "gpt-4o-mini")
    if LLM_PROVIDER == "openai"
    else os.getenv("DEEPSEEK_MODEL", "deepseek-chat")
)


def llm_env_config() -> dict:
    """运行时读取服务端默认模型配置。

    .env 是在 config 模块导入之后才加载的，因此这里按需重新读取 os.environ，
    而不是复用模块级常量，避免 .env 中的 Key 不生效。
    """
    provider = os.getenv("LLM_PROVIDER", "deepseek").lower()
    if provider == "openai":
        api_key = os.getenv("OPENAI_API_KEY", "")
        base_url = os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1")
        model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
    else:
        api_key = os.getenv("DEEPSEEK_API_KEY", "")
        base_url = os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1")
        model = os.getenv("DEEPSEEK_MODEL", "deepseek-chat")
    return {"provider": provider, "api_key": api_key, "base_url": base_url.rstrip("/"), "model": model}


def load_dotenv(path: str | None = None) -> None:
    """极简 .env 解析，避免额外依赖。"""
    p = path or os.path.join(BASE_DIR, ".env")
    if not os.path.exists(p):
        return
    with open(p, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
