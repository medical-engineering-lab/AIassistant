"""教案：上传压缩包 → 解压 → LLM 匹配课次 → 填授课时间 → 转 PDF → 供下载。"""
import io
import json
import os
import re
import shutil
import sqlite3
import threading
import time
import uuid
import zipfile

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel

from .. import db
from ..auth import current_user, decode_token
from ..config import DATA_DIR, IS_SERVER
from ..docx_utils import (
    ensure_docx,
    extract_text,
    fill_teaching_time,
    format_teaching_time,
    to_pdf,
)
from ..services.llm import chat_json
from .ai import resolve_config
from .fs import allowed_dir

router = APIRouter(prefix="/teaching-plan", tags=["teaching-plan"], dependencies=[Depends(current_user)])

BASE_DIR = os.getenv("QB_PLAN_DIR") or os.path.join(DATA_DIR, "teaching_plans")
DOC_EXT = (".docx", ".doc")
WEEKDAY_LABEL = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"]
_ILLEGAL = re.compile(r'[\\/:*?"<>|\r\n\t]')


def _safe_name(name: str) -> str:
    return _ILLEGAL.sub("_", (name or "").strip()).strip(" .")


def _resolve_plan_file(path: str, user_id: int, subdir: str = "pdf") -> str | None:
    """定位教案文件。

    数据库里存的是导入机器的绝对路径（Windows 单机版为 E:\\...），部署到 Linux/Docker
    后路径不存在。此时按文件名在数据目录（pdf/ 或工作目录）里回退查找，
    让迁移过来的历史教案仍可下载/预览。
    """
    if not path:
        return None
    if os.path.exists(path):
        return path
    name = os.path.basename(str(path).replace("\\", "/"))
    if not name:
        return None
    for base in (os.path.join(BASE_DIR, subdir, str(user_id)), os.path.join(BASE_DIR, subdir), BASE_DIR):
        if not os.path.isdir(base):
            continue
        direct = os.path.join(base, name)
        if os.path.exists(direct):
            return direct
    # 最后按文件名在教案目录里递归找一次（数量有限，且只在回退时触发）
    for base in (os.path.join(BASE_DIR, "pdf"), BASE_DIR):
        if not os.path.isdir(base):
            continue
        for root, _dirs, files in os.walk(base):
            if name in files:
                return os.path.join(root, name)
    return None


def _ensure_pdf(row, user_id: int) -> str | None:
    """确保教案的 PDF 可用；缺失时用它最初上传的 docx 重新生成（自愈）。

    历史教案的 PDF 可能因清理（批量删除保护、磁盘整理）而丢失，而原始 docx 通常还在，
    这时直接重新转一次 PDF，避免用户看到「PDF 已丢失」只能重新导入。
    """
    path = _resolve_plan_file(row["pdf_path"], user_id, "pdf")
    if path:
        return path
    docx = _resolve_plan_file(row["docx_path"], user_id, "docx")
    if not docx:
        return None
    target = row["pdf_path"] or os.path.join(BASE_DIR, "pdf", str(user_id), f"re_{user_id}_{row['id']}.pdf")
    try:
        os.makedirs(os.path.dirname(target), exist_ok=True)
        to_pdf(docx, target)
    except Exception:  # noqa: BLE001
        return None
    if os.path.exists(target):
        db.execute("UPDATE teaching_plans SET pdf_path = ? WHERE id = ?", (target, row["id"]))
        return target
    return None


def _decode_zip_name(info: zipfile.ZipInfo) -> str:
    raw = info.filename
    if info.flag_bits & 0x800:
        return raw
    try:
        return raw.encode("cp437").decode("gbk")
    except Exception:  # noqa: BLE001
        try:
            return raw.encode("cp437").decode("utf-8")
        except Exception:  # noqa: BLE001
            return raw


def _unzip(content: bytes, dest: str) -> list[str]:
    """解压到 dest，返回其中的教案文档相对路径列表。"""
    os.makedirs(dest, exist_ok=True)
    files: list[str] = []
    with zipfile.ZipFile(__import__("io").BytesIO(content)) as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            name = _decode_zip_name(info)
            base = os.path.basename(name)
            if base.startswith("~$") or base.startswith("."):
                continue
            target = os.path.join(dest, base)
            # 防止路径穿越 & 同名覆盖
            target = os.path.normpath(target)
            if not target.startswith(os.path.normpath(dest)):
                continue
            idx = 1
            stem, ext = os.path.splitext(base)
            while os.path.exists(target):
                target = os.path.join(dest, f"{stem}_{idx}{ext}")
                idx += 1
            with zf.open(info) as src, open(target, "wb") as out:
                out.write(src.read())
            if target.lower().endswith(DOC_EXT):
                files.append(target)
    return files


def _natural_key(s: str):
    return [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", s)]


def _schedule_events(schedule_id: int, user_id: int) -> list[dict]:
    row = db.get("SELECT * FROM schedules WHERE id = ? AND user_id = ?", (schedule_id, user_id))
    if not row:
        raise HTTPException(404, "课表不存在")
    try:
        return json.loads(row["events"] or "[]")
    except Exception:  # noqa: BLE001
        return []


def _dedup_events(events: list[dict]) -> list[dict]:
    """同一门课同一天同一节次同一地点在课表里可能有多行（多班级/教学班重复导出），合并成唯一课次。"""
    seen: dict[tuple, dict] = {}
    out: list[dict] = []
    for e in events:
        key = (e.get("date"), e.get("section"), e.get("location") or "")
        prev = seen.get(key)
        if prev is not None:
            cn = (e.get("className") or "").strip()
            if cn and cn not in (prev.get("className") or ""):
                prev["className"] = f"{prev.get('className') or ''}、{cn}".strip("、")
            continue
        item = dict(e)
        seen[key] = item
        out.append(item)
    out.sort(key=lambda e: (e.get("date", ""), e.get("startTime", "")))
    return out


# 课程名常见后缀，去掉后得到核心词用于模糊匹配
_COURSE_SUFFIX = re.compile(r"(技术|基础|应用|概论|导论|实训|实验|实习|课程|学|设计)$")


def _course_core(name: str) -> str:
    core = _COURSE_SUFFIX.sub("", (name or "").strip())
    return core if len(core) >= 2 else (name or "").strip()


def _score_course(course: str, filename: str, text: str) -> int:
    """文件与课程的关键词匹配得分。"""
    score = 0
    if course and course in filename:
        score += 8
    if course and course in text:
        score += 6
    core = _course_core(course)
    if len(core) >= 2:
        if core in filename:
            score += 4
        score += min(text.count(core), 4)
    return score


def _dir_score(course: str, dir_hint: str) -> int:
    """目录名与课程名的匹配分（教案正文里常不写课程全称，目录名是最可靠线索）。"""
    if not course or not dir_hint:
        return 0
    if dir_hint == course:
        return 30
    if course in dir_hint or dir_hint in course:
        return 18
    core = _course_core(course)
    if len(core) >= 2 and core in dir_hint:
        return 8
    return 0


def _classify_with_llm(
    courses: list[str],
    names: list[str],
    texts: list[str],
    cfg,
    course_info: dict[str, str] | None = None,
    owner: str = "",
) -> dict[int, str] | None:
    """让大模型判断每份教案属于哪门课。返回 {文件序号(0-based): 课程名}。"""
    if not courses or not names:
        return None
    course_lines = []
    for i, c in enumerate(courses, 1):
        extra = (course_info or {}).get(c, "")
        course_lines.append(f"{i}. {c}{extra}")
    file_lines = []
    for i, n in enumerate(names):
        excerpt = (texts[i] or "").replace("\n", " ")
        file_lines.append(f"{i + 1}. 文件名：{n}\n   内容摘要：{excerpt[:500]}")
    owner_hint = (
        f"课表的主人是 {owner}，教案也是他本人上传的；他主讲或参与授课的课程已在下面列出。\n"
        if owner
        else ""
    )
    prompt = f"""你是教务助理。下面是某位教师课表里的全部课程，以及他上传的若干份教案文档。
请判断每份教案属于哪一门课。

【课程列表】
{chr(10).join(course_lines)}

【教案文件列表】
{chr(10).join(file_lines)}

{owner_hint}
【重要约束】
1. 同一个压缩包里的教案绝大多数情况下是【同一门课】的完整教学包（理论课教案 + 实验教案），
   请优先把它们整体归入同一门课；只有当某份教案的学科领域与其他教案明显不同时才单独拆分。
2. 判断依据优先看内容：教材名称、章节标题、实验项目、专业领域。
   例如「医学计算机应用基础」教材、医学图像处理、医院信息系统、数据库与查询 → 医学信息类课程；
   而虚拟化、分布式、云存储 → 云计算类课程。
3. 文件名里的章节/实验编号只能用来排顺序，不能单独决定课程归属。
4. 每份教案必须且只能归入上面列表里的一门课，课程名要与列表完全一致。
5. 仅返回 JSON 数组：[{{"file": 文件编号, "course": "课程名", "reason": "一句话理由"}}]
"""
    data = chat_json(prompt, system="你是严谨的教务助理，只输出 JSON 数组。", cfg=cfg, timeout=180)
    if not isinstance(data, list):
        return None
    result: dict[int, str] = {}
    for item in data:
        try:
            fi = int(item.get("file"))
        except (TypeError, ValueError):
            continue
        course = str(item.get("course") or "").strip()
        if 1 <= fi <= len(names):
            if course in courses:
                result[fi - 1] = course
            else:  # 容错：允许模型返回课程名的模糊写法
                hit = next((c for c in courses if c and (c in course or course in c)), None)
                if hit:
                    result[fi - 1] = hit
    return result or None


def _teachers_of(events: list[dict]) -> str:
    """某门课去重后的授课教师（按出现次数排序）。"""
    from collections import Counter

    cnt: Counter = Counter()
    for e in events:
        for t in (e.get("teacher") or "").replace("，", ",").split(","):
            t = t.strip()
            if t:
                cnt[t] += 1
    return "、".join(t for t, _ in cnt.most_common(3))


def _owner_of(events: list[dict]) -> str:
    """课表主人：出现次数最多的教师。"""
    from collections import Counter

    cnt: Counter = Counter()
    for e in events:
        for t in (e.get("teacher") or "").replace("，", ",").split(","):
            t = t.strip()
            if t:
                cnt[t] += 1
    return cnt.most_common(1)[0][0] if cnt else ""


def _assign_courses(files: list[str], texts: list[str], courses: list[str], cfg, owner: str = "", course_info: dict[str, str] | None = None):
    """把教案文件归到课程。返回 (归属 dict[索引]=课程, 未识别索引列表)。

    策略：关键词计分 → 结果可疑/有未知时交给大模型 → 仍未知且只有一门课则归入该课，
    否则保持「未识别」，绝不把识别不了的教案硬塞给别的课程。
    """
    names = [os.path.basename(f) for f in files]
    assign: dict[int, str] = {}
    unknown: list[int] = []
    for i, _ in enumerate(files):
        best, best_score = None, 0
        for c in courses:
            s = _score_course(c, names[i], texts[i] or "")
            if s > best_score:
                best, best_score = c, s
        if best and best_score >= 5:
            assign[i] = best
        else:
            unknown.append(i)

    # 多门课时，只要有未识别的、或全部都压在同一门课上，就请大模型复核
    suspicious = len(courses) > 1 and (
        bool(unknown) or (len(files) > 1 and len(set(assign.values())) <= 1)
    )
    if suspicious:
        llm_res = _classify_with_llm(courses, names, texts, cfg, course_info=course_info, owner=owner)
        if llm_res:
            for i in list(assign.keys()) + unknown:
                c = llm_res.get(i)
                if c in courses:
                    assign[i] = c
            unknown = [i for i in range(len(files)) if i not in assign]

    if unknown and len(courses) == 1:
        for i in unknown:
            assign[i] = courses[0]
        unknown = []
    return assign, unknown


def _match_with_llm(course: str, events: list[dict], files: list[str], cfg) -> list[int] | None:
    """返回每个教案文件对应的课次序号（1-based）；失败返回 None。"""
    if not files or not events:
        return None
    ev_lines = []
    for i, e in enumerate(events, 1):
        ev_lines.append(
            f"{i}. 第{e.get('week')}周 {e.get('date')}（{WEEKDAY_LABEL[e.get('weekday', 0)]}）"
            f"{e.get('section')}节 {e.get('startTime')}~{e.get('endTime')}"
        )
    file_lines = []
    for j, f in enumerate(files, 1):
        excerpt = extract_text(f, 600).replace("\n", " ")
        file_lines.append(f"{j}. 文件名：{os.path.basename(f)}\n   内容摘要：{excerpt[:400]}")

    prompt = f"""你是教务助理。下面是「{course}」这门课在课表中的全部课次，以及若干份教案文档。
请把每份教案按【授课内容的先后顺序】对应到相应课次。

【课次列表】
{chr(10).join(ev_lines)}

【教案文件列表】
{chr(10).join(file_lines)}

【要求】
1. 依据教案文件名中的序号、章节编号，以及内容摘要里的章节/知识点顺序判断先后。
2. 一个课次最多对应一份教案，一份教案只能对应一个课次；教案可以少于课次（未匹配到的课次留空）。
3. 仅返回 JSON 数组：[{{"file": 文件编号, "index": 课次编号, "reason": "一句话理由"}}]
"""
    data = chat_json(prompt, system="你是严谨的教务助理，只输出 JSON 数组。", cfg=cfg, timeout=180)
    if not isinstance(data, list):
        return None
    order: list[int] = [0] * len(files)
    used: set[int] = set()
    for item in data:
        try:
            fi = int(item.get("file"))
            ei = int(item.get("index"))
        except (TypeError, ValueError):
            continue
        if 1 <= fi <= len(files) and 1 <= ei <= len(events) and ei not in used:
            order[fi - 1] = ei
            used.add(ei)
    return order if any(order) else None


# ---------- 异步任务与进度（教案处理较慢，前端需要看到当前步骤） ----------
_TASKS: dict[str, dict] = {}
_TASKS_LOCK = threading.Lock()
TASK_TTL = 30 * 60


def _task_new(user_id: int) -> str:
    tid = uuid.uuid4().hex
    with _TASKS_LOCK:
        _TASKS[tid] = {
            "userId": user_id,
            "status": "running",
            "percent": 0,
            "step": "prepare",
            "message": "正在准备…",
            "done": 0,
            "total": 0,
            "result": None,
            "error": "",
            "startedAt": time.time(),
            "finishedAt": 0,
        }
    return tid


def _task_update(tid: str | None, percent=None, step: str = "", message: str = "", done=None, total=None):
    if not tid:
        return
    with _TASKS_LOCK:
        t = _TASKS.get(tid)
        if not t:
            return
        if percent is not None:
            t["percent"] = int(max(0, min(100, percent)))
        if step:
            t["step"] = step
        if message:
            t["message"] = message
        if done is not None:
            t["done"] = done
        if total is not None:
            t["total"] = total


def _task_finish(tid: str | None, result):
    if not tid:
        return
    with _TASKS_LOCK:
        t = _TASKS.get(tid)
        if not t:
            return
        t.update(
            {
                "status": "done",
                "percent": 100,
                "step": "done",
                "message": "处理完成",
                "result": result,
                "finishedAt": time.time(),
            }
        )


def _task_fail(tid: str | None, err):
    if not tid:
        return
    with _TASKS_LOCK:
        t = _TASKS.get(tid)
        if not t:
            return
        t.update(
            {"status": "error", "step": "error", "message": str(err), "error": str(err), "finishedAt": time.time()}
        )


def _task_cleanup():
    now = time.time()
    with _TASKS_LOCK:
        for k in [k for k, v in _TASKS.items() if v.get("finishedAt") and now - v["finishedAt"] > TASK_TTL]:
            _TASKS.pop(k, None)


@router.get("/task/{task_id}")
def get_task(task_id: str, user: dict = Depends(current_user)):
    """查询教案处理任务进度。"""
    _task_cleanup()
    with _TASKS_LOCK:
        t = _TASKS.get(task_id)
        if not t or t.get("userId") != user["id"]:
            raise HTTPException(404, "任务不存在")
        return {k: t.get(k) for k in ("status", "percent", "step", "message", "done", "total", "result", "error")}


@router.post("/upload")
async def upload_plans(
    file: UploadFile = File(...),
    scheduleId: int = Form(...),
    replace: bool = Form(True),
    course: str = Form(""),
    background: bool = Form(True),
    user: dict = Depends(current_user),
):
    if not file.filename.lower().endswith(".zip"):
        raise HTTPException(400, "请上传 .zip 格式的教案压缩包")
    content = await file.read()
    if len(content) > 100 * 1024 * 1024:
        raise HTTPException(400, "压缩包过大（上限 100MB）")
    events = _schedule_events(scheduleId, user["id"])
    if not events:
        raise HTTPException(400, "课表没有课程，请先上传课表")

    if not background:  # 同步模式（供脚本测试）
        return _process_upload(None, user["id"], content, scheduleId, replace, course)

    tid = _task_new(user["id"])
    threading.Thread(
        target=_run_upload, args=(tid, user["id"], content, scheduleId, replace, course), daemon=True
    ).start()
    return {"taskId": tid}


def _run_upload(tid: str, user_id: int, content: bytes, schedule_id: int, replace: bool, course: str):
    try:
        result = _process_upload(tid, user_id, content, schedule_id, replace, course)
        _task_finish(tid, result)
    except HTTPException as e:
        _task_fail(tid, e.detail)
    except Exception as e:  # noqa: BLE001
        _task_fail(tid, str(e))


def _process_upload(
    tid: str | None,
    user_id: int,
    content: bytes,
    schedule_id: int,
    replace: bool,
    course: str,
) -> dict:
    events = _schedule_events(schedule_id, user_id)
    if not events:
        raise HTTPException(400, "课表没有课程，请先上传课表")

    _task_update(tid, percent=3, step="unzip", message="正在解压压缩包…")
    batch = f"{user_id}_{int(time.time() * 1000)}"
    work_dir = os.path.join(BASE_DIR, batch)
    try:
        raw_files = _unzip(content, work_dir)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, f"解压失败：{e}")
    if not raw_files:
        _rmtree(work_dir)
        raise HTTPException(400, "压缩包里没有找到 .doc / .docx 教案文件")
    _task_update(tid, percent=10, step="unzip", message=f"已解压 {len(raw_files)} 个文件")

    cfg = resolve_config(user_id)

    # 旧格式 .doc 先转 .docx（python-docx 只能处理 .docx）
    files: list[str] = []
    bad_doc: list[dict] = []
    _task_update(tid, percent=14, step="convert", message="正在检查文档格式…")
    for i, f in enumerate(raw_files, 1):
        if f.lower().endswith(".docx"):
            files.append(f)
            continue
        _task_update(tid, step="convert", message=f"正在转换旧格式文档（{i}/{len(raw_files)}）：{os.path.basename(f)}")
        converted = ensure_docx(f, work_dir)
        if converted and os.path.exists(converted):
            files.append(converted)
        else:
            bad_doc.append(
                {"file": os.path.basename(f), "reason": "不是有效的 Word 文档，无法转换（建议另存为 .docx）"}
            )
    if not files:
        _rmtree(work_dir)
        raise HTTPException(400, "没有可处理的 .doc / .docx 教案文件")
    files.sort(key=lambda p: _natural_key(os.path.basename(p)))
    _task_update(tid, percent=20, step="convert", message=f"文档就绪，共 {len(files)} 份教案", total=len(files))

    # 课表事件按课程分组（同一天同一节次的多班级行合并为一个课次）
    by_course: dict[str, list[dict]] = {}
    for e in events:
        by_course.setdefault(e.get("course", ""), []).append(e)
    courses = list(by_course.keys())
    for c in courses:
        by_course[c] = _dedup_events(by_course[c])

    owner = _owner_of(events)
    course_info = {c: f"（授课教师：{_teachers_of(by_course[c])}，共 {len(by_course[c])} 个课次）" for c in courses}

    _task_update(tid, percent=25, step="classify", message="正在读取教案内容…")
    texts = [extract_text(f, 3000) for f in files]
    _task_update(tid, percent=30, step="classify", message="正在识别教案所属课程…")
    if course and course in courses:
        # 用户明确指定了课程，直接全部归入，交给大模型仅排顺序
        assign = {i: course for i in range(len(files))}
        unknown = []
    else:
        assign, unknown = _assign_courses(
            files, texts, courses, cfg, owner=owner, course_info=course_info
        )
    if course and course not in courses:
        unknown = list(range(len(files)))
        assign = {}

    course_files: dict[str, list[str]] = {c: [] for c in courses}
    for i, f in enumerate(files):
        c = assign.get(i)
        if c:
            course_files[c].append(f)

    # 覆盖式上传：只清掉「本次压缩包涉及到的课程」的旧教案，避免把其他课程的教案一起删掉
    replaced_count = 0
    if replace:
        for c in [c for c in courses if course_files.get(c)]:
            old = db.query(
                "SELECT id, pdf_path, docx_path FROM teaching_plans WHERE user_id = ? AND schedule_id = ? AND course = ?",
                (user_id, schedule_id, c),
            )
            if not old:
                continue
            db.execute(
                "DELETE FROM teaching_plans WHERE user_id = ? AND schedule_id = ? AND course = ?",
                (user_id, schedule_id, c),
            )
            replaced_count += len(old)
            _purge_files([p for r in old for p in (r["pdf_path"], r["docx_path"])], limit=len(old) * 2)

    matched: list[dict] = []
    unmatched: list[dict] = list(bad_doc)
    pending: list[int] = []
    for name in unknown:
        unmatched.append({"file": os.path.basename(files[name]), "reason": "无法判定所属课程"})

    for course_name in courses:
        evs = by_course[course_name]
        cfiles = course_files.get(course_name, [])
        if not cfiles or not evs:
            continue

        # 课表把课次分成「理论 / 实验」两类；教案文件名也能区分时，分组铺排
        exp_evs = [e for e in evs if _is_exp_kind(e.get("kind", ""))]
        theory_evs = [e for e in evs if not _is_exp_kind(e.get("kind", ""))]
        th_files, ex_files = _split_theory_exp(cfiles)

        pairs: list[tuple[str, dict]] = []
        overflow: list[str] = []
        matched_by = "llm"
        if exp_evs and th_files and ex_files:
            # 教案少于课次时，同一份教案连续复用多次（实验1 占第1、2次实验课…），
            # 保证每一节课都有教案，而不是像大模型排序那样只挑前 N 个课次、剩下的空着
            pairs += _assign_blocks(th_files, theory_evs)
            pairs += _assign_blocks(ex_files, exp_evs)
            matched_by = "kind"
        else:
            _task_update(tid, percent=36, step="match", message=f"正在匹配「{course_name}」的课次顺序…")
            order = _match_with_llm(course_name, evs, cfiles, cfg)
            matched_by = "llm" if order else "filename"
            if not order:
                # 兜底：按文件名顺序依次对应课次
                order = [i + 1 if i < len(evs) else 0 for i in range(len(cfiles))]
            else:
                # 大模型没排上的教案，按文件顺序依次补到剩余空闲课次，避免白白丢失
                used = {o for o in order if o}
                free = [i for i in range(1, len(evs) + 1) if i not in used]
                for fi, v in enumerate(order):
                    if not v and free:
                        order[fi] = free.pop(0)
            for fi, ev_index in enumerate(order):
                if ev_index and ev_index <= len(evs):
                    pairs.append((cfiles[fi], evs[ev_index - 1]))
                else:
                    overflow.append(cfiles[fi])

        for src in overflow:
            # 该课程课次排不下了：仍然登记为「待排课」，之后可用一键纠正重新分配
            pid = db.execute(
                """INSERT INTO teaching_plans
                   (user_id, schedule_id, course, teacher, date, week, section, start_time, end_time,
                    source_file, docx_path, pdf_path, download_name, matched_by)
                   VALUES (?, ?, ?, ?, '', NULL, '', '', '', ?, ?, '', '', 'pending')""",
                (user_id, schedule_id, course_name, _owner_of(events), os.path.basename(src), src),
            )
            unmatched.append(
                {
                    "file": os.path.basename(src),
                    "reason": "该课程课次已排满，已登记为待排课（可在「指定课程重新分配」中处理）",
                }
            )
            pending.append(pid)

        for src, ev in pairs:
            teacher = (ev.get("teacher") or "").split(",")[0].strip()
            date = ev.get("date", "")
            section = ev.get("section", "")
            y, m, d = (date.split("-") + ["", "", ""])[:3]
            download_name = _safe_name(f"{teacher}-{y}-{m}-{d}-{section}节") + ".pdf"
            time_text = f"{date}（{WEEKDAY_LABEL[ev.get('weekday', 0)]}）{ev.get('startTime')}~{ev.get('endTime')}"

            done_n = len(matched) + len(pending) + 1
            _task_update(
                tid,
                percent=40 + int(55 * done_n / max(len(files), 1)),
                step="render",
                message=f"正在生成第 {done_n}/{len(files)} 份教案 PDF：{os.path.basename(src)}",
                done=done_n,
            )
            filled = os.path.join(work_dir, f"filled_{len(matched)}_{os.path.basename(src)}")
            if not filled.lower().endswith(".docx"):
                filled += ".docx"
            pdf_dir = os.path.join(BASE_DIR, "pdf", str(user_id))
            pdf_path = os.path.join(pdf_dir, f"{batch}_{len(matched)}.pdf")
            try:
                fill_teaching_time(src, filled, time_text)
                to_pdf(filled, pdf_path)
            except Exception as e:  # noqa: BLE001
                unmatched.append(
                    {"file": os.path.basename(src), "reason": f"PDF 生成失败：{e}"}
                )
                continue

            pid = db.execute(
                """INSERT INTO teaching_plans
                   (user_id, schedule_id, course, teacher, date, week, section, start_time, end_time,
                    source_file, docx_path, pdf_path, download_name, matched_by)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    user_id, schedule_id, course_name, teacher, date, ev.get("week"), section,
                    ev.get("startTime"), ev.get("endTime"), os.path.basename(src), filled,
                    pdf_path, download_name, matched_by,
                ),
            )
            matched.append(
                {
                    "id": pid,
                    "course": course_name,
                    "date": date,
                    "week": ev.get("week"),
                    "section": section,
                    "teacher": teacher,
                    "sourceFile": os.path.basename(src),
                    "downloadName": download_name,
                    "matchedBy": matched_by,
                    "lessonKind": "实验" if _is_exp_kind(ev.get("kind", "")) else "理论",
                }
            )

    if not matched and not pending:
        _rmtree(work_dir)
        detail = "；".join(f"{u['file']}（{u['reason']}）" for u in unmatched[:3])
        raise HTTPException(400, f"没有教案能匹配到课表课程：{detail or '请检查压缩包内容'}")

    by_course_count: dict[str, int] = {}
    for m in matched:
        by_course_count[m["course"]] = by_course_count.get(m["course"], 0) + 1

    _task_update(tid, percent=98, step="save", message="正在写入教案清单…")
    return {
        "count": len(matched),
        "matched": matched,
        "unmatched": unmatched,
        "pending": len(pending),
        "matchedBy": matched[0]["matchedBy"] if matched else "",
        "byCourse": by_course_count,
        "replaced": replaced_count,
    }


@router.post("/upload-one")
async def upload_one(
    file: UploadFile = File(...),
    scheduleId: int = Form(...),
    course: str = Form(""),
    date: str = Form(""),
    section: str = Form(""),
    startTime: str = Form(""),
    endTime: str = Form(""),
    week: int | None = Form(None),
    weekday: int = Form(0),
    teacher: str = Form(""),
    kind: str = Form(""),
    user: dict = Depends(current_user),
):
    """在课次详情弹窗里直接上传一份教案：转 docx → 填授课时间 → 生成 PDF → 关联到该课次。"""
    name = file.filename or ""
    if not name.lower().endswith(DOC_EXT):
        raise HTTPException(400, "请上传 .doc / .docx 格式的教案文件")
    content = await file.read()
    if len(content) > 50 * 1024 * 1024:
        raise HTTPException(400, "文件过大（上限 50MB）")

    # 课次信息：优先取课表里的真实事件（保证周次/教师/时间准确），其次用前端传参
    ev: dict = {}
    try:
        events = _schedule_events(scheduleId, user["id"])
    except HTTPException:
        events = []
    for e in events:
        if e.get("course") == course and e.get("date") == date and e.get("section") == section:
            ev = e
            break
    if ev:
        date = ev.get("date") or date
        section = ev.get("section") or section
        startTime = ev.get("startTime") or startTime
        endTime = ev.get("endTime") or endTime
        week = ev.get("week") if ev.get("week") is not None else week
        weekday = ev.get("weekday", weekday) or 0
        teacher = (ev.get("teacher") or "").split(",")[0].strip() or teacher
        kind = ev.get("kind") or kind
    if not date or not section:
        raise HTTPException(400, "缺少课次信息（date/section）")

    batch = f"{user['id']}_{int(time.time() * 1000)}"
    work_dir = os.path.join(BASE_DIR, batch)
    os.makedirs(work_dir, exist_ok=True)
    try:
        base = _safe_name(os.path.basename(name)) or "教案.docx"
        src = os.path.join(work_dir, base)
        with open(src, "wb") as f:
            f.write(content)
        if not src.lower().endswith(".docx"):
            converted = ensure_docx(src, work_dir)
            if not converted or not os.path.exists(converted):
                raise HTTPException(400, "不是有效的 Word 文档，无法转换（建议另存为 .docx）")
            src = converted

        y, m, d = (date.split("-") + ["", "", ""])[:3]
        download_name = _safe_name(f"{teacher}-{y}-{m}-{d}-{section}节") + ".pdf"
        time_text = f"{date}（{WEEKDAY_LABEL[weekday]}）{startTime}~{endTime}"
        pdf_dir = os.path.join(BASE_DIR, "pdf", str(user["id"]))
        os.makedirs(pdf_dir, exist_ok=True)
        filled = os.path.join(work_dir, f"filled_{base}")
        if not filled.lower().endswith(".docx"):
            filled += ".docx"
        pdf_path = os.path.join(pdf_dir, f"{batch}_0.pdf")
        try:
            fill_teaching_time(src, filled, time_text)
            to_pdf(filled, pdf_path)
        except HTTPException:
            raise
        except Exception as e:  # noqa: BLE001
            raise HTTPException(400, f"PDF 生成失败：{e}")

        pid = db.execute(
            """INSERT INTO teaching_plans
               (user_id, schedule_id, course, teacher, date, week, section, start_time, end_time,
                source_file, docx_path, pdf_path, download_name, matched_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual')""",
            (
                user["id"], scheduleId, course, teacher, date, week, section,
                startTime, endTime, os.path.basename(name), filled, pdf_path, download_name,
            ),
        )
        return {
            "id": pid,
            "scheduleId": scheduleId,
            "course": course,
            "teacher": teacher,
            "date": date,
            "week": week,
            "section": section,
            "startTime": startTime,
            "endTime": endTime,
            "sourceFile": os.path.basename(name),
            "downloadName": download_name,
            "matchedBy": "manual",
            "lessonKind": "实验" if _is_exp_kind(kind) else "理论",
        }
    except HTTPException:
        _rmtree(work_dir)
        raise
    except Exception as e:  # noqa: BLE001
        _rmtree(work_dir)
        raise HTTPException(400, f"上传失败：{e}")


EXP_KEYWORDS = ("实验", "实训", "上机")


def _is_exp_kind(kind: str) -> bool:
    return any(k in (kind or "") for k in EXP_KEYWORDS)


def _scan_dir(directory: str) -> list[str]:
    """扫描目录下的 .doc / .docx（含一层子目录），按自然序返回。"""
    found: list[str] = []
    for root, _dirs, files in os.walk(directory):
        depth = root[len(directory):].strip(os.sep).count(os.sep)
        if depth > 1:
            continue
        for f in files:
            if f.lower().endswith(DOC_EXT) and not f.startswith("~$"):
                found.append(os.path.join(root, f))
    found.sort(key=lambda p: _natural_key(os.path.basename(p)))
    return found


def _split_theory_exp(files: list[str]) -> tuple[list[str], list[str]]:
    """按文件名把教案分成「理论」与「实验」两组（实验N / 理论N）。"""
    theory: list[str] = []
    exp: list[str] = []
    for f in files:
        base = os.path.basename(f)
        if _is_exp_kind(base):
            exp.append(f)
        else:
            theory.append(f)
    theory.sort(key=lambda p: _natural_key(os.path.basename(p)))
    exp.sort(key=lambda p: _natural_key(os.path.basename(p)))
    return theory, exp


def _assign_blocks(files: list[str], events: list[dict]) -> list[tuple[str, dict]]:
    """把教案按「连续块」分配给课次：教案少于课次时同一教案连续复用多次。

    例：8 份实验教案 / 16 次实验课 → 实验1 占第 1、2 次；实验2 占第 3、4 次……
    """
    out: list[tuple[str, dict]] = []
    if not files or not events:
        return out
    n, k = len(events), len(files)
    base, extra = divmod(n, k)
    idx = 0
    for i, f in enumerate(files):
        size = base + (1 if i < extra else 0)
        for _ in range(size):
            if idx >= n:
                break
            out.append((f, events[idx]))
            idx += 1
    return out


class ImportDirIn(BaseModel):
    directory: str
    scheduleId: int
    course: str = ""
    replace: bool = True
    background: bool = True


@router.post("/import-dir")
def import_dir(body: ImportDirIn, user: dict = Depends(current_user)):
    """从本机目录导入教案：区分理论/实验，按上课顺序对应课次，填授课时间并生成 PDF。"""
    directory = (body.directory or "").strip().strip('"')
    if not directory or not os.path.isdir(directory):
        raise HTTPException(400, f"目录不存在：{directory}")
    if IS_SERVER and not allowed_dir(directory):
        raise HTTPException(403, "服务器模式下只能导入数据目录内的教案文件夹")
    events = _schedule_events(body.scheduleId, user["id"])
    if not events:
        raise HTTPException(400, "课表没有课程，请先上传课表")
    if not body.background:
        return _process_import_dir(None, user["id"], directory, body.scheduleId, body.course, body.replace)
    tid = _task_new(user["id"])
    threading.Thread(
        target=_run_import_dir,
        args=(tid, user["id"], directory, body.scheduleId, body.course, body.replace),
        daemon=True,
    ).start()
    return {"taskId": tid}


def _run_import_dir(tid: str, user_id: int, directory: str, schedule_id: int, course: str, replace: bool):
    try:
        result = _process_import_dir(tid, user_id, directory, schedule_id, course, replace)
        _task_finish(tid, result)
    except HTTPException as e:
        _task_fail(tid, e.detail)
    except Exception as e:  # noqa: BLE001
        _task_fail(tid, str(e))


def _process_import_dir(
    tid: str | None,
    user_id: int,
    directory: str,
    schedule_id: int,
    course: str,
    replace: bool,
) -> dict:
    events = _schedule_events(schedule_id, user_id)
    if not events:
        raise HTTPException(400, "课表没有课程，请先上传课表")

    _task_update(tid, percent=5, step="unzip", message=f"正在扫描目录：{directory}")
    raw_files = _scan_dir(directory)
    if not raw_files:
        raise HTTPException(400, f"目录里没有找到 .doc / .docx 教案文件：{directory}")

    batch = f"{user_id}_{int(time.time() * 1000)}"
    work_dir = os.path.join(BASE_DIR, batch)
    os.makedirs(work_dir, exist_ok=True)

    files: list[str] = []
    bad_doc: list[dict] = []
    for i, f in enumerate(raw_files, 1):
        _task_update(tid, percent=10, step="convert", message=f"正在检查文档（{i}/{len(raw_files)}）：{os.path.basename(f)}")
        if f.lower().endswith(".docx"):
            files.append(f)
            continue
        converted = ensure_docx(f, work_dir)
        if converted and os.path.exists(converted):
            files.append(converted)
        else:
            bad_doc.append({"file": os.path.basename(f), "reason": "不是有效的 Word 文档，无法转换"})
    if not files:
        _rmtree(work_dir)
        raise HTTPException(400, "没有可处理的 .doc / .docx 教案文件")

    # 课程：优先用指定课程，否则结合目录名 + 教案正文判断
    courses = sorted({e.get("course", "") for e in events if e.get("course")})
    target = (course or "").strip()
    if not target:
        texts = [extract_text(f, 3000) for f in files]
        dir_hint = os.path.basename(os.path.abspath(directory).rstrip("\\/"))
        best, best_score = "", 0
        for c in courses:
            score = sum(_score_course(c, os.path.basename(f), t) for f, t in zip(files, texts))
            score += _dir_score(c, dir_hint)
            if score > best_score:
                best, best_score = c, score
        target = best
    if not target:
        _rmtree(work_dir)
        # 带上候选课程，便于前端让用户手动指定后重试
        raise HTTPException(
            400,
            {
                "message": "无法判定教案所属课程，请选择课程后重试",
                "code": "COURSE_UNKNOWN",
                "courses": courses,
                "directory": directory,
            },
        )

    evs = _dedup_events([e for e in events if e.get("course") == target])
    theory_evs = [e for e in evs if not _is_exp_kind(e.get("kind", ""))]
    exp_evs = [e for e in evs if _is_exp_kind(e.get("kind", ""))]
    theory_files, exp_files = _split_theory_exp(files)

    # 若课表没有区分理论/实验，则全部课次当作理论处理
    if not exp_evs:
        theory_evs, exp_evs = evs, []
        theory_files, exp_files = files, []

    pairs: list[tuple[str, dict]] = []
    pairs += _assign_blocks(theory_files, theory_evs)
    pairs += _assign_blocks(exp_files, exp_evs)
    if not pairs:
        _rmtree(work_dir)
        raise HTTPException(400, f"「{target}」在课表里没有可对应的课次")

    if replace:
        old = db.query(
            "SELECT id, pdf_path, docx_path FROM teaching_plans WHERE user_id = ? AND schedule_id = ? AND course = ?",
            (user_id, schedule_id, target),
        )
        if old:
            db.execute(
                "DELETE FROM teaching_plans WHERE user_id = ? AND schedule_id = ? AND course = ?",
                (user_id, schedule_id, target),
            )
            _purge_files([p for r in old for p in (r["pdf_path"], r["docx_path"])])

    owner = _owner_of(events)
    matched: list[dict] = []
    unmatched: list[dict] = list(bad_doc)
    total = len(pairs)
    pdf_dir = os.path.join(BASE_DIR, "pdf", str(user_id))
    used_files = {f for f, _ in pairs}
    for f in files:
        if f not in used_files:
            unmatched.append({"file": os.path.basename(f), "reason": "该课程课次已排满，教案未使用"})

    for i, (src, ev) in enumerate(pairs, 1):
        teacher = (ev.get("teacher") or "").split(",")[0].strip()
        date = ev.get("date", "")
        section = ev.get("section", "")
        y, m, d = (date.split("-") + ["", "", ""])[:3]
        download_name = _safe_name(f"{teacher}-{y}-{m}-{d}-{section}节") + ".pdf"
        # 授课时间沿用教案原有格式：2026年8月25日13时30分-15时05分计2学时
        time_text = format_teaching_time(date, ev.get("startTime", ""), ev.get("endTime", ""), section)
        _task_update(
            tid,
            percent=25 + int(70 * i / max(total, 1)),
            step="render",
            message=f"正在生成第 {i}/{total} 份教案 PDF：{os.path.basename(src)} → {date} {section} 节",
            done=i,
            total=total,
        )
        filled = os.path.join(work_dir, f"filled_{i}_{os.path.basename(src)}")
        if not filled.lower().endswith(".docx"):
            filled += ".docx"
        pdf_path = os.path.join(pdf_dir, f"{batch}_{i}.pdf")
        try:
            fill_teaching_time(src, filled, time_text)
            to_pdf(filled, pdf_path)
        except Exception as e:  # noqa: BLE001
            unmatched.append({"file": os.path.basename(src), "reason": f"PDF 生成失败：{e}"})
            continue
        pid = db.execute(
            """INSERT INTO teaching_plans
               (user_id, schedule_id, course, teacher, date, week, section, start_time, end_time,
                source_file, docx_path, pdf_path, download_name, matched_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                user_id, schedule_id, target, teacher, date, ev.get("week"), section,
                ev.get("startTime"), ev.get("endTime"), os.path.basename(src), filled,
                pdf_path, download_name, "dirname",
            ),
        )
        matched.append(
            {
                "id": pid,
                "course": target,
                "date": date,
                "week": ev.get("week"),
                "section": section,
                "teacher": teacher,
                "sourceFile": os.path.basename(src),
                "downloadName": download_name,
                "matchedBy": "dirname",
                "lessonKind": "实验" if _is_exp_kind(ev.get("kind", "")) else "理论",
            }
        )

    if not matched:
        _rmtree(work_dir)
        detail = "；".join(f"{u['file']}（{u['reason']}）" for u in unmatched[:3])
        raise HTTPException(400, f"没有教案能生成 PDF：{detail}")

    _task_update(tid, percent=98, step="save", message="正在写入教案清单…")
    reused = len(pairs) - len({f for f, _ in pairs})
    return {
        "count": len(matched),
        "matched": matched,
        "unmatched": unmatched,
        "pending": 0,
        "matchedBy": "dirname",
        "byCourse": {target: len(matched)},
        "replaced": 0,
        "directory": directory,
        "theoryFiles": len(theory_files),
        "expFiles": len(exp_files),
        "theoryLessons": len(theory_evs),
        "expLessons": len(exp_evs),
        "reused": reused,
        "owner": owner,
    }


@router.get("")
def list_plans(scheduleId: int | None = None, user: dict = Depends(current_user)):
    sql = """SELECT id, schedule_id AS scheduleId, course, teacher, date, week, section,
                    start_time AS startTime, end_time AS endTime, source_file AS sourceFile,
                    download_name AS downloadName, matched_by AS matchedBy, created_at AS createdAt
             FROM teaching_plans WHERE user_id = ?"""
    params: list = [user["id"]]
    if scheduleId:
        sql += " AND schedule_id = ?"
        params.append(scheduleId)
    sql += " ORDER BY date, section"
    return {"plans": db.query(sql, params)}


@router.get("/{plan_id}/pdf")
def download_pdf(plan_id: int, user: dict = Depends(current_user)):
    row = db.get("SELECT * FROM teaching_plans WHERE id = ? AND user_id = ?", (plan_id, user["id"]))
    if not row:
        raise HTTPException(404, "教案不存在")
    path = _ensure_pdf(row, user["id"])
    if not path:
        raise HTTPException(404, "教案 PDF 已丢失，请在服务器上重新导入该课程教案")
    from urllib.parse import quote

    name = row["download_name"] or f"{row['course']}-{row['date']}.pdf"
    return FileResponse(
        path,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"},
    )


@router.get("/{plan_id}/docx")
def download_docx(plan_id: int, user: dict = Depends(current_user)):
    """下载教案的 Word 源文件（docx，即导入/上传时填好授课时间的那份）。"""
    row = db.get("SELECT * FROM teaching_plans WHERE id = ? AND user_id = ?", (plan_id, user["id"]))
    if not row:
        raise HTTPException(404, "教案不存在")
    path = _resolve_plan_file(row["docx_path"], user["id"], "docx")
    if not path:
        raise HTTPException(404, "教案 Word 源文件已丢失，请在服务器上重新导入该课程教案")
    from urllib.parse import quote

    base = row["download_name"] or f"{row['course']}-{row['date']}"
    if base.lower().endswith(".pdf"):
        base = base[:-4]
    if not base.lower().endswith(".docx"):
        base += ".docx"
    return FileResponse(
        path,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(base)}"},
    )


# 预览要放在无登录依赖的独立路由上：iframe 只能带 query token，不能带 Authorization 头
public_router = APIRouter(prefix="/teaching-plan", tags=["teaching-plan"])


@public_router.get("/{plan_id}/preview")
def preview_pdf(plan_id: int, token: str = ""):
    """浏览器内嵌预览用（iframe 不能带 Authorization 头，改用 query token）。"""
    try:
        payload = decode_token(token)
    except Exception:  # noqa: BLE001
        raise HTTPException(401, "未登录或登录已过期")
    row = db.get(
        "SELECT * FROM teaching_plans WHERE id = ? AND user_id = ?", (plan_id, payload.get("uid"))
    )
    if not row:
        raise HTTPException(404, "教案不存在")
    path = _ensure_pdf(row, payload.get("uid"))
    if not path:
        raise HTTPException(404, "教案 PDF 已丢失，请在服务器上重新导入该课程教案")
    from urllib.parse import quote

    name = row["download_name"] or f"{row['course']}-{row['date']}.pdf"
    return FileResponse(
        path,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f"inline; filename*=UTF-8''{quote(name)}",
            "Cache-Control": "private, max-age=300",
        },
    )


class DownloadZipIn(BaseModel):
    planIds: list[int]


@router.post("/download-zip")
def download_zip(body: DownloadZipIn, user: dict = Depends(current_user)):
    """打包下载多份教案 PDF（按周勾选后批量导出）。"""
    ids = [int(i) for i in (body.planIds or []) if isinstance(i, int) or str(i).isdigit()]
    if not ids:
        raise HTTPException(400, "请选择要下载的教案")
    ids = ids[:500]
    ph = ",".join("?" * len(ids))
    rows = db.query(
        f"SELECT * FROM teaching_plans WHERE user_id = ? AND id IN ({ph}) ORDER BY date, section",
        [user["id"], *ids],
    )
    if not rows:
        raise HTTPException(404, "没有可下载的教案")

    buf = io.BytesIO()
    used: dict[str, int] = {}
    picked: list[sqlite3.Row] = []
    weeks: list[int] = []
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for r in rows:
            path = _ensure_pdf(r, user["id"])
            if not path:
                continue
            name = r["download_name"] or f"{r['course']}-{r['date']}.pdf"
            stem, ext = os.path.splitext(name)
            n = used.get(name, 0)
            used[name] = n + 1
            if n:
                name = f"{stem}_{n + 1}{ext}"
            zf.write(path, name)
            picked.append(r)
            if r["week"] is not None:
                weeks.append(int(r["week"]))
    if not picked:
        raise HTTPException(404, "教案 PDF 已丢失，请重新导入后再下载")

    weeks = sorted(set(weeks))
    if len(weeks) <= 3:
        wk = "_".join(f"第{w}周" for w in weeks)
    else:
        wk = f"第{weeks[0]}周-第{weeks[-1]}周"
    fname = _safe_name(f"教案_{wk}_{len(picked)}份.zip")
    from urllib.parse import quote

    return Response(
        content=buf.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(fname)}"},
    )


class ReassignIn(BaseModel):
    scheduleId: int
    course: str
    background: bool = True


@router.post("/reassign")
def reassign(body: ReassignIn, user: dict = Depends(current_user)):
    """把某个课表下的全部教案重新归入指定课程，并按课次顺序重排（重填授课时间、重新生成 PDF）。

    用于自动识别把教案分错课程时一键纠正。
    """
    events = _schedule_events(body.scheduleId, user["id"])
    by_course: dict[str, list[dict]] = {}
    for e in events:
        by_course.setdefault(e.get("course", ""), []).append(e)
    if body.course not in by_course:
        raise HTTPException(400, f"课表里没有「{body.course}」这门课")

    if not body.background:
        return _process_reassign(None, user["id"], body.scheduleId, body.course)
    tid = _task_new(user["id"])
    threading.Thread(
        target=_run_reassign, args=(tid, user["id"], body.scheduleId, body.course), daemon=True
    ).start()
    return {"taskId": tid}


def _run_reassign(tid: str, user_id: int, schedule_id: int, course: str):
    try:
        result = _process_reassign(tid, user_id, schedule_id, course)
        _task_finish(tid, result)
    except HTTPException as e:
        _task_fail(tid, e.detail)
    except Exception as e:  # noqa: BLE001
        _task_fail(tid, str(e))


def _process_reassign(tid: str | None, user_id: int, schedule_id: int, course: str) -> dict:
    events = _schedule_events(schedule_id, user_id)
    by_course: dict[str, list[dict]] = {}
    for e in events:
        by_course.setdefault(e.get("course", ""), []).append(e)
    if course not in by_course:
        raise HTTPException(400, f"课表里没有「{course}」这门课")
    evs = _dedup_events(by_course[course])

    _task_update(tid, percent=5, step="match", message=f"正在按「{course}」的课次重新排序…")
    rows = db.query(
        """SELECT id, docx_path, source_file FROM teaching_plans
           WHERE user_id = ? AND schedule_id = ?
           ORDER BY (date IS NULL OR date = ''), date, section, id""",
        (user_id, schedule_id),
    )
    if not rows:
        raise HTTPException(400, "该课表下没有教案")

    cfg = resolve_config(user_id)
    # 重新排顺序：交给大模型按授课内容先后给出新顺序，失败则保留当前顺序
    srcs = [r["docx_path"] or r["source_file"] for r in rows]
    order = _match_with_llm(course, evs, srcs, cfg)
    if not order:
        order = [i + 1 if i < len(evs) else 0 for i in range(len(rows))]
    _task_update(tid, percent=15, step="render", message="正在重新生成教案 PDF…", total=len(rows))

    updated, unmatched = 0, []
    pdf_dir = os.path.join(BASE_DIR, "pdf", str(user_id))
    os.makedirs(pdf_dir, exist_ok=True)
    for i, row in enumerate(rows, 1):
        idx = order[i - 1] if i - 1 < len(order) else 0
        _task_update(
            tid,
            percent=15 + int(80 * i / max(len(rows), 1)),
            step="render",
            message=f"正在生成第 {i}/{len(rows)} 份教案 PDF：{row['source_file']}",
            done=i,
        )
        if not idx or idx > len(evs):
            unmatched.append(row["source_file"])
            continue
        ev = evs[idx - 1]
        teacher = (ev.get("teacher") or "").split(",")[0].strip()
        date, section = ev.get("date", ""), ev.get("section", "")
        y, m, d = (date.split("-") + ["", "", ""])[:3]
        download_name = _safe_name(f"{teacher}-{y}-{m}-{d}-{section}节") + ".pdf"
        time_text = f"{date}（{WEEKDAY_LABEL[ev.get('weekday', 0)]}）{ev.get('startTime')}~{ev.get('endTime')}"
        src = row["docx_path"] or ""
        if not src or not os.path.exists(src):
            unmatched.append(f"{row['source_file']}（原始文件已丢失）")
            continue
        filled = os.path.join(os.path.dirname(src), f"re_{i}_{os.path.basename(src)}")
        pdf_path = os.path.join(pdf_dir, f"re_{user_id}_{row['id']}.pdf")
        try:
            # 用最初上传的原件重新填时间，避免叠加多次填写
            origin = _origin_docx(row, user_id)
            fill_teaching_time(origin or src, filled, time_text)
            to_pdf(filled, pdf_path)
        except Exception as e:  # noqa: BLE001
            unmatched.append(f"{row['source_file']}（PDF 生成失败：{e}）")
            continue
        db.execute(
            """UPDATE teaching_plans SET course=?, teacher=?, date=?, week=?, section=?,
               start_time=?, end_time=?, pdf_path=?, download_name=?, matched_by='manual'
               WHERE id=? AND user_id=?""",
            (
                course, teacher, date, ev.get("week"), section, ev.get("startTime"),
                ev.get("endTime"), pdf_path, download_name, row["id"], user_id,
            ),
        )
        updated += 1

    _task_update(tid, percent=98, step="save", message="正在写入教案清单…")
    return {"updated": updated, "unmatched": unmatched, "course": course}


def _origin_docx(row, user_id: int) -> str | None:
    """找到该教案最初上传的原件（未填写过授课时间的版本）。"""
    filled = row["docx_path"] or ""
    base = os.path.basename(filled)
    for prefix in ("re_", "filled_"):
        if base.startswith(prefix):
            base = base[len(prefix):]
            while base[:1].isdigit() or base.startswith("_"):
                base = base.lstrip("0123456789_")
    work_dir = os.path.dirname(filled)
    candidate = os.path.join(work_dir, base)
    return candidate if os.path.exists(candidate) else None


def _rmtree(path: str) -> None:
    """删除目录（同 _rm：清理失败绝不影响接口返回）。"""
    try:
        shutil.rmtree(path, ignore_errors=True)
    except BaseException:  # noqa: BLE001
        pass


def _rm(path: str) -> bool:
    """删除单个文件。

    文件删除只是「顺手清理」，绝不能影响接口返回。注意某些运行环境会给 os.remove
    注入批量删除保护并抛 SystemExit（BaseException 的子类，except Exception 抓不到），
    所以这里必须兜住 BaseException。
    """
    try:
        if path and os.path.exists(path):
            os.remove(path)
            return True
    except BaseException:  # noqa: BLE001  # 含 SystemExit：清理失败不能让接口崩掉
        return False
    return False


def _purge_files(paths, limit: int = 8) -> int:
    """清理教案的物理文件。

    注意：一次请求里最多删 limit 个文件，避免批量删除过多文件；
    剩余文件会在后续清理时继续删除，不影响业务数据。
    """
    n = 0
    for p in paths:
        if n >= limit:
            break
        if _rm(p):
            n += 1
        else:
            # 删除被拦截（如批量删除保护）时立即停止，避免反复触发保护
            break
    return n


@router.delete("/all")
def clear_plans(scheduleId: int, user: dict = Depends(current_user)):
    """清空某个课表下的全部教案（重新上传前用）。"""
    rows = db.query(
        "SELECT id, pdf_path, docx_path FROM teaching_plans WHERE user_id = ? AND schedule_id = ?",
        (user["id"], scheduleId),
    )
    db.execute("DELETE FROM teaching_plans WHERE user_id = ? AND schedule_id = ?", (user["id"], scheduleId))
    _purge_files([p for r in rows for p in (r["pdf_path"], r["docx_path"])])
    return {"deleted": len(rows)}


@router.delete("/by-course")
def delete_plans_by_course(scheduleId: int, course: str, user: dict = Depends(current_user)):
    """删除某门课程的全部教案（换一版教案重新导入前用）。"""
    name = (course or "").strip()
    if not name:
        raise HTTPException(400, "请指定要删除的课程")
    rows = db.query(
        "SELECT id, pdf_path, docx_path FROM teaching_plans WHERE user_id = ? AND schedule_id = ? AND course = ?",
        (user["id"], scheduleId, name),
    )
    if not rows:
        return {"deleted": 0, "course": name}
    db.execute(
        "DELETE FROM teaching_plans WHERE user_id = ? AND schedule_id = ? AND course = ?",
        (user["id"], scheduleId, name),
    )
    paths = [p for r in rows for p in (r["pdf_path"], r["docx_path"])]
    _purge_files(paths, limit=len(paths))
    return {"deleted": len(rows), "course": name}


@router.delete("/{plan_id}")
def delete_plan(plan_id: int, user: dict = Depends(current_user)):
    row = db.get("SELECT * FROM teaching_plans WHERE id = ? AND user_id = ?", (plan_id, user["id"]))
    if row:
        for p in (row["pdf_path"], row["docx_path"]):
            _rm(p)
    db.execute("DELETE FROM teaching_plans WHERE id = ? AND user_id = ?", (plan_id, user["id"]))
    return {"ok": True}
