"""AI 智能题库生成与管理系统 —— FastAPI + SQLite 后端入口。"""
import os
import traceback

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import DEPLOY_MODE, FRONTEND_DIST, load_dotenv
from .db import init_db
from .routers import (admin, ai, auth, courses, exam, fs, generate, imports, knowledge,
                      questions, schedules, stats, syllabus, teaching_plans)
from .seed import seed_if_empty

load_dotenv()

app = FastAPI(title="AI题库管理系统（个人版）", version="2.0.0", docs_url="/api/docs", openapi_url="/api/openapi.json")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup():
    init_db()
    seed_if_empty()


@app.middleware("http")
async def token_fallback(request: Request, call_next):
    """令牌兜底：托管网关会替换 Authorization、剥离自定义头。

    改用能透传的 Cookie(qb_token) / ?token= / X-Access-Token 取令牌，
    覆盖成标准 Authorization，保证依赖注入的登录校验正常工作。
    """
    headers = request.scope.get("headers") or []
    # 注意：托管网关会把 Authorization 换成它自己的令牌，并剥离自定义头，
    # 因此优先使用能透传的 Cookie / query；存在时一律覆盖 Authorization。
    token = (
        request.cookies.get("qb_token")
        or request.query_params.get("token")
        or request.headers.get("x-access-token")
        or ""
    )
    if token:
        request.scope["headers"] = [
            (k, v) for k, v in headers if k.lower() != b"authorization"
        ] + [(b"authorization", b"Bearer " + token.encode())]
        request.__dict__.pop("headers", None)
    return await call_next(request)


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):  # pragma: no cover
    traceback.print_exc()
    return JSONResponse(status_code=500, content={"error": "服务器内部错误", "detail": str(exc)})


if os.getenv("QB_DEBUG_ECHO") == "1":  # 排障用：查看网关转发后的请求头/参数
    @app.get("/api/_debug/echo")
    def _debug_echo(request: Request):
        hdrs = {}
        for k, v in request.headers.items():
            hdrs[k] = v[:28] + ("…" if len(v) > 28 else "")
        return {
            "headers": hdrs,
            "query": dict(request.query_params),
            "cookies": list(request.cookies.keys()),
            "path": request.url.path,
        }


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "service": "question-bank",
        "version": "2.0.0",
        # 前端据此切换教案导入方式：local=浏览本机目录；server=上传压缩包 + 服务器数据目录
        "deployMode": DEPLOY_MODE,
        "build": os.getenv("QB_BUILD", ""),
    }


for r in (auth.router, admin.router, ai.router, courses.router,
          knowledge.router, questions.router, generate.router,
          exam.router, stats.router, imports.router, schedules.router, syllabus.router,
          teaching_plans.router,
          teaching_plans.public_router, fs.router):
    app.include_router(r, prefix="/api")

# 单进程部署：后端直接托管前端静态资源（前端使用相对基址 /api）
if os.path.isdir(FRONTEND_DIST):
    app.mount("/assets", StaticFiles(directory=os.path.join(FRONTEND_DIST, "assets")), name="assets")

    # 部署包下载目录（可选）：把打包好的部署包放进去，即可通过 /download/xxx.bin 直接下载
    dl_dir = os.getenv("QB_DOWNLOAD_DIR") or os.path.join(FRONTEND_DIST, "download")
    if os.path.isdir(dl_dir):
        app.mount("/download", StaticFiles(directory=dl_dir), name="download")

    @app.get("/{full_path:path}")
    async def spa(full_path: str):
        # 避免静态回退吞掉未匹配的 API 路径（例如 /api/xxx 拼写错误应返回 404 JSON）
        if full_path == "api" or full_path.startswith("api/"):
            return JSONResponse({"error": "接口不存在"}, status_code=404)
        index = os.path.join(FRONTEND_DIST, "index.html")
        if os.path.exists(index):
            return FileResponse(index)
        return JSONResponse({"error": "前端未构建"}, status_code=404)
