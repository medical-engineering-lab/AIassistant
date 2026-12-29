from fastapi import APIRouter, Depends, HTTPException, Query

from .. import db
from ..auth import current_user
from ..schemas import KnowledgeBatchIn, KnowledgeIn, KnowledgeUpdateIn

router = APIRouter(prefix="/knowledge", tags=["knowledge"], dependencies=[Depends(current_user)])


@router.get("")
def list_kps(
    courseId: int = Query(...),
    chapterId: int | None = Query(None),
    user: dict = Depends(current_user),
):
    sql = """SELECT kp.*, c.title AS chapter_title FROM knowledge_points kp
             LEFT JOIN chapters c ON kp.chapter_id = c.id
             WHERE kp.course_id = ?"""
    params: list = [courseId]
    if chapterId:
        sql += " AND kp.chapter_id = ?"
        params.append(chapterId)
    sql += " ORDER BY kp.id"
    rows = db.query(sql, params)
    for r in rows:
        r["questionCount"] = db.get(
            "SELECT COUNT(*) n FROM questions WHERE knowledge_point_id = ?", (r["id"],)
        )["n"]
    return {"knowledgePoints": rows}


@router.post("")
def create_kp(body: KnowledgeIn, user: dict = Depends(current_user)):
    if not body.name.strip():
        raise HTTPException(400, "知识点名称必填")
    kid = db.execute(
        """INSERT INTO knowledge_points (course_id, chapter_id, name, description, master_level, learning_objective)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (
            body.courseId,
            body.chapterId,
            body.name.strip(),
            body.description or "",
            body.master_level,
            body.learning_objective or "",
        ),
    )
    return {"id": kid}


@router.post("/batch")
def batch_create_kp(body: KnowledgeBatchIn, user: dict = Depends(current_user)):
    rows = [
        (
            i.courseId,
            i.chapterId,
            i.name.strip(),
            i.description or "",
            i.master_level,
            i.learning_objective or "",
        )
        for i in body.items
        if i.name.strip()
    ]
    if not rows:
        raise HTTPException(400, "请输入知识点")
    db.executemany(
        """INSERT INTO knowledge_points (course_id, chapter_id, name, description, master_level, learning_objective)
           VALUES (?, ?, ?, ?, ?, ?)""",
        rows,
    )
    return {"ok": True, "count": len(rows)}


@router.put("/{kp_id}")
def update_kp(kp_id: int, body: KnowledgeUpdateIn, user: dict = Depends(current_user)):
    db.execute(
        """UPDATE knowledge_points SET
             name = COALESCE(?, name),
             description = COALESCE(?, description),
             master_level = COALESCE(?, master_level),
             learning_objective = COALESCE(?, learning_objective),
             chapter_id = ?
           WHERE id = ?""",
        (body.name, body.description, body.master_level, body.learning_objective, body.chapter_id, kp_id),
    )
    return {"ok": True}


@router.delete("/{kp_id}")
def delete_kp(kp_id: int, user: dict = Depends(current_user)):
    with db.transaction() as conn:
        conn.execute(
            "DELETE FROM paper_items WHERE question_id IN (SELECT id FROM questions WHERE knowledge_point_id = ?)",
            (kp_id,),
        )
        conn.execute("DELETE FROM questions WHERE knowledge_point_id = ?", (kp_id,))
        conn.execute("DELETE FROM knowledge_points WHERE id = ?", (kp_id,))
    return {"ok": True}
