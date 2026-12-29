"""命令行批量导入本地题库 xlsx。

用法：
    python scripts/import_xlsx.py                       # 导入默认 3 门课程
    python scripts/import_xlsx.py <文件1> <文件2> ...    # 导入指定文件
    python scripts/import_xlsx.py --replace <文件>       # 同名课程先清空再导入

课程名优先取文件名中的《》内容，可用 "文件路径=课程名" 覆盖。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import db  # noqa: E402
from app.auth import hash_password  # noqa: E402
from app.importer import import_rows, parse_workbook  # noqa: E402
from app.seed import ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_USERNAME  # noqa: E402

import glob

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECT_ROOT = os.path.dirname(BACKEND_DIR)
WORKSPACE = os.path.dirname(PROJECT_ROOT)
IMPORT_DIR = os.path.join(BACKEND_DIR, "data", "import")

# 默认导入目标：优先项目内 data/import 目录，其次上级工作目录
_local = sorted(glob.glob(os.path.join(IMPORT_DIR, "*.xlsx")))
_ws = [
    os.path.join(WORKSPACE, "《软件测试》试题库（入库版）.xlsx"),
    os.path.join(WORKSPACE, "《移动医疗应用程序设计》试题库（入库版）.xlsx"),
    os.path.join(WORKSPACE, "《云计算技术》试题库（入库版）.xlsx"),
]
DEFAULT_FILES = [f for f in _local if os.path.exists(f)] or [f for f in _ws if os.path.exists(f)]


def ensure_user(email: str = ADMIN_EMAIL, password: str = ADMIN_PASSWORD, name: str = ADMIN_USERNAME) -> int:
    db.init_db()
    user = db.get("SELECT id FROM users WHERE email = ?", (email,))
    if user:
        # 兼容旧库：补上用户名，保证可用管理员账号登录
        db.execute("UPDATE users SET username = ? WHERE id = ? AND (username IS NULL OR username = '')",
                   (ADMIN_USERNAME, user["id"]))
        return user["id"]
    return db.execute(
        "INSERT INTO users (email, username, password_hash, name, role) VALUES (?, ?, ?, ?, 'admin')",
        (email, ADMIN_USERNAME, hash_password(password), name),
    )


def import_file(user_id: int, path: str, course_name: str | None = None, replace: bool = False) -> dict:
    if not os.path.exists(path):
        return {"file": path, "error": "文件不存在"}
    with open(path, "rb") as f:
        rows = parse_workbook(f.read())
    if not rows:
        return {"file": path, "error": "未解析到题目"}
    name = course_name or os.path.splitext(os.path.basename(path))[0]
    for token in ("试题库", "题库", "（入库版）", "(入库版)", "入库版"):
        name = name.replace(token, "")
    name = name.replace("《", "").replace("》", "").strip() or "未命名课程"

    with db.transaction() as conn:
        if replace:
            course = conn.execute(
                "SELECT id FROM courses WHERE user_id = ? AND name = ?", (user_id, name)
            ).fetchone()
            if course:
                conn.execute(
                    "DELETE FROM paper_items WHERE question_id IN (SELECT id FROM questions WHERE course_id = ?)",
                    (course["id"],),
                )
                conn.execute("DELETE FROM questions WHERE course_id = ?", (course["id"],))
                conn.execute("DELETE FROM knowledge_points WHERE course_id = ?", (course["id"],))
                conn.execute("DELETE FROM chapters WHERE course_id = ?", (course["id"],))
        stats = import_rows(conn, user_id, name, rows)
        conn.execute(
            """INSERT INTO import_logs (user_id, file_name, course_name, question_count, chapter_count, kp_count)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (user_id, os.path.basename(path), name, stats["questionCount"], stats["chapterCount"], stats["kpCount"]),
        )
    return {"file": os.path.basename(path), **stats}


def _course_name_of(path: str, custom: str | None) -> str:
    name = custom or os.path.splitext(os.path.basename(path))[0]
    for token in ("试题库", "题库", "（入库版）", "(入库版)", "入库版"):
        name = name.replace(token, "")
    return name.replace("《", "").replace("》", "").strip() or "未命名课程"


def main() -> None:
    args = [a for a in sys.argv[1:]]
    replace = "--replace" in args
    args = [a for a in args if a != "--replace"]
    targets = args or DEFAULT_FILES

    user_id = ensure_user()
    print(f"导入目标用户：{ADMIN_USERNAME} / {ADMIN_EMAIL} (id={user_id})")
    total = 0
    for item in targets:
        path, _, custom = item.partition("=")
        # 幂等保护：同名课程已存在且未显式 --replace 时跳过，避免重复导入
        if not replace:
            name = _course_name_of(path, custom or None)
            exists = db.get(
                "SELECT id FROM courses WHERE user_id = ? AND name = ?", (user_id, name)
            )
            if exists:
                print(f"  [跳过] {name}：课程已存在（如需覆盖请加 --replace）")
                continue
        result = import_file(user_id, path, custom or None, replace)
        if result.get("error"):
            print(f"  [跳过] {os.path.basename(path)} -> {result['error']}")
            continue
        total += result["questionCount"]
        print(
            f"  [完成] {result['courseName']}：{result['questionCount']} 题 / "
            f"{result['chapterCount']} 章节 / {result['kpCount']} 知识点"
        )
    print(f"导入结束，累计新增 {total} 题。数据库：{db.DB_PATH}")


if __name__ == "__main__":
    main()
