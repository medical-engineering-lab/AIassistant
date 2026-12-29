"""AI 模型配置：每个用户可配置多个模型，API Key 加密存储、脱敏展示、支持测试连接。"""
import json
import time
import urllib.error
import urllib.request

from fastapi import APIRouter, Depends, HTTPException

from .. import db
from ..auth import current_user
from ..crypto import decrypt_secret, encrypt_secret, mask_secret

router = APIRouter(prefix="/ai", tags=["ai"], dependencies=[Depends(current_user)])

PROVIDERS = [
    {"provider": "deepseek", "label": "DeepSeek", "base_url": "https://api.deepseek.com/v1", "models": ["deepseek-chat", "deepseek-reasoner"]},
    {"provider": "openai", "label": "OpenAI", "base_url": "https://api.openai.com/v1", "models": ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"]},
    {"provider": "qwen", "label": "通义千问（兼容 OpenAI）", "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1", "models": ["qwen-plus", "qwen-max"]},
    {"provider": "zhipu", "label": "智谱 GLM（兼容 OpenAI）", "base_url": "https://open.bigmodel.cn/api/paas/v4", "models": ["glm-4-flash", "glm-4-plus"]},
    {"provider": "moonshot", "label": "月之暗面 Kimi（兼容 OpenAI）", "base_url": "https://api.moonshot.cn/v1", "models": ["moonshot-v1-8k", "moonshot-v1-32k"]},
    {"provider": "ollama", "label": "本机 Ollama", "base_url": "http://127.0.0.1:11434/v1", "models": ["qwen2.5:7b", "llama3.1:8b"]},
    {"provider": "custom", "label": "自定义 / 其他兼容 OpenAI 的服务", "base_url": "", "models": []},
]


def _row(c: dict, with_key: bool = False) -> dict:
    key = decrypt_secret(c.get("api_key_encrypted") or "")
    base_url = (c.get("base_url") or "").strip()
    if not base_url:
        preset = next((p for p in PROVIDERS if p["provider"] == c["provider"]), None)
        base_url = (preset["base_url"] if preset else "") or ""
    return {
        "id": c["id"],
        "user_id": c["user_id"],
        "provider": c["provider"],
        "model_name": c["model_name"],
        "base_url": base_url,
        "temperature": c.get("temperature") if c.get("temperature") is not None else 0.7,
        "max_tokens": c.get("max_tokens") or 2048,
        "top_p": c.get("top_p") if c.get("top_p") is not None else 1.0,
        "is_default": c.get("is_default") or 0,
        "hasKey": bool(key),
        "api_key_masked": mask_secret(key),
        "api_key": key if with_key else None,
        "created_at": c.get("created_at"),
        "updated_at": c.get("updated_at"),
    }


def resolve_config(user_id: int) -> dict | None:
    """取当前用户的默认模型配置（含解密后的 Key），无则返回 None。"""
    row = db.get(
        "SELECT * FROM ai_configs WHERE user_id = ? AND is_default = 1 ORDER BY id DESC LIMIT 1",
        (user_id,),
    ) or db.get("SELECT * FROM ai_configs WHERE user_id = ? ORDER BY id LIMIT 1", (user_id,))
    return _row(row, with_key=True) if row else None


@router.get("/providers")
def providers(user: dict = Depends(current_user)):
    return {"providers": PROVIDERS}


@router.get("/configs")
def list_configs(user: dict = Depends(current_user)):
    rows = db.query("SELECT * FROM ai_configs WHERE user_id = ? ORDER BY is_default DESC, id", (user["id"],))
    return {"configs": [_row(r) for r in rows]}


@router.post("/configs")
def create_config(body: dict, user: dict = Depends(current_user)):
    provider = (body.get("provider") or "").strip()
    model_name = (body.get("model_name") or "").strip()
    if not provider or not model_name:
        raise HTTPException(400, "provider 与 model_name 必填")
    is_default = 1 if body.get("is_default") else 0
    if is_default:
        db.execute("UPDATE ai_configs SET is_default = 0 WHERE user_id = ?", (user["id"],))
    cid = db.execute(
        """INSERT INTO ai_configs (user_id, provider, model_name, api_key_encrypted, base_url,
           temperature, max_tokens, top_p, is_default)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            user["id"],
            provider,
            model_name,
            encrypt_secret(body.get("api_key") or ""),
            body.get("base_url") or "",
            float(body.get("temperature", 0.7) or 0.7),
            int(body.get("max_tokens", 2048) or 2048),
            float(body.get("top_p", 1.0) or 1.0),
            is_default,
        ),
    )
    return {"id": cid}


@router.put("/configs/{cid}")
def update_config(cid: int, body: dict, user: dict = Depends(current_user)):
    row = db.get("SELECT * FROM ai_configs WHERE id = ? AND user_id = ?", (cid, user["id"]))
    if not row:
        raise HTTPException(404, "配置不存在")
    api_key = body.get("api_key")
    if api_key is not None and api_key != "":
        db.execute("UPDATE ai_configs SET api_key_encrypted = ? WHERE id = ?", (encrypt_secret(api_key), cid))
    if body.get("is_default"):
        db.execute("UPDATE ai_configs SET is_default = 0 WHERE user_id = ?", (user["id"],))
        db.execute("UPDATE ai_configs SET is_default = 1 WHERE id = ?", (cid,))
    sets, params = [], []
    for field in ("provider", "model_name", "base_url"):
        if body.get(field) is not None:
            sets.append(f"{field} = ?")
            params.append(body[field])
    for field in ("temperature", "top_p"):
        if body.get(field) is not None:
            sets.append(f"{field} = ?")
            params.append(float(body[field]))
    if body.get("max_tokens") is not None:
        sets.append("max_tokens = ?")
        params.append(int(body["max_tokens"]))
    if sets:
        sets.append("updated_at = datetime('now','localtime')")
        params.append(cid)
        db.execute(f"UPDATE ai_configs SET {', '.join(sets)} WHERE id = ?", params)
    return {"ok": True}


@router.delete("/configs/{cid}")
def delete_config(cid: int, user: dict = Depends(current_user)):
    db.execute("DELETE FROM ai_configs WHERE id = ? AND user_id = ?", (cid, user["id"]))
    return {"ok": True}


@router.patch("/configs/{cid}/default")
def set_default(cid: int, user: dict = Depends(current_user)):
    row = db.get("SELECT id FROM ai_configs WHERE id = ? AND user_id = ?", (cid, user["id"]))
    if not row:
        raise HTTPException(404, "配置不存在")
    db.execute("UPDATE ai_configs SET is_default = 0 WHERE user_id = ?", (user["id"],))
    db.execute("UPDATE ai_configs SET is_default = 1 WHERE id = ?", (cid,))
    return {"ok": True}


@router.post("/configs/{cid}/test")
def test_config(cid: int, user: dict = Depends(current_user)):
    row = db.get("SELECT * FROM ai_configs WHERE id = ? AND user_id = ?", (cid, user["id"]))
    if not row:
        raise HTTPException(404, "配置不存在")
    cfg = _row(row, with_key=True)
    if not cfg["api_key"]:
        return {"ok": False, "message": "未配置 API Key"}
    url = (cfg["base_url"] or "").rstrip("/")
    if not url:
        preset = next((p for p in PROVIDERS if p["provider"] == cfg["provider"]), None)
        url = (preset["base_url"] if preset else "").rstrip("/")
    if not url:
        return {"ok": False, "message": "缺少 base_url"}
    started = time.time()
    try:
        req = urllib.request.Request(
            f"{url}/models",
            headers={"Authorization": f"Bearer {cfg['api_key']}"},
            method="GET",
        )
        with urllib.request.urlopen(req, timeout=25) as resp:
            status = resp.status
        return {"ok": status == 200, "message": f"连接成功（HTTP {status}）", "latency": round((time.time() - started) * 1000)}
    except urllib.error.HTTPError as e:
        body_txt = e.read().decode("utf-8", "replace")[:200] if hasattr(e, "read") else ""
        if e.code in (401, 403):
            return {"ok": False, "message": f"鉴权失败（HTTP {e.code}）：Key 无效或无权访问"}
        return {"ok": False, "message": f"HTTP {e.code} {body_txt}"}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "message": f"连接失败：{e}"}


@router.get("/effective")
def effective_config(user: dict = Depends(current_user)):
    """当前生效的模型（用户默认配置优先，其次服务端环境变量）。"""
    cfg = resolve_config(user["id"])
    from ..config import llm_env_config

    env = llm_env_config()
    if cfg and cfg.get("api_key"):
        return {
            "source": "user",
            "provider": cfg["provider"],
            "model": cfg["model_name"],
            "base_url": cfg["base_url"],
            "configured": True,
        }
    return {
        "source": "env" if env["api_key"] else "demo",
        "provider": env["provider"],
        "model": env["model"],
        "base_url": env["base_url"],
        "configured": bool(env["api_key"]),
    }
