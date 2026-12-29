"""本机/服务器目录浏览：给前端「浏览文件夹」提供入口与目录列表。

- local（单机个人版）：可浏览本机盘符与常用目录，后端与浏览器同机。
- server（服务器 / Docker 部署）：只允许浏览配置的根目录（QB_FS_ROOTS，默认数据目录下的
  lesson_plans / uploads），越权路径一律拒绝，避免暴露服务器文件系统。
"""
import os
import string

from fastapi import APIRouter, Depends, HTTPException

from ..auth import current_user
from ..config import DATA_DIR, FS_ROOTS, IS_SERVER

router = APIRouter(prefix="/fs", tags=["fs"])

SKIP_NAMES = {
    "$RECYCLE.BIN", "System Volume Information", "Recovery", "Windows",
    "AppData", "node_modules", ".git", "__pycache__", "Program Files",
    "Program Files (x86)", "ProgramData",
}


def _is_dir(path: str) -> bool:
    try:
        return os.path.isdir(path)
    except Exception:  # noqa: BLE001
        return False


def _server_roots() -> list[str]:
    """服务器模式下允许浏览的根目录。"""
    roots = [os.path.abspath(p.strip()) for p in FS_ROOTS]
    if not roots:
        roots = [os.path.join(DATA_DIR, "lesson_plans"), os.path.join(DATA_DIR, "uploads")]
    for p in roots:
        try:
            os.makedirs(p, exist_ok=True)
        except Exception:  # noqa: BLE001
            pass
    return [p for p in roots if _is_dir(p)] or [DATA_DIR]


def _allowed(path: str) -> bool:
    """服务器模式下做根目录越权检查。"""
    if not IS_SERVER:
        return True
    p = os.path.abspath(path)
    for root in _server_roots():
        if p == root or p.startswith(root.rstrip(os.sep) + os.sep):
            return True
    return False


def _roots() -> list[dict]:
    """入口列表：Windows 盘符 + 常用位置；服务器模式只给允许的根目录。"""
    if IS_SERVER:
        out = []
        for p in _server_roots():
            label = os.path.basename(p.rstrip("/\\")) or p
            out.append(_entry(p, label))
        return out

    out: list[dict] = []
    seen: set[str] = set()
    if os.name == "nt":
        for letter in string.ascii_uppercase:
            p = f"{letter}:\\"
            if _is_dir(p):
                seen.add(p.lower())
                out.append(_entry(p, f"本地磁盘 ({letter}:)"))
    home = os.path.expanduser("~")
    for label, p in (("用户目录", home), ("桌面", os.path.join(home, "Desktop")),
                     ("文档", os.path.join(home, "Documents")), ("下载", os.path.join(home, "Downloads"))):
        if _is_dir(p) and p.lower() not in seen:
            seen.add(p.lower())
            out.append(_entry(p, label))
    if not out and _is_dir("/"):
        out.append(_entry("/", "根目录"))
    return out


def _entry(path: str, name: str | None = None) -> dict:
    path = os.path.abspath(path)
    return {
        "name": name or (os.path.basename(path.rstrip("\\/")) or path),
        "path": path,
        "parent": os.path.dirname(path.rstrip("\\/")) or None,
        "hasChildren": _has_children(path),
    }


def _has_children(path: str) -> bool:
    try:
        with os.scandir(path) as it:
            for e in it:
                try:
                    if e.is_dir() and e.name not in SKIP_NAMES and not e.name.startswith("."):
                        return True
                except Exception:  # noqa: BLE001
                    continue
    except Exception:  # noqa: BLE001
        return False
    return False


def allowed_dir(path: str) -> bool:
    """对外：判断目录是否允许被导入/浏览（服务器模式下限制在数据目录内）。"""
    return _allowed(path)


@router.get("/roots")
def roots(user: dict = Depends(current_user)):
    """入口：盘符 + 桌面/文档/下载/用户目录（服务器模式仅数据目录）。"""
    return {"roots": _roots(), "sep": os.sep, "server": IS_SERVER}


@router.get("/dirs")
def dirs(path: str = "", user: dict = Depends(current_user)):
    """列出目录下的子目录；path 为空时返回入口列表。"""
    if not path:
        return {"path": "", "parent": None, "dirs": _roots(), "roots": _roots()}

    path = os.path.abspath(path.strip().strip('"'))
    if not _is_dir(path):
        raise HTTPException(400, f"目录不存在或不可访问：{path}")
    if not _allowed(path):
        raise HTTPException(403, "服务器模式下只能浏览数据目录内的文件夹")

    items: list[dict] = []
    try:
        with os.scandir(path) as it:
            for e in it:
                try:
                    if not e.is_dir():
                        continue
                    if e.name in SKIP_NAMES or e.name.startswith("."):
                        continue
                    items.append({"name": e.name, "path": e.path, "hasChildren": _has_children(e.path)})
                except Exception:  # noqa: BLE001
                    continue
    except PermissionError:
        raise HTTPException(403, f"没有权限访问：{path}")

    items.sort(key=lambda x: x["name"].lower())
    parent = os.path.dirname(path.rstrip("\\/"))
    return {
        "path": path,
        "parent": parent if parent and parent != path else None,
        "dirs": items,
        "roots": _roots(),
    }
