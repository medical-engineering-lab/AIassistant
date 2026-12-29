"""课程表：上传教务系统导出的课表 Excel，按日历展示。"""
import json
import re

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

from .. import db
from ..auth import current_user
from ..schedule_parser import parse_schedule
from ..schedule_template import build_schedule_template

router = APIRouter(prefix="/schedule", tags=["schedule"], dependencies=[Depends(current_user)])

# 归为「实验学时」的课程类型；其余（理论等）算理论学时
EXP_KINDS = ("实验", "上机", "实践", "实训", "实习", "操作")


@router.post("/upload")
async def upload_schedule(
    file: UploadFile = File(...),
    name: str | None = Form(None),
    year: int | None = Form(None),
    user: dict = Depends(current_user),
):
    if not file.filename.lower().endswith((".xlsx", ".xlsm")):
        raise HTTPException(400, "仅支持 .xlsx / .xlsm 课表文件")
    content = await file.read()
    if len(content) > 20 * 1024 * 1024:
        raise HTTPException(400, "文件过大（上限 20MB）")
    try:
        parsed = parse_schedule(content, year)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, f"课表解析失败：{e}")
    if not parsed["events"]:
        raise HTTPException(400, "未解析到任何课程，请确认是教务系统导出的课表 Excel")

    schedule_name = (name or "").strip()
    if not schedule_name:
        # 用文件名推断，如「2026-2027学年第一学期_教师课表_合并」→ 保留主体
        base = file.filename.rsplit(".", 1)[0]
        schedule_name = base[:60]
    schedule_id = db.execute(
        """INSERT INTO schedules (user_id, name, file_name, year, event_count, events)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (
            user["id"],
            schedule_name,
            file.filename,
            parsed["events"][0]["date"][:4] if parsed["events"] else None,
            len(parsed["events"]),
            json.dumps(parsed["events"], ensure_ascii=False),
        ),
    )
    return {
        "id": schedule_id,
        "name": schedule_name,
        "eventCount": len(parsed["events"]),
        "weeks": parsed["weeks"],
    }


@router.get("/template")
def download_schedule_template():
    """课表模板：周次 × 星期 × 节次 网格（附「填写说明」表）。"""
    data = build_schedule_template()
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="schedule_template.xlsx"'},
    )


@router.get("")
def list_schedules(user: dict = Depends(current_user)):
    rows = db.query(
        """SELECT id, name, file_name AS fileName, year, event_count AS eventCount, created_at AS createdAt
           FROM schedules WHERE user_id = ? ORDER BY id DESC""",
        (user["id"],),
    )
    return {"schedules": rows}


def _lesson_hours(section: str) -> int:
    """节次 → 学时：'1-2' 计 2 学时，单节计 1 学时。"""
    nums = re.findall(r"\d+", section or "")
    if len(nums) >= 2:
        a, b = int(nums[0]), int(nums[1])
        if b >= a:
            return b - a + 1
    return 1


def _is_exp(kind: str) -> bool:
    k = kind or ""
    return any(x in k for x in EXP_KINDS)


@router.get("/stats")
def schedule_stats(scheduleId: int | None = None, user: dict = Depends(current_user)):
    """学时统计：总理论学时 / 总实验学时，以及各课程的理论与实验学时。

    同一门课同一天同一节次同一地点的重复行（多班级/多份课表）只计一次。
    """
    sql = "SELECT id, name, events FROM schedules WHERE user_id = ?"
    params: list = [user["id"]]
    if scheduleId:
        sql += " AND id = ?"
        params.append(scheduleId)
    rows = db.query(sql + " ORDER BY id", params)

    seen: set[tuple] = set()
    by_course: dict[str, dict] = {}
    total = {"theoryHours": 0, "experimentHours": 0, "totalHours": 0, "lessons": 0,
             "theoryLessons": 0, "experimentLessons": 0}

    for row in rows:
        try:
            events = json.loads(row["events"] or "[]")
        except Exception:  # noqa: BLE001
            events = []
        for e in events:
            key = (e.get("course", ""), e.get("date", ""), e.get("section", ""), e.get("location", ""))
            if key in seen:
                continue
            seen.add(key)
            hours = _lesson_hours(e.get("section", ""))
            course = e.get("course", "") or "—"
            c = by_course.setdefault(
                course,
                {"course": course, "theoryHours": 0, "experimentHours": 0, "totalHours": 0, "lessons": 0,
                 "theoryLessons": 0, "experimentLessons": 0},
            )
            c["lessons"] += 1
            c["totalHours"] += hours
            total["lessons"] += 1
            total["totalHours"] += hours
            if _is_exp(e.get("kind", "")):
                c["experimentHours"] += hours
                c["experimentLessons"] += 1
                total["experimentHours"] += hours
                total["experimentLessons"] += 1
            else:
                c["theoryHours"] += hours
                c["theoryLessons"] += 1
                total["theoryHours"] += hours
                total["theoryLessons"] += 1

    courses = sorted(by_course.values(), key=lambda c: -c["totalHours"])
    return {
        "schedules": [{"id": r["id"], "name": r["name"]} for r in rows],
        "total": total,
        "byCourse": courses,
    }


@router.get("/{schedule_id}")
def get_schedule(schedule_id: int, user: dict = Depends(current_user)):
    row = db.get("SELECT * FROM schedules WHERE id = ? AND user_id = ?", (schedule_id, user["id"]))
    if not row:
        raise HTTPException(404, "课表不存在")
    try:
        events = json.loads(row["events"] or "[]")
    except Exception:  # noqa: BLE001
        events = []
    return {
        "schedule": {
            "id": row["id"],
            "name": row["name"],
            "fileName": row["file_name"],
            "year": row["year"],
            "eventCount": row["event_count"],
            "createdAt": row["created_at"],
        },
        "events": events,
    }


@router.delete("/{schedule_id}")
def delete_schedule(schedule_id: int, user: dict = Depends(current_user)):
    db.execute("DELETE FROM schedules WHERE id = ? AND user_id = ?", (schedule_id, user["id"]))
    return {"ok": True}
