"""设置管理员账号：用户名 admin / 密码 admin123（保留该账号下全部数据）。

用法：python scripts/set_admin_account.py [用户名] [密码] [邮箱]
"""
import sqlite3
import sys

sys.path.insert(0, ".")
from app.auth import hash_password, verify_password  # noqa: E402

DB = "data/app.db"
USERNAME = sys.argv[1] if len(sys.argv) > 1 else "admin"
PASSWORD = sys.argv[2] if len(sys.argv) > 2 else "admin123"
EMAIL = sys.argv[3] if len(sys.argv) > 3 else "admin@ai-teacher.local"


def main():
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    # 定位管理员：优先 role=admin，其次 id 最小的账号
    row = con.execute("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").fetchone()
    if not row:
        row = con.execute("SELECT * FROM users ORDER BY id LIMIT 1").fetchone()
    if not row:
        print("users 表为空，先启动一次服务让 seed 写入初始账号")
        return
    uid = row["id"]
    print("改造前：", {k: row[k] for k in ("id", "email", "username", "name", "role", "status")})
    con.execute(
        """UPDATE users
           SET email = ?, username = ?, name = ?, password_hash = ?, role = 'admin',
               status = 1, updated_at = datetime('now','localtime')
           WHERE id = ?""",
        (EMAIL, USERNAME, USERNAME, hash_password(PASSWORD), uid),
    )
    # 清理其余测试账号
    others = con.execute("SELECT id, email, username FROM users WHERE id != ?", (uid,)).fetchall()
    for t in others:
        print("删除其它账号：", dict(t))
        con.execute("DELETE FROM users WHERE id = ?", (t["id"],))
    con.commit()

    new = con.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
    print("改造后：", {k: new[k] for k in ("id", "email", "username", "name", "role", "status")})
    print("密码校验：", verify_password(PASSWORD, new["password_hash"]))
    for tbl in ("courses", "questions", "schedules", "teaching_plans", "papers"):
        try:
            n = con.execute(f"SELECT COUNT(*) FROM {tbl} WHERE user_id = ?", (uid,)).fetchone()[0]
        except Exception as e:  # noqa: BLE001
            n = f"n/a ({e})"
        print(f"  {tbl}: {n}")
    con.close()


if __name__ == "__main__":
    main()
