"""认证：口令散列（PBKDF2-SHA256，标准库实现）+ JWT（PyJWT）。"""
import hashlib
import hmac
import os
import time
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from . import db
from .config import JWT_EXPIRE_DAYS, JWT_SECRET

PBKDF2_ITERATIONS = 120_000
bearer = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, iterations, salt_hex, hash_hex = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), int(iterations)
        )
        return hmac.compare_digest(dk.hex(), hash_hex)
    except Exception:
        return False


def create_token(user_id: int, email: str) -> str:
    payload = {
        "uid": user_id,
        "email": email,
        "exp": int(time.time()) + JWT_EXPIRE_DAYS * 86400,
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def decode_token(token: str) -> dict:
    return jwt.decode(token, JWT_SECRET, algorithms=["HS256"])


def validate_password(password: str) -> None:
    """密码强度：≥8 位，含大小写字母与数字。"""
    import re

    if len(password or "") < 8:
        raise HTTPException(400, "密码至少 8 位")
    if not re.search(r"[a-z]", password):
        raise HTTPException(400, "密码需包含小写字母")
    if not re.search(r"[A-Z]", password):
        raise HTTPException(400, "密码需包含大写字母")
    if not re.search(r"\d", password):
        raise HTTPException(400, "密码需包含数字")


def current_user(
    cred: HTTPAuthorizationCredentials | None = Depends(bearer),
    request: Request = None,
) -> dict:
    token = cred.credentials if cred is not None else ""
    # 兜底：部分网关/CDN 会剥离 Authorization 头，此时依次尝试自定义头、Cookie、query 参数
    if not token and request is not None:
        token = (
            request.headers.get("X-Access-Token")
            or request.cookies.get("qb_token")
            or request.query_params.get("token")
            or ""
        )
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "未登录或登录已过期")
    try:
        payload = decode_token(token)
    except Exception:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "未登录或登录已过期")
    user = db.get(
        "SELECT id, email, username, name, role, status, language FROM users WHERE id = ?",
        (payload.get("uid"),),
    )
    if not user:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "用户不存在")
    if user.get("status") == 0:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "账号已被禁用")
    return user


def current_admin(user: dict = Depends(current_user)) -> dict:
    if user.get("role") != "admin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "需要管理员权限")
    return user
