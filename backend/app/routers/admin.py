"""管理员：用户管理（列表 / 编辑 / 禁用 / 重置密码 / 删除 / 导出）。"""
import csv
import io

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response

from .. import db
from ..auth import current_admin, hash_password, validate_password

router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(current_admin)])

LANGS = {"zh-CN", "en-US", "ru-RU"}
ROLES = {"admin", "user"}


def _user_row(u: dict) -> dict:
    return {
        "id": u["id"],
        "email": u["email"],
        "username": u.get("username"),
        "name": u.get("name"),
        "phone": u.get("phone"),
        "role": u.get("role") or "user",
        "status": u.get("status") if u.get("status") is not None else 1,
        "language": u.get("language") or "zh-CN",
        "created_at": u.get("created_at"),
        "last_login_at": u.get("last_login_at"),
        "courseCount": db.get("SELECT COUNT(*) n FROM courses WHERE user_id = ?", (u["id"],))["n"],
        "questionCount": db.get("SELECT COUNT(*) n FROM questions WHERE user_id = ?", (u["id"],))["n"],
    }


@router.get("/users")
def list_users(
    keyword: str | None = Query(None),
    role: str | None = Query(None),
    status: int | None = Query(None),
    page: int = Query(1, ge=1),
    pageSize: int = Query(10, ge=1, le=100),
    admin: dict = Depends(current_admin),
):
    clauses, params = ["1=1"], []
    if keyword:
        clauses.append("(email LIKE ? OR IFNULL(username,'') LIKE ? OR IFNULL(name,'') LIKE ?)")
        params.extend([f"%{keyword}%"] * 3)
    if role:
        clauses.append("role = ?")
        params.append(role)
    if status is not None:
        clauses.append("status = ?")
        params.append(status)
    where = " AND ".join(clauses)
    total = db.get(f"SELECT COUNT(*) n FROM users WHERE {where}", params)["n"]
    rows = db.query(
        f"SELECT * FROM users WHERE {where} ORDER BY id DESC LIMIT ? OFFSET ?",
        params + [pageSize, (page - 1) * pageSize],
    )
    return {"users": [_user_row(r) for r in rows], "total": total, "page": page, "pageSize": pageSize}


@router.get("/users/export")
def export_users(admin: dict = Depends(current_admin)):
    rows = db.query("SELECT * FROM users ORDER BY id")
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["ID", "邮箱", "用户名", "昵称", "角色", "状态", "语言", "课程数", "题目数", "创建时间", "最后登录"])
    for r in rows:
        u = _user_row(r)
        writer.writerow([
            u["id"], u["email"], u["username"] or "", u["name"] or "", u["role"],
            "正常" if u["status"] == 1 else "禁用", u["language"], u["courseCount"], u["questionCount"],
            u["created_at"] or "", u["last_login_at"] or "",
        ])
    csv_bytes = "\ufeff".encode("utf-8") + buf.getvalue().encode("utf-8")
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=users.csv"},
    )


@router.get("/users/{uid}")
def get_user(uid: int, admin: dict = Depends(current_admin)):
    u = db.get("SELECT * FROM users WHERE id = ?", (uid,))
    if not u:
        raise HTTPException(404, "用户不存在")
    return {"user": _user_row(u)}


@router.put("/users/{uid}")
def update_user(uid: int, body: dict, admin: dict = Depends(current_admin)):
    u = db.get("SELECT * FROM users WHERE id = ?", (uid,))
    if not u:
        raise HTTPException(404, "用户不存在")
    role = body.get("role")
    if role and role not in ROLES:
        raise HTTPException(400, "角色不合法")
    if role == "user" and u.get("role") == "admin":
        # 防止把最后一个管理员降权
        admins = db.get("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND status = 1")["n"]
        if admins <= 1:
            raise HTTPException(400, "至少保留一个管理员")
    language = body.get("language")
    if language and language not in LANGS:
        raise HTTPException(400, "语言不合法")
    sets, params = [], []
    for field in ("name", "phone", "role", "language", "avatar", "email"):
        if field in body and body[field] is not None:
            sets.append(f"{field} = ?")
            params.append(body[field])
    if "status" in body and body["status"] is not None:
        sets.append("status = ?")
        params.append(int(body["status"]))
    if not sets:
        return {"ok": True}
    sets.append("updated_at = datetime('now','localtime')")
    params.append(uid)
    db.execute(f"UPDATE users SET {', '.join(sets)} WHERE id = ?", params)
    db.execute(
        "INSERT INTO audit_logs (user_id, action, target, detail) VALUES (?, ?, ?, ?)",
        (admin["id"], "update_user", str(uid), ",".join(sets)),
    )
    return {"ok": True}


@router.patch("/users/{uid}/status")
def set_status(uid: int, body: dict, admin: dict = Depends(current_admin)):
    status = int(body.get("status", 1))
    if uid == admin["id"] and status == 0:
        raise HTTPException(400, "不能禁用当前登录的管理员")
    db.execute("UPDATE users SET status = ? WHERE id = ?", (status, uid))
    return {"ok": True}


@router.post("/users/{uid}/reset-password")
def reset_password(uid: int, body: dict, admin: dict = Depends(current_admin)):
    password = body.get("password") or ""
    validate_password(password)
    db.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(password), uid))
    db.execute(
        "INSERT INTO audit_logs (user_id, action, target, detail) VALUES (?, ?, ?, ?)",
        (admin["id"], "reset_password", str(uid), ""),
    )
    return {"ok": True}


@router.delete("/users/{uid}")
def delete_user(uid: int, admin: dict = Depends(current_admin)):
    if uid == admin["id"]:
        raise HTTPException(400, "不能删除当前登录的管理员")
    with db.transaction() as conn:
        conn.execute(
            "DELETE FROM paper_items WHERE question_id IN (SELECT id FROM questions WHERE user_id = ?)",
            (uid,),
        )
        conn.execute("DELETE FROM questions WHERE user_id = ?", (uid,))
        for table in ("knowledge_points", "chapters"):
            conn.execute(
                f"DELETE FROM {table} WHERE course_id IN (SELECT id FROM courses WHERE user_id = ?)",
                (uid,),
            )
        conn.execute("DELETE FROM courses WHERE user_id = ?", (uid,))
        conn.execute("DELETE FROM papers WHERE user_id = ?", (uid,))
        conn.execute("DELETE FROM ai_configs WHERE user_id = ?", (uid,))
        conn.execute("DELETE FROM users WHERE id = ?", (uid,))
    return {"ok": True}


@router.get("/stats")
def admin_stats(admin: dict = Depends(current_admin)):
    return {
        "userCount": db.get("SELECT COUNT(*) n FROM users")["n"],
        "activeCount": db.get("SELECT COUNT(*) n FROM users WHERE status = 1")["n"],
        "adminCount": db.get("SELECT COUNT(*) n FROM users WHERE role = 'admin'")["n"],
        "questionCount": db.get("SELECT COUNT(*) n FROM questions")["n"],
        "courseCount": db.get("SELECT COUNT(*) n FROM courses")["n"],
    }
