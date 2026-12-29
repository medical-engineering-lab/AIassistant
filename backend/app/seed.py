"""首次启动写入初始管理员账号。

说明：本项目不包含任何课程 / 章节 / 知识点 / 试题数据。
首次启动仅创建管理员账号，业务数据需通过「题库导入」自行录入。
账号维护见 scripts/set_real_account.py。
"""
from . import db
from .auth import hash_password

# 初始管理员：用户名登录（邮箱仅用于唯一标识）
ADMIN_EMAIL = "admin@ai-teacher.local"
ADMIN_USERNAME = "admin"
ADMIN_PASSWORD = "admin123"


def seed_if_empty() -> None:
    """仅在用户表为空时创建管理员账号，不写入任何业务数据。"""
    if db.get("SELECT COUNT(*) n FROM users")["n"] > 0:
        return

    db.execute(
        "INSERT INTO users (email, username, password_hash, name, role) VALUES (?, ?, ?, ?, 'admin')",
        (ADMIN_EMAIL, ADMIN_USERNAME, hash_password(ADMIN_PASSWORD), ADMIN_USERNAME),
    )
    print(f"[seed] 已初始化管理员账号：{ADMIN_USERNAME} / {ADMIN_PASSWORD}（无预置业务数据）")
