from fastapi import APIRouter, Depends

from .. import db
from ..auth import current_user
from .schedules import schedule_stats

router = APIRouter(prefix="/stats", tags=["stats"], dependencies=[Depends(current_user)])

HOUR_KEYS = (
    "theoryHours",
    "experimentHours",
    "totalHours",
    "lessons",
    "theoryLessons",
    "experimentLessons",
)


def _hours_by_course(user: dict) -> tuple[list[dict], dict]:
    """课表学时（各课程 + 合计）；无课表时返回空。"""
    try:
        st = schedule_stats(None, user)
    except Exception:  # noqa: BLE001
        return [], {}
    return st.get("byCourse") or [], st.get("total") or {}


def _match_hours(items: list[dict], name: str) -> dict:
    out = {k: 0 for k in HOUR_KEYS}
    out["matchedName"] = None
    hit = next((c for c in items if c.get("course") == name), None)
    if not hit:
        hit = next((c for c in items if name and (name in c.get("course", "") or c.get("course", "") in name)), None)
    if not hit:
        return out
    for k in HOUR_KEYS:
        out[k] = hit.get(k, 0)
    out["matchedName"] = hit.get("course")
    return out


@router.get("/course-hours")
def course_hours(user: dict = Depends(current_user)):
    """每门题库课程 + 课表理论/实验学时 + 章节 / 知识点 / 题量。"""
    uid = user["id"]
    items, total = _hours_by_course(user)
    rows = db.query(
        """SELECT c.id, c.name,
                  (SELECT COUNT(*) FROM chapters ch WHERE ch.course_id = c.id) AS chapterCount,
                  (SELECT COUNT(*) FROM knowledge_points kp WHERE kp.course_id = c.id) AS kpCount,
                  (SELECT COUNT(*) FROM questions q WHERE q.course_id = c.id) AS questionCount
           FROM courses c WHERE c.user_id = ? ORDER BY c.id""",
        (uid,),
    )
    courses = []
    for r in rows:
        courses.append({**r, **_match_hours(items, r["name"])})
    return {
        "courses": courses,
        "total": total,
        "hasSchedule": bool(items),
    }


@router.get("")
def stats(user: dict = Depends(current_user)):
    uid = user["id"]
    total_kp = db.get(
        "SELECT COUNT(*) n FROM knowledge_points kp JOIN courses c ON c.id = kp.course_id WHERE c.user_id = ?",
        (uid,),
    )["n"]
    kp_with_questions = db.get(
        """SELECT COUNT(DISTINCT kp.id) n FROM knowledge_points kp
           JOIN courses c ON c.id = kp.course_id
           JOIN questions q ON q.knowledge_point_id = kp.id
           WHERE c.user_id = ?""",
        (uid,),
    )["n"]
    coverage = round(kp_with_questions / total_kp * 100) if total_kp else 0
    total_questions = db.get("SELECT COUNT(*) n FROM questions WHERE user_id = ?", (uid,))["n"]
    course_count = db.get("SELECT COUNT(*) n FROM courses WHERE user_id = ?", (uid,))["n"]
    type_dist = db.query(
        "SELECT type, COUNT(*) n FROM questions WHERE user_id = ? GROUP BY type", (uid,)
    )
    diff_dist = db.query(
        "SELECT difficulty, COUNT(*) n FROM questions WHERE user_id = ? GROUP BY difficulty", (uid,)
    )
    ability_dist = db.query(
        "SELECT COALESCE(ability,'未标注') ability, COUNT(*) n FROM questions WHERE user_id = ? GROUP BY ability",
        (uid,),
    )
    by_course = db.query(
        """SELECT c.id, c.name, COUNT(q.id) n FROM courses c
           LEFT JOIN questions q ON q.course_id = c.id
           WHERE c.user_id = ? GROUP BY c.id ORDER BY n DESC""",
        (uid,),
    )
    low_coverage = db.query(
        """SELECT kp.id, kp.name, c.name AS course, COUNT(q.id) n
           FROM knowledge_points kp JOIN courses c ON c.id = kp.course_id
           LEFT JOIN questions q ON q.knowledge_point_id = kp.id
           WHERE c.user_id = ? GROUP BY kp.id ORDER BY n ASC LIMIT 8""",
        (uid,),
    )
    by_chapter = db.query(
        """SELECT ch.id, ch.title, c.name AS course_name, COUNT(q.id) n
           FROM chapters ch JOIN courses c ON c.id = ch.course_id
           LEFT JOIN questions q ON q.chapter_id = ch.id
           WHERE c.user_id = ? GROUP BY ch.id ORDER BY n DESC LIMIT 12""",
        (uid,),
    )
    recent_imports = db.query(
        "SELECT file_name, course_name, question_count, created_at FROM import_logs WHERE user_id = ? ORDER BY id DESC LIMIT 5",
        (uid,),
    )
    return {
        "coverage": coverage,
        "totalKp": total_kp,
        "kpWithQuestions": kp_with_questions,
        "totalQuestions": total_questions,
        "courseCount": course_count,
        "typeDist": type_dist,
        "diffDist": diff_dist,
        "abilityDist": ability_dist,
        "byCourse": by_course,
        "byChapter": by_chapter,
        "lowCoverage": low_coverage,
        "recentImports": recent_imports,
    }
