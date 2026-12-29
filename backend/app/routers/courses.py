from fastapi import APIRouter, Depends, HTTPException

from .. import db
from ..auth import current_user
from ..schemas import ChapterIn, ChapterUpdateIn, CourseIn

router = APIRouter(prefix="/courses", tags=["courses"], dependencies=[Depends(current_user)])


@router.get("")
def list_courses(user: dict = Depends(current_user)):
    courses = db.query("SELECT * FROM courses WHERE user_id = ? ORDER BY id", (user["id"],))
    result = []
    for c in courses:
        result.append(
            {
                **c,
                "chapterCount": db.get(
                    "SELECT COUNT(*) n FROM chapters WHERE course_id = ?", (c["id"],)
                )["n"],
                "kpCount": db.get(
                    "SELECT COUNT(*) n FROM knowledge_points WHERE course_id = ?", (c["id"],)
                )["n"],
                "questionCount": db.get(
                    "SELECT COUNT(*) n FROM questions WHERE course_id = ?", (c["id"],)
                )["n"],
            }
        )
    return {"courses": result}


@router.post("")
def create_course(body: CourseIn, user: dict = Depends(current_user)):
    if not body.name.strip():
        raise HTTPException(400, "课程名称必填")
    cid = db.execute(
        "INSERT INTO courses (user_id, name, description) VALUES (?, ?, ?)",
        (user["id"], body.name.strip(), body.description or ""),
    )
    return {"id": cid}


@router.put("/{course_id}")
def update_course(course_id: int, body: CourseIn, user: dict = Depends(current_user)):
    db.execute(
        "UPDATE courses SET name = ?, description = ? WHERE id = ? AND user_id = ?",
        (body.name, body.description, course_id, user["id"]),
    )
    return {"ok": True}


@router.delete("/{course_id}")
def delete_course(course_id: int, user: dict = Depends(current_user)):
    with db.transaction() as conn:
        conn.execute(
            "DELETE FROM paper_items WHERE question_id IN (SELECT id FROM questions WHERE course_id = ?)",
            (course_id,),
        )
        conn.execute("DELETE FROM questions WHERE course_id = ?", (course_id,))
        conn.execute("DELETE FROM knowledge_points WHERE course_id = ?", (course_id,))
        conn.execute("DELETE FROM chapters WHERE course_id = ?", (course_id,))
        conn.execute("DELETE FROM courses WHERE id = ? AND user_id = ?", (course_id, user["id"]))
    return {"ok": True}


@router.get("/{course_id}/chapters")
def list_chapters(course_id: int, user: dict = Depends(current_user)):
    chapters = db.query(
        "SELECT * FROM chapters WHERE course_id = ? ORDER BY order_no, id", (course_id,)
    )
    result = []
    for ch in chapters:
        result.append(
            {
                **ch,
                "kpCount": db.get(
                    "SELECT COUNT(*) n FROM knowledge_points WHERE chapter_id = ?", (ch["id"],)
                )["n"],
                "questionCount": db.get(
                    "SELECT COUNT(*) n FROM questions WHERE chapter_id = ?", (ch["id"],)
                )["n"],
            }
        )
    return {"chapters": result}


@router.post("/{course_id}/chapters")
def create_chapter(course_id: int, body: ChapterIn, user: dict = Depends(current_user)):
    if not body.title.strip():
        raise HTTPException(400, "章节标题必填")
    order = body.order_no or db.get(
        "SELECT COALESCE(MAX(order_no),0)+1 n FROM chapters WHERE course_id = ?", (course_id,)
    )["n"]
    cid = db.execute(
        "INSERT INTO chapters (course_id, title, hours, order_no) VALUES (?, ?, ?, ?)",
        (course_id, body.title.strip(), body.hours or 0, order),
    )
    return {"id": cid}


@router.put("/chapters/{chapter_id}")
def update_chapter(chapter_id: int, body: ChapterUpdateIn, user: dict = Depends(current_user)):
    db.execute(
        "UPDATE chapters SET title = COALESCE(?, title), order_no = COALESCE(?, order_no), hours = COALESCE(?, hours) WHERE id = ?",
        (body.title, body.order_no, body.hours, chapter_id),
    )
    return {"ok": True}


@router.delete("/chapters/{chapter_id}")
def delete_chapter(chapter_id: int, user: dict = Depends(current_user)):
    with db.transaction() as conn:
        conn.execute(
            "DELETE FROM paper_items WHERE question_id IN (SELECT id FROM questions WHERE chapter_id = ?)",
            (chapter_id,),
        )
        conn.execute("DELETE FROM questions WHERE chapter_id = ?", (chapter_id,))
        conn.execute("DELETE FROM knowledge_points WHERE chapter_id = ?", (chapter_id,))
        conn.execute("DELETE FROM chapters WHERE id = ?", (chapter_id,))
    return {"ok": True}
