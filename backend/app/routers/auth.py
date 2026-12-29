import re

from fastapi import APIRouter, Depends, HTTPException, Response

from .. import db
from ..auth import (
    create_token,
    current_user,
    hash_password,
    validate_password,
    verify_password,
)
from ..schemas import LoginIn, ProfileUpdateIn, RegisterIn

router = APIRouter(prefix="/auth", tags=["auth"])

TOKEN_COOKIE = "qb_token"


def _with_cookie(resp: Response, token: str) -> None:
    """把令牌同时写进 Cookie：部分网关/CDN 会剥离 Authorization 请求头，Cookie 更可靠。"""
    resp.set_cookie(
        TOKEN_COOKIE,
        token,
        max_age=7 * 24 * 3600,
        path="/",
        httponly=False,
        samesite="lax",
    )

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
USERNAME_RE = re.compile(r"^[A-Za-z0-9_]{4,50}$")
LANGS = {"zh-CN", "en-US", "ru-RU"}


@router.post("/register")
def register(body: RegisterIn, resp: Response):
    if not EMAIL_RE.match(body.email or ""):
        raise HTTPException(400, "邮箱格式不正确")
    validate_password(body.password)
    if db.get("SELECT id FROM users WHERE email = ?", (body.email,)):
        raise HTTPException(409, "邮箱已注册")
    username = (body.username or "").strip()
    if username:
        if not USERNAME_RE.match(username):
            raise HTTPException(400, "用户名为 4-50 位字母、数字或下划线")
        if db.get("SELECT id FROM users WHERE username = ?", (username,)):
            raise HTTPException(409, "用户名已被占用")
    language = body.language if body.language in LANGS else "zh-CN"

    uid = db.execute(
        """INSERT INTO users (email, username, phone, password_hash, name, role, status, language)
           VALUES (?, ?, ?, ?, ?, 'user', 1, ?)""",
        (
            body.email,
            username or None,
            body.phone or None,
            hash_password(body.password),
            body.name or username or body.email,
            language,
        ),
    )
    user = db.get(
        "SELECT id, email, username, name, role, status, language FROM users WHERE id = ?", (uid,)
    )
    token = create_token(uid, body.email)
    _with_cookie(resp, token)
    return {"token": token, "user": user}


@router.post("/login")
def login(body: LoginIn, resp: Response):
    user = db.get("SELECT * FROM users WHERE email = ?", (body.email,))
    if not user:
        # 支持用户名登录
        user = db.get("SELECT * FROM users WHERE username = ?", (body.email,))
    if not user or not verify_password(body.password, user["password_hash"]):
        raise HTTPException(401, "邮箱或密码错误")
    if user.get("status") == 0:
        raise HTTPException(403, "账号已被禁用，请联系管理员")
    db.execute(
        "UPDATE users SET last_login_at = datetime('now','localtime') WHERE id = ?", (user["id"],)
    )
    token = create_token(user["id"], user["email"])
    _with_cookie(resp, token)
    return {
        "token": token,
        "user": {
            "id": user["id"],
            "email": user["email"],
            "username": user["username"],
            "name": user["name"],
            "role": user["role"],
            "status": user["status"],
            "language": user["language"],
        },
    }


@router.get("/me")
def me(user: dict = Depends(current_user)):
    return {"user": user}


@router.patch("/profile")
def update_profile(body: ProfileUpdateIn, user: dict = Depends(current_user)):
    sets, params = [], []
    if body.name is not None:
        sets.append("name = ?")
        params.append(body.name)
    if body.phone is not None:
        sets.append("phone = ?")
        params.append(body.phone)
    if body.language and body.language in LANGS:
        sets.append("language = ?")
        params.append(body.language)
    if body.avatar is not None:
        sets.append("avatar = ?")
        params.append(body.avatar)
    if body.password:
        validate_password(body.password)
        sets.append("password_hash = ?")
        params.append(hash_password(body.password))
    if not sets:
        return {"ok": True}
    sets.append("updated_at = datetime('now','localtime')")
    params.append(user["id"])
    db.execute(f"UPDATE users SET {', '.join(sets)} WHERE id = ?", params)
    return {"ok": True}
