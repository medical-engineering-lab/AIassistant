"""敏感信息加密：API Key 使用 Fernet（AES-128-CBC + HMAC）加密落库，展示时脱敏。"""
import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from .config import JWT_SECRET

_SALT = b"question-bank-ai-config-v1"
_ITERATIONS = 100_000


def _fernet() -> Fernet:
    dk = hashlib.pbkdf2_hmac("sha256", JWT_SECRET.encode("utf-8"), _SALT, _ITERATIONS)
    return Fernet(base64.urlsafe_b64encode(dk))


def encrypt_secret(value: str) -> str:
    if not value:
        return ""
    return _fernet().encrypt(value.encode("utf-8")).decode("utf-8")


def decrypt_secret(token: str) -> str:
    if not token:
        return ""
    try:
        return _fernet().decrypt(token.encode("utf-8")).decode("utf-8")
    except (InvalidToken, ValueError):
        return ""


def mask_secret(value: str) -> str:
    """脱敏展示：sk-****abcd"""
    if not value:
        return ""
    v = str(value)
    if len(v) <= 8:
        return "*" * len(v)
    return f"{v[:3]}****{v[-4:]}"
