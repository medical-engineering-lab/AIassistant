"""生成「空库」本地部署包：复制当前系统 + 清空所有业务数据，打包为 zip。

用法：venv python deploy/make_clean_package.py
产物：E:\\workerbuddy\\question-bank-空库-YYYYMMDD.zip

清空范围：课程 / 章节 / 知识点 / 试题 / 试卷 / 课表 / 周历 / 教案 / AI 模型配置 /
         导入与生成日志 / 审计日志，全部为空；仅保留管理员账号 admin / admin123。
"""
import datetime as _dt
import os
import shutil
import sqlite3
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAMP = _dt.datetime.now().strftime("%Y%m%d_%H%M%S")
# 用带时间戳的临时目录，避免触发本机的「批量删除保护」（rmtree 会被拦截）
STAGE_PARENT = os.path.join(os.path.dirname(ROOT), f"_qb_clean_pkg_{STAMP}")
DEST = os.path.join(STAGE_PARENT, os.path.basename(ROOT))
STAGE_DATA = os.path.join(DEST, "backend", "data")
STAGE_DB = os.path.join(STAGE_DATA, "app.db")

IGNORE_DIRS = {
    "node_modules", ".git", "__pycache__", ".workbuddy",
    "_site", "_download", "_package", ".pytest_cache", ".mypy_cache", "_qb_clean_pkg",
}


def _ignore(dirpath: str, names: list[str]) -> set[str]:
    rel = os.path.relpath(dirpath, ROOT).replace("\\", "/")
    rel = "" if rel == "." else rel
    out: set[str] = set()
    for n in names:
        if n in IGNORE_DIRS or n.startswith("_shots") or n.endswith(".egg-info"):
            out.add(n)
            continue
        if n.endswith((".pyc", ".log")) or n.endswith(".bak") or ".bak-" in n:
            out.add(n)
            continue
        # 数据目录整体不复制，稍后新建空库
        if rel == "backend" and n == "data":
            out.add(n)
            continue
        # 含真实试题的样例文件
        if rel == "frontend" and n == "samples":
            out.add(n)
            continue
        # 含真实界面截图/统计的介绍文档
        if rel == "docs" and n in {"功能介绍.docx", "功能介绍.html", "screenshots"}:
            out.add(n)
            continue
        # 临时调试文件
        if rel in ("backend", "backend/scripts") and n.startswith("_") and n.endswith(".txt"):
            out.add(n)
            continue
        if n == ".env":
            out.add(n)
            continue
        # 开发期的测试 / 界面验证脚本：引用了本机临时路径，交付包不需要
        if rel == "backend/scripts" and (
            n.startswith(("test_", "verify_", "diag_", "smoke_", "shots_"))
            or n in {"compare_paper_format.py", "make_intro_docx.py"}
        ):
            out.add(n)
            continue
        # 前端开发临时脚本
        if rel == "frontend/.tmp":
            out.add(n)
            continue
    return out


CLEAN_BAT = """@echo off
chcp 65001 >nul
cd /d "%~dp0backend"

where python >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Python，请先安装 Python 3.9+（安装时勾选 Add Python to PATH）
  pause
  exit /b 1
)

echo [准备] 检查并安装依赖...
python -m pip install -r requirements.txt

echo [启动] http://127.0.0.1:8000   （账号 admin / admin123）
python run.py
pause
"""

GUIDE = """AI助教（个人版）· 空库版
=========================

一、这是什么
  这是「AI助教（个人版）」的完整程序副本，已清空所有业务数据：
  课程 / 章节 / 知识点 / 试题 / 试卷 / 课表 / 周历 / 教案 / AI 模型配置 均为空。
  首次登录后就是一个干净的系统，题库等内容需要你自行导入。

二、启动
  1) 安装 Python 3.9+（Windows 安装时勾选 Add Python to PATH）
  2) 双击「启动系统.bat」——会自动安装依赖并启动
     或命令行：cd backend && python run.py
  3) 浏览器打开 http://127.0.0.1:8000

  默认账号：admin
  默认密码：admin123
  （首次启动会自动创建该管理员账号，系统内无其它数据）

三、导入数据
  · 题库：登录后「题库导入」上传题库 Excel
  · 课表：「课程表」页点「下载课表模板」，填好后「上传课表 Excel」
  · 周历：「教学周历」下载模板填写后上传（支持 Excel / Word）
  · 教案：「教案管理」上传教案压缩包，或课次详情里单份上传

四、目录说明
  backend/app       后端程序（FastAPI + SQLite）
  backend/data      数据目录（app.db 为空库；pdf/docx 为教案生成目录）
  frontend/dist     已构建好的前端（后端直接托管，无需 npm build）
  deploy/           服务器 / Docker 部署脚本
  docs/             文档

五、常见问题
  · 端口 8000 被占用：python run.py --port 8001
  · 想彻底重来：删除 backend/data/app.db 后重启，会重新生成空库（仅管理员账号）
  · AI 出题：首次使用需在「AI 模型设置」里填自己的模型 API Key
"""


def build_empty_db() -> None:
    os.makedirs(STAGE_DATA, exist_ok=True)
    for sub in ("pdf", "docx", "import", "uploads"):
        os.makedirs(os.path.join(STAGE_DATA, sub), exist_ok=True)
    code = (
        "import sys; sys.path.insert(0, '.')\n"
        "from app import db\n"
        "from app.seed import seed_if_empty\n"
        "db.init_db()\n"
        "seed_if_empty()\n"
        "print('[db] users =', db.get('SELECT COUNT(*) n FROM users')['n'])\n"
    )
    env = os.environ.copy()
    env["QB_DATA_DIR"] = STAGE_DATA
    env["QB_DB_PATH"] = STAGE_DB
    subprocess.run([sys.executable, "-c", code], cwd=os.path.join(DEST, "backend"),
                   env=env, check=True)


def verify_db() -> None:
    con = sqlite3.connect(STAGE_DB)
    try:
        tables = [r[0] for r in con.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
        print("[check] 空库各表行数：")
        bad = []
        for t in tables:
            n = con.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]
            print(f"   {t}: {n}")
            if n and t != "users":
                bad.append((t, n))
        users = con.execute("SELECT username, role FROM users").fetchall()
        print("[check] 保留账号：", users)
        if bad:
            raise SystemExit(f"[error] 这些表仍有数据：{bad}")
    finally:
        con.close()


def make_zip(zip_path: str) -> None:
    # ZipFile "w" 会直接截断覆盖，无需 os.remove（避免触碰批量删除保护）
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        # 空目录也要进包（os.walk 只会遍历到文件）
        for sub in ("pdf", "docx", "import", "uploads"):
            d = os.path.join(STAGE_DATA, sub)
            if os.path.isdir(d):
                zf.write(d, os.path.relpath(d, os.path.dirname(DEST)) + "/")
        for root, dirs, files in os.walk(DEST):
            dirs[:] = [d for d in dirs if d not in ("__pycache__",)]
            for f in files:
                full = os.path.join(root, f)
                arc = os.path.relpath(full, os.path.dirname(DEST))
                zf.write(full, arc)


def main() -> None:
    os.makedirs(STAGE_PARENT, exist_ok=True)

    print("[1/5] 复制项目到临时目录 …")
    shutil.copytree(ROOT, DEST, ignore=_ignore)

    print("[2/5] 生成空库 …")
    build_empty_db()

    print("[3/5] 校验空库 …")
    verify_db()

    print("[4/5] 改写启动脚本 / 写使用说明 …")
    with open(os.path.join(DEST, "启动系统.bat"), "w", encoding="utf-8", newline="\r\n") as f:
        f.write(CLEAN_BAT)
    with open(os.path.join(DEST, "使用说明.txt"), "w", encoding="utf-8", newline="\r\n") as f:
        f.write(GUIDE)

    stamp = _dt.date.today().strftime("%Y%m%d")
    zip_path = os.path.join(os.path.dirname(ROOT), f"question-bank-空库-{stamp}.zip")
    print("[5/5] 打包 …")
    make_zip(zip_path)

    size = os.path.getsize(zip_path) / 1048576
    with zipfile.ZipFile(zip_path) as zf:
        n = len(zf.namelist())
    print(f"\n完成：{zip_path}")
    print(f"       {n} 个文件，{size:.1f} MB")


if __name__ == "__main__":
    main()
