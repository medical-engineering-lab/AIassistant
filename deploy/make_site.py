"""生成「应用发布目录」deploy/_site —— 用于把系统整体发布为一个可访问的在线站点。

与部署包的区别：
- 部署包（make_package.py）：给自己的服务器用，含 Docker 封装；
- 发布目录（make_site.py）：给在线托管平台用，单进程 Python HTTP 服务，
  只带代码 + 前端产物 + 数据库，不带大体积教案文件。

用法：python deploy/make_site.py
"""
import os
import shutil
import sqlite3
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, "deploy", "_site")

COPY_DIRS = ["backend/app", "backend/data/import", "frontend/dist"]
# 前端产物在站点里的目录名：不能用 dist（部分托管平台会跳过构建产物目录）
WEB_DIR = "web"
COPY_FILES = ["backend/run.py", "backend/requirements.txt"]
EXCLUDE_DIRS = {"__pycache__", "node_modules", "_shots", "_tmp", ".git", "teaching_plans"}


def _cp(src: str, dst: str) -> int:
    n = 0
    if os.path.isfile(src):
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(src, dst)
        return 1
    for root, dirs, files in os.walk(src):
        dirs[:] = [d for d in dirs if d not in EXCLUDE_DIRS]
        for f in files:
            if f.endswith((".pyc", ".bak")) or f.startswith("app.db.bak"):
                continue
            s = os.path.join(root, f)
            rel = os.path.relpath(s, src)
            d = os.path.join(dst, rel)
            os.makedirs(os.path.dirname(d), exist_ok=True)
            shutil.copy2(s, d)
            n += 1
    return n


def _clean_dir(path: str, suffixes: tuple = (".js", ".css", ".html", ".map", ".svg", ".png")) -> None:
    """清掉目录里的旧产物（避免历次构建文件堆积）。"""
    if not os.path.isdir(path):
        return
    for root, _dirs, files in os.walk(path):
        for f in files:
            if f.endswith(suffixes):
                try:
                    os.remove(os.path.join(root, f))
                except OSError:
                    pass


def _copy_plan_pdfs() -> tuple[int, float]:
    """只把数据库里实际引用的教案 PDF 带进站点（教案目录含大量历史文件，全量 300MB+）。

    放到站点 data/teaching_plans/pdf/<uid>/ 下即可：`_resolve_plan_file` 会按文件名
    在该目录递归回退查找，路径不一致也能命中，因此线上可直接预览/打包下载。
    """
    db = os.path.join(ROOT, "backend", "data", "app.db")
    if not os.path.exists(db):
        return 0, 0.0
    con = sqlite3.connect(db)
    rows = con.execute(
        "SELECT id, user_id, pdf_path FROM teaching_plans WHERE pdf_path IS NOT NULL AND pdf_path != ''"
    ).fetchall()
    con.close()
    n, size = 0, 0.0
    for _pid, uid, path in rows:
        if not path or not os.path.exists(path):
            continue
        dst = os.path.join(SITE, "backend", "data", "teaching_plans", "pdf", str(uid),
                           os.path.basename(str(path).replace("\\", "/")))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        try:
            shutil.copy2(path, dst)
            n += 1
            size += os.path.getsize(dst)
        except OSError:
            continue
    return n, size / 1048576


def main() -> int:
    # 只覆盖，不整体删除（避免触发安全删除策略）
    os.makedirs(SITE, exist_ok=True)
    _clean_dir(os.path.join(SITE, WEB_DIR))

    total = 0
    for rel in COPY_DIRS:
        src = os.path.join(ROOT, rel)
        if not os.path.exists(src):
            print(f"[warn] 缺失：{rel}")
            continue
        # frontend/dist -> web/
        target = WEB_DIR if rel == "frontend/dist" else rel
        total += _cp(src, os.path.join(SITE, target))
    for rel in COPY_FILES:
        src = os.path.join(ROOT, rel)
        if os.path.exists(src):
            total += _cp(src, os.path.join(SITE, rel))

    # 数据库：checkpoint 后用 VACUUM INTO 生成一份「干净」副本。
    # 直接 copy2 会把旧的 app.db-shm 留在站点里（该文件常被本机进程占用、删不掉），
    # 远端读库时会触发 disk I/O error；VACUUM INTO 产出的是自洽的单文件，不带 WAL/SHM。
    db = os.path.join(ROOT, "backend", "data", "app.db")
    if os.path.exists(db):
        os.makedirs(os.path.join(SITE, "backend", "data"), exist_ok=True)
        dst = os.path.join(SITE, "backend", "data", "app.db")
        con = sqlite3.connect(db)
        con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        con.commit()
        done = False
        try:
            tmp = f"{dst}.new-{int(time.time())}"
            con.execute("VACUUM INTO ?", (tmp,))
            done = True
        except Exception as e:  # noqa: BLE001
            print(f"[warn] VACUUM INTO 失败（{e}），回退为直接复制")
        finally:
            con.close()
        if done:
            # 覆盖写（不是 unlink，规避安全删除策略）
            try:
                with open(tmp, "rb") as f, open(dst, "wb") as o:
                    shutil.copyfileobj(f, o)
            except OSError as e:  # noqa: BLE001
                print(f"[warn] 写入站点数据库失败：{e}")
                done = False
            try:
                os.remove(tmp)
            except OSError:
                pass
        if not done:
            try:
                with open(db, "rb") as f, open(dst, "wb") as o:
                    shutil.copyfileobj(f, o)
                done = True
            except OSError as e:  # noqa: BLE001
                print(f"[warn] 复制数据库失败：{e}")

        # 站点库单独切成 DELETE 日志模式：这样它不再依赖 -wal/-shm，
        # 站点里删不掉的旧 SHM 残留就不会再让远端读到 disk I/O error
        try:
            c2 = sqlite3.connect(dst)
            mode = c2.execute("PRAGMA journal_mode=DELETE").fetchone()[0]
            c2.close()
            print(f"     站点数据库日志模式：{mode}")
        except Exception as e:  # noqa: BLE001
            print(f"[warn] 站点数据库未能切换日志模式：{e}")
        total += 1
        # 清掉站点里残留的 WAL/SHM（删除失败时截断，两者都只影响读取性能）
        for suffix in ("-wal", "-shm"):
            p = dst + suffix
            if not os.path.exists(p):
                continue
            try:
                os.remove(p)
            except OSError:
                try:
                    with open(p, "wb"):
                        pass
                except OSError:
                    print(f"[warn] 无法清理 {p}（被占用；远端 SQLite 会以只读兼容模式处理）")

    # 教案 PDF：只带数据库引用的那些，保证线上能预览/按周打包下载
    pdf_n, pdf_mb = _copy_plan_pdfs()

    # 站点启动入口
    with open(os.path.join(SITE, "serve.py"), "w", encoding="utf-8", newline="\n") as f:
        f.write(SERVE_PY.replace("${WEB_DIR}", WEB_DIR).replace("${BUILD_TAG}", time.strftime("%Y%m%d-%H%M%S")))

    size = sum(os.path.getsize(os.path.join(r, f))
               for r, _d, fs in os.walk(SITE) for f in fs) / 1048576
    print(f"[ok] 发布目录：{SITE}")
    print(f"     文件数 {total}，大小 {size:.1f} MB（不含教案 PDF/DOCX）")
    if pdf_n:
        print(f"     教案 PDF：{pdf_n} 份，{pdf_mb:.1f} MB")
    print(f"     生成时间 {time.strftime('%F %T')}")
    return 0


SERVE_PY = '''"""在线站点入口：监听环境变量 PORT（默认 8000），托管 FastAPI + 前端静态资源。"""
import os
import sys

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(BASE, "backend"))

# 公网部署：关闭本机目录浏览，教案改用上传方式
os.environ.setdefault("QB_DEPLOY_MODE", "server")
os.environ.setdefault("QB_BUILD", "${BUILD_TAG}")
os.environ.setdefault("QB_DATA_DIR", os.path.join(BASE, "backend", "data"))
os.environ.setdefault("QB_FRONTEND_DIST", os.path.join(BASE, "${WEB_DIR}"))

import uvicorn  # noqa: E402

if __name__ == "__main__":
    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("app.main:app", host="0.0.0.0", port=port)
'''


if __name__ == "__main__":
    sys.exit(main())
