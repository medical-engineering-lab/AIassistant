"""教学周历：上传周历 → 解析入库 → 回填章节空缺学时。
周历里带的是「理论课时 / 实验课时 / 课程名称 / 掌握内容 / 了解内容」，
本模块负责把这些课时补进 chapters（试卷统计页「按考核内容统计」的学时列），
只填空缺的章节，已经填过的不动。

周历按「第X章」聚合到同名章节；实验课没有章节号时，先按内容关键词反查章节
（实验1 讲白盒测试 → 第二章），查不到才归入最近的前序章节。
"""
import re
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

from .. import db
from ..auth import current_user
from ..syllabus_parser import build_template, chapter_key_of, chapter_title_of, parse_syllabus

router = APIRouter(prefix="/syllabus", tags=["syllabus"], dependencies=[Depends(current_user)])

MAX_BYTES = 20 * 1024 * 1024
ALLOWED_EXT = (".xlsx", ".xlsm", ".docx")

ITEM_FIELDS = (
    "syllabus_id",
    "user_id",
    "week",
    "course",
    "topic",
    "theory_hours",
    "experiment_hours",
    "master_content",
    "understand_content",
)


def _load_items(syllabus_id: int, user_id: int) -> list[dict]:
    return db.query(
        """SELECT id, week, course, topic, theory_hours AS theoryHours,
                  experiment_hours AS experimentHours,
                  master_content AS masterContent, understand_content AS understandContent
           FROM syllabus_items WHERE syllabus_id = ? AND user_id = ? ORDER BY week, id""",
        (syllabus_id, user_id),
    )


def _summary(items: list[dict]) -> dict:
    return {
        "itemCount": len(items),
        "theoryHours": sum(i.get("theoryHours") or 0 for i in items),
        "experimentHours": sum(i.get("experimentHours") or 0 for i in items),
        "totalHours": sum((i.get("theoryHours") or 0) + (i.get("experimentHours") or 0) for i in items),
    }


@router.post("/upload")
async def upload_syllabus(
    file: UploadFile = File(...),
    name: str | None = Form(None),
    course: str | None = Form(None),
    user: dict = Depends(current_user),
):
    if not file.filename.lower().endswith(ALLOWED_EXT):
        raise HTTPException(400, "仅支持 .xlsx / .xlsm / .docx 周历文件")
    content = await file.read()
    if len(content) > MAX_BYTES:
        raise HTTPException(400, "文件过大（上限 20MB）")
    try:
        parsed = parse_syllabus(content, course or "", file.filename or "")
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, f"周历解析失败：{e}")

    items = parsed["items"]
    syllabus_name = (name or "").strip() or file.filename.rsplit(".", 1)[0][:60]
    sid = db.execute(
        """INSERT INTO syllabi (user_id, name, file_name, course_name, item_count)
           VALUES (?, ?, ?, ?, ?)""",
        (
            user["id"],
            syllabus_name,
            file.filename,
            parsed["courses"][0] if len(parsed["courses"]) == 1 else (course or None),
            len(items),
        ),
    )
    db.executemany(
        f"INSERT INTO syllabus_items ({', '.join(ITEM_FIELDS)}) VALUES ({', '.join('?' * len(ITEM_FIELDS))})",
        [
            (
                sid,
                user["id"],
                i["week"],
                i["course"],
                i["topic"],
                i["theoryHours"],
                i["experimentHours"],
                i["masterContent"],
                i["understandContent"],
            )
            for i in items
        ],
    )
    return {
        "id": sid,
        "name": syllabus_name,
        "weeks": parsed["weeks"],
        "courses": parsed["courses"],
        # 周历里省略「（2h）」而按一次课 2 学时补齐的行数，提示用户核对
        "defaultedHours": sum(1 for i in items if i.get("hoursDefaulted")),
        **_summary(items),
    }


@router.get("/template")
def download_template():
    """周历模板：周次 / 课程名称 / 教学内容 / 理论课时 / 实验课时 / 掌握内容 / 了解内容。"""
    data = build_template()
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="syllabus_template.xlsx"'},
    )


@router.get("")
def list_syllabi(user: dict = Depends(current_user)):
    rows = db.query(
        """SELECT s.id, s.name, s.file_name AS fileName, s.course_name AS courseName,
                  s.item_count AS itemCount, s.created_at AS createdAt,
                  COALESCE(SUM(i.theory_hours), 0) AS theoryHours,
                  COALESCE(SUM(i.experiment_hours), 0) AS experimentHours
           FROM syllabi s LEFT JOIN syllabus_items i ON i.syllabus_id = s.id
           WHERE s.user_id = ? GROUP BY s.id ORDER BY s.id DESC""",
        (user["id"],),
    )
    for r in rows:
        r["totalHours"] = (r["theoryHours"] or 0) + (r["experimentHours"] or 0)
    return {"syllabi": rows}


@router.get("/{syllabus_id}")
def get_syllabus(syllabus_id: int, user: dict = Depends(current_user)):
    row = db.get("SELECT * FROM syllabi WHERE id = ? AND user_id = ?", (syllabus_id, user["id"]))
    if not row:
        raise HTTPException(404, "周历不存在")
    items = _load_items(syllabus_id, user["id"])
    return {
        "syllabus": {
            "id": row["id"],
            "name": row["name"],
            "fileName": row["file_name"],
            "courseName": row["course_name"],
            "createdAt": row["created_at"],
        },
        "items": items,
        **_summary(items),
    }


@router.delete("/{syllabus_id}")
def delete_syllabus(syllabus_id: int, user: dict = Depends(current_user)):
    db.execute("DELETE FROM syllabus_items WHERE syllabus_id = ? AND user_id = ?", (syllabus_id, user["id"]))
    db.execute("DELETE FROM syllabi WHERE id = ? AND user_id = ?", (syllabus_id, user["id"]))
    return {"ok": True}


def _chapter_core(title: str) -> str:
    """章节标题去掉「第X章」后的核心词：「第二章 白盒测试」→「白盒测试」。"""
    t = re.sub(r"第\s*[一二三四五六七八九十百\d]+\s*章", "", title or "")
    return re.sub(r"[\s:：、,，.。()（）\-—]", "", t)


def _guess_chapter(text: str, chapters: list[dict]) -> str | None:
    """实验课没有章节号时，用内容里的关键词反查归属章节（如实验1 讲白盒测试 → 第二章）。"""
    for c in chapters:
        core = _chapter_core(c["title"])
        if len(core) >= 2 and core in text:
            k = chapter_key_of(c["title"])
            if k:
                return k
    return None


def _norm_name(s: str) -> str:
    """课程名归一化：去掉空格、书名号、括号与常见标点，便于「医学信息技术」对上「《医学信息技术》(1班)」。"""
    s = re.sub(r"[《》〈〉\[\]【】（）()\s·、,，。.:：;；\-—_/]", "", s or "")
    return s.lower()


def _find_course(user_id: int, cname: str) -> dict | None:
    """匹配题库课程：精确名 → 归一化后相等 → 互相包含（课表里的课程名常带班级/后缀）。"""
    cname = (cname or "").strip()
    if not cname:
        return None
    row = db.get("SELECT id, name FROM courses WHERE user_id = ? AND name = ?", (user_id, cname))
    if row:
        return row
    nc = _norm_name(cname)
    if not nc:
        return None
    for r in db.query("SELECT id, name FROM courses WHERE user_id = ? ORDER BY id", (user_id,)):
        nr = _norm_name(r["name"])
        if nr and (nr == nc or nc in nr or nr in nc):
            return r
    return None


def _create_course_with_chapters(user_id: int, name: str, rows: list[dict]) -> dict:
    """周历里的课程在题库中不存在时，按周历的「第X章」自动建课程 + 章节。"""
    cid = db.execute(
        """INSERT INTO courses (user_id, name, description, created_at)
           VALUES (?, ?, '', datetime('now','localtime'))""",
        (user_id, name),
    )
    titles: dict[str, str] = {}
    order: list[str] = []
    for it in rows:
        key = chapter_key_of(it.get("topic") or "")
        if key is None or key in titles:
            continue
        titles[key] = chapter_title_of(it.get("topic") or "") or f"第{key}章"
        order.append(key)
    for n, k in enumerate(order, start=1):
        db.execute(
            """INSERT INTO chapters (course_id, title, order_no, created_at)
               VALUES (?, ?, ?, datetime('now','localtime'))""",
            (cid, titles[k], n),
        )
    return {"id": cid, "name": name, "createdChapters": len(order)}


def _aggregate(rows: list[dict], chapters: list[dict]) -> dict[str, dict]:
    """按章节聚合课时。

    两种周历写法要分开处理：
      - 周历里写了「第X章」：无章节号的行（实验 / 综合应用）按周历顺序跟随最近的前序章节。
        不能靠内容关键词反查——「综合应用」会因为它提到了某一章的内容而被归错章。
      - 周历完全没有章节号（Excel 模板只有「教学内容」）：只能按内容关键词反查章节名。
    """
    numbered = any(chapter_key_of(it.get("topic") or "") for it in rows)
    agg: dict[str, dict] = {}
    last_key: str | None = None
    for it in rows:
        key = chapter_key_of(it.get("topic") or "")
        if key is None:
            blob = f"{it.get('topic') or ''} {it.get('masterContent') or ''} {it.get('understandContent') or ''}"
            if numbered:
                key = last_key or _guess_chapter(blob, chapters)
            else:
                key = _guess_chapter(blob, chapters) or last_key
        if key is None:
            continue
        last_key = key
        a = agg.setdefault(key, {"theory": 0, "exp": 0, "topics": [], "weeks": []})
        a["theory"] += it.get("theoryHours") or 0
        a["exp"] += it.get("experimentHours") or 0
        if it.get("topic") and it["topic"] not in a["topics"]:
            a["topics"].append(it["topic"])
        if it.get("week") and it["week"] not in a["weeks"]:
            a["weeks"].append(it["week"])
    return agg


def _write_chapter(ch: dict, course_name: str, a: dict) -> dict:
    t, e = a["theory"], a["exp"]
    db.execute(
        "UPDATE chapters SET hours = ?, theory_hours = ?, experiment_hours = ? WHERE id = ?",
        (t + e, t, e, ch["id"]),
    )
    return {
        "chapterId": ch["id"],
        "chapter": ch["title"],
        "course": course_name,
        "week": a["weeks"][0] if a["weeks"] else None,
        "hours": t + e,
        "theoryHours": t,
        "experimentHours": e,
        "topics": "、".join(a["topics"][:3]),
    }


def _apply_to_course(
    course: dict,
    rows: list[dict],
    overwrite: bool,
    updated: list[dict],
    skipped: list[dict],
    allow_order_fallback: bool = False,
) -> None:
    """把 rows 的课时回填进 course 的章节（只填空缺的，overwrite=true 时全部覆盖）。

    allow_order_fallback：章节号完全对不上时，是否按周历章节顺序依次填入。
    只有用户在「回填到」里**显式指定**了目标课程才允许——此时确实是「这份周历就属于这门课」，
    顺序兜底比空着有用；自动匹配时不能这么干，否则容易把学时填到不相干的章节上。
    """
    chapters = db.query(
        """SELECT id, title, hours, theory_hours AS theoryHours, experiment_hours AS experimentHours
           FROM chapters WHERE course_id = ? ORDER BY order_no, id""",
        (course["id"],),
    )
    if not chapters:
        skipped.append({"course": course["name"], "reason": "该课程还没有章节"})
        return
    targets = chapters if overwrite else [c for c in chapters if not (c["hours"] or 0)]
    if not targets:
        skipped.append({"course": course["name"], "reason": "章节学时已全部填写（如需覆盖请勾选覆盖）"})
        return

    agg = _aggregate(rows, chapters)
    if agg:
        used: set[str] = set()
        for ch in targets:
            ck = chapter_key_of(ch["title"])
            a = agg.get(ck) if ck else None
            if not a:
                continue
            used.add(ck or "")
            updated.append(_write_chapter(ch, course["name"], a))

        if not updated:
            if allow_order_fallback:
                # 章节号完全对不上（周历章节标题写法不同 / 指定到了另一门课）
                # → 按周历章节顺序依次填给空缺章节，保证「有学时总比空着好」
                ordered = sorted(agg.items(), key=lambda kv: int(kv[0]) if kv[0].isdigit() else 999)
                for ch, (k, a) in zip(targets, ordered):
                    used.add(k)
                    updated.append(_write_chapter(ch, course["name"], a))
                if len(ordered) != len(targets):
                    skipped.append(
                        {
                            "course": course["name"],
                            "reason": f"周历章节与课程章节对不上，已按周历顺序依次填入（周历 {len(ordered)} 个 / 章节 {len(targets)} 个，请核对）",
                        }
                    )
            else:
                missing = [ch["title"] for ch in targets]
                shown = "、".join(f"「{x}」" for x in missing[:3])
                if len(missing) > 3:
                    shown += f" 等 {len(missing)} 个"
                skipped.append(
                    {
                        "course": course["name"],
                        "reason": f"周历里没有{shown}对应的内容（章节对不上时可在「回填到」里指定课程，或勾选覆盖）",
                    }
                )

        extra = [k for k in agg if k not in used]
        if extra and updated:
            skipped.append(
                {"course": course["name"], "reason": f"周历另有 {len(extra)} 个章节在本课程里没有对应章节（未使用）"}
            )
    else:
        # 周历完全没有章节线索（例如 Excel 模板只写了周次）→ 按周次顺序一一对应
        for ch, it in zip(targets, rows):
            t = it["theoryHours"] or 0
            e = it["experimentHours"] or 0
            db.execute(
                "UPDATE chapters SET hours = ?, theory_hours = ?, experiment_hours = ? WHERE id = ?",
                (t + e, t, e, ch["id"]),
            )
            updated.append(
                {
                    "chapterId": ch["id"],
                    "chapter": ch["title"],
                    "course": course["name"],
                    "week": it["week"],
                    "hours": t + e,
                    "theoryHours": t,
                    "experimentHours": e,
                    "topics": it["topic"] or "",
                }
            )
        if len(rows) > len(targets):
            skipped.append(
                {"course": course["name"], "reason": f"周历 {len(rows)} 行 > 空缺章节 {len(targets)} 个，多余行未使用"}
            )
        elif len(rows) < len(targets):
            skipped.append(
                {"course": course["name"], "reason": f"还有 {len(targets) - len(rows)} 个章节没有对应的周历行"}
            )


@router.post("/{syllabus_id}/apply-hours")
def apply_hours(
    syllabus_id: int,
    body: dict | None = None,
    overwrite: bool = False,
    user: dict = Depends(current_user),
):
    """把周历的理论/实验课时回填到章节学时。

    匹配课程的三级策略：
      1. body.courseId —— 用户在「目标课程」里显式指定；
      2. 周历里的课程名（精确 → 归一化 → 互相包含）；
      3. body.createCourse=true —— 题库里没有这门课时，按周历的「第X章」自动建课建章节。

    只填 hours 为空/0 的章节（overwrite=true 时全部覆盖）。
    章节号对不上时会按周历章节顺序兜底分配，并在 skipped 里提示核对。
    """
    row = db.get("SELECT * FROM syllabi WHERE id = ? AND user_id = ?", (syllabus_id, user["id"]))
    if not row:
        raise HTTPException(404, "周历不存在")
    body = body or {}
    if body.get("overwrite"):
        overwrite = True
    course_id = body.get("courseId")
    create_course = bool(body.get("createCourse"))

    items = _load_items(syllabus_id, user["id"])
    if not items:
        raise HTTPException(400, "周历没有任何明细行")

    updated: list[dict] = []
    skipped: list[dict] = []
    created: list[dict] = []

    # 1) 显式指定目标课程：整份周历都归到这门课
    if course_id:
        course = db.get("SELECT id, name FROM courses WHERE id = ? AND user_id = ?", (course_id, user["id"]))
        if not course:
            raise HTTPException(404, "指定的目标课程不存在")
        # 用户显式指定了归属课程 → 允许章节号对不上时按顺序兜底
        _apply_to_course(course, items, overwrite, updated, skipped, allow_order_fallback=True)
        return _result(updated, skipped, created)

    by_course: dict[str, list[dict]] = {}
    for it in items:
        by_course.setdefault(it["course"] or "", []).append(it)

    for cname, rows in by_course.items():
        course = _find_course(user["id"], cname)
        if not course:
            if create_course and cname:
                course = _create_course_with_chapters(user["id"], cname, rows)
                created.append({"course": course["name"], "chapters": course["createdChapters"]})
            else:
                skipped.append(
                    {
                        "course": cname or "—",
                        "reason": "题库里没有这门课程，请在「目标课程」里指定，或点「新建课程并回填」",
                    }
                )
                continue
        _apply_to_course(course, rows, overwrite, updated, skipped)

    return _result(updated, skipped, created)


def _result(updated: list[dict], skipped: list[dict], created: list[dict]) -> dict:
    return {
        "updated": updated,
        "skipped": skipped,
        "created": created,
        "summary": {
            "courses": len({u["course"] for u in updated}),
            "chapters": len(updated),
            "theoryHours": sum(u["theoryHours"] for u in updated),
            "experimentHours": sum(u["experimentHours"] for u in updated),
            "totalHours": sum(u["hours"] for u in updated),
        },
    }
