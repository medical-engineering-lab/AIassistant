"""生成本地/服务器部署包：question-bank-deploy.tar.gz

用法：
    python deploy/make_package.py             # 完整包（含数据库 + 已生成的教案文件）
    python deploy/make_package.py --slim      # 精简包（不含教案文件，部署后再上传导入）

产物：deploy/_package/question-bank-deploy.tar.gz
"""
import argparse
import os
import shutil
import sqlite3
import sys
import tarfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "deploy", "_package")

# 需要打包的目录（相对项目根）
INCLUDE_DIRS = ["backend/app", "backend/scripts", "backend/data", "frontend/dist", "deploy"]
INCLUDE_FILES = ["backend/run.py", "backend/requirements.txt", "README.md"]
EXCLUDE_DIRS = {"__pycache__", "node_modules", "_shots", "_tmp", ".git", "_package", "_download", "_site"}
EXCLUDE_SUFFIX = (".pyc", ".bak", ".log")


def make_exclude(code_only: bool):
    def _keep(rel: str) -> bool:
        rel = rel.replace("\\", "/")
        parts = rel.split("/")
        if any(p in EXCLUDE_DIRS or p.startswith("_shots") or p.endswith(".egg-info") for p in parts):
            return False
        if code_only and parts[:2] == ["backend", "data"]:
            # 只保留题库 Excel（data/import），不打包数据库与教案文件
            if len(parts) < 4 or parts[2] != "import":
                return False
        if parts[0] == "backend" and len(parts) > 1 and parts[1] == "data":
            tail = parts[-1]
            if tail.startswith("app.db.bak"):
                return False
            # 数据库本体在下面单独打包（保证用的是 checkpoint 之后的那一份）；
            # -wal / -shm 绝不能带：残留文件会让部署后的 SQLite 报 disk I/O error
            if tail.startswith("app.db"):
                return False
        return not rel.endswith(EXCLUDE_SUFFIX)
    return _keep


def _checkpoint_db(db_path: str) -> None:
    """把 WAL 合并进主库，避免上传后丢数据。"""
    if not os.path.exists(db_path):
        print(f"[warn] 数据库不存在：{db_path}")
        return
    con = sqlite3.connect(db_path)
    try:
        con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        con.commit()
    finally:
        con.close()
    print(f"[ok] 数据库已 checkpoint：{db_path}（{os.path.getsize(db_path)/1048576:.1f} MB）")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--slim", action="store_true", help="不打包教案文件（PDF/DOCX）")
    ap.add_argument("--code-only", action="store_true",
                    help="只打包代码 + 题库 Excel，不含数据库与教案文件（适合经公网链接下载）")
    args = ap.parse_args()

    os.makedirs(OUT_DIR, exist_ok=True)
    db = os.path.join(ROOT, "backend", "data", "app.db")
    if args.code_only:
        print("[info] code-only：不包含数据库与教案文件")
    else:
        _checkpoint_db(db)

    suffix = "code" if args.code_only else ("slim" if args.slim else "full")
    tar_path = os.path.join(OUT_DIR, f"question-bank-deploy-{suffix}.tar.gz")
    if os.path.exists(tar_path):
        os.remove(tar_path)

    keep = make_exclude(args.code_only)
    name = f"question-bank-{time.strftime('%Y%m%d-%H%M%S')}"
    count = 0
    with tarfile.open(tar_path, "w:gz") as tar:
        for rel in INCLUDE_DIRS:
            src = os.path.join(ROOT, rel)
            if not os.path.isdir(src):
                print(f"[warn] 目录缺失，跳过：{rel}")
                continue
            for root, dirs, files in os.walk(src):
                dirs[:] = [d for d in dirs if d not in EXCLUDE_DIRS]
                if args.slim and os.path.basename(root) == "teaching_plans":
                    dirs[:] = []
                    files = []
                for f in files:
                    full = os.path.join(root, f)
                    rel_path = os.path.relpath(full, ROOT).replace("\\", "/")
                    if not keep(rel_path):
                        continue
                    tar.add(full, arcname=f"{name}/{rel_path}", recursive=False)
                    count += 1
        # 数据库单独加（code-only 时不加）
        if not args.code_only and os.path.exists(db):
            tar.add(db, arcname=f"{name}/backend/data/app.db")
            count += 1
        for rel in INCLUDE_FILES:
            full = os.path.join(ROOT, rel)
            if os.path.exists(full):
                tar.add(full, arcname=f"{name}/{rel}")
                count += 1

    size = os.path.getsize(tar_path) / 1048576
    print(f"[ok] 部署包：{tar_path}")
    print(f"     文件数 {count}，大小 {size:.1f} MB")
    if not args.slim and size > 300:
        print("[tip] 包较大，若上传慢可改用：python deploy/make_package.py --slim")


if __name__ == "__main__":
    sys.exit(main())
