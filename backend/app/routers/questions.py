import json

from fastapi import APIRouter, Depends, HTTPException, Query

from .. import db
from ..auth import current_user
from ..schemas import DEFAULT_SCORE, BulkCreateIn, BulkDeleteIn, QuestionIn, row_to_question

router = APIRouter(prefix="/questions", tags=["questions"], dependencies=[Depends(current_user)])


@router.get("")
def list_questions(
    courseId: int | None = Query(None),
    chapterId: int | None = Query(None),
    knowledgePointId: int | None = Query(None),
    type: str | None = Query(None),
    difficulty: str | None = Query(None),
    source: str | None = Query(None),
    keyword: str | None = Query(None),
    page: int = Query(1, ge=1),
    pageSize: int = Query(50, ge=1, le=5000),
    user: dict = Depends(current_user),
):
    clauses = ["q.user_id = ?"]
    params: list = [user["id"]]
    if courseId:
        clauses.append("q.course_id = ?")
        params.append(courseId)
    if chapterId:
        clauses.append("q.chapter_id = ?")
        params.append(chapterId)
    if knowledgePointId:
        clauses.append("q.knowledge_point_id = ?")
        params.append(knowledgePointId)
    if type:
        clauses.append("q.type = ?")
        params.append(type)
    if difficulty:
        clauses.append("q.difficulty = ?")
        params.append(difficulty)
    if source:
        clauses.append("q.source = ?")
        params.append(source)
    if keyword:
        clauses.append("(q.question LIKE ? OR q.answer LIKE ?)")
        params.extend([f"%{keyword}%", f"%{keyword}%"])
    where = " AND ".join(clauses)

    total = db.get(f"SELECT COUNT(*) n FROM questions q WHERE {where}", params)["n"]
    rows = db.query(
        f"""SELECT q.*, c.name AS course_name, ch.title AS chapter_title, kp.name AS kp_name
            FROM questions q
            LEFT JOIN courses c ON c.id = q.course_id
            LEFT JOIN chapters ch ON ch.id = q.chapter_id
            LEFT JOIN knowledge_points kp ON kp.id = q.knowledge_point_id
            WHERE {where} ORDER BY q.id DESC LIMIT ? OFFSET ?""",
        params + [pageSize, (page - 1) * pageSize],
    )
    return {
        "questions": [row_to_question(r) for r in rows],
        "total": total,
        "page": page,
        "pageSize": pageSize,
    }


@router.get("/{question_id}")
def get_question(question_id: int, user: dict = Depends(current_user)):
    row = db.get("SELECT * FROM questions WHERE id = ? AND user_id = ?", (question_id, user["id"]))
    if not row:
        raise HTTPException(404, "题目不存在")
    return {"question": row_to_question(row)}


@router.post("")
def create_question(body: QuestionIn, user: dict = Depends(current_user)):
    if not body.question.strip():
        raise HTTPException(400, "题干必填")
    qid = db.execute(
        """INSERT INTO questions
           (user_id, course_id, chapter_id, knowledge_point_id, type, difficulty, difficulty_coef, ability,
            question, options, answer, analysis, score, source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual')""",
        (
            user["id"],
            body.courseId,
            body.chapterId,
            body.knowledgePointId,
            body.type,
            body.difficulty,
            body.difficulty_coef,
            body.ability,
            body.question.strip(),
            json.dumps(body.options, ensure_ascii=False) if body.options else None,
            body.answer or "",
            body.analysis or "",
            body.score or DEFAULT_SCORE.get(body.type, 2),
        ),
    )
    return {"id": qid}


@router.post("/bulk-create")
def bulk_create(body: BulkCreateIn, user: dict = Depends(current_user)):
    """批量入库：把挑选后的候选题（如 AI 生成结果）一次性写入题库。"""
    items = [it for it in body.items if (it.question or "").strip()]
    if not items:
        raise HTTPException(400, "没有可入库的题目")
    source = body.source if body.source in ("ai", "manual", "import") else "manual"
    ids: list[int] = []
    with db.transaction() as conn:
        for it in items:
            cur = conn.execute(
                """INSERT INTO questions
                   (user_id, course_id, chapter_id, knowledge_point_id, type, difficulty, difficulty_coef, ability,
                    question, options, answer, analysis, score, source)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    user["id"],
                    it.courseId,
                    it.chapterId,
                    it.knowledgePointId,
                    it.type,
                    it.difficulty,
                    it.difficulty_coef,
                    it.ability,
                    it.question.strip(),
                    json.dumps(it.options, ensure_ascii=False) if it.options else None,
                    it.answer or "",
                    it.analysis or "",
                    it.score or DEFAULT_SCORE.get(it.type, 2),
                    source,
                ),
            )
            ids.append(cur.lastrowid)

    marks = ",".join("?" * len(ids))
    rows = db.query(
        f"""SELECT q.*, c.name AS course_name, ch.title AS chapter_title, kp.name AS kp_name
            FROM questions q
            LEFT JOIN courses c ON c.id = q.course_id
            LEFT JOIN chapters ch ON ch.id = q.chapter_id
            LEFT JOIN knowledge_points kp ON kp.id = q.knowledge_point_id
            WHERE q.id IN ({marks}) AND q.user_id = ? ORDER BY q.id""",
        ids + [user["id"]],
    )
    return {"ids": ids, "questions": [row_to_question(r) for r in rows], "count": len(ids)}


@router.put("/{question_id}")
def update_question(question_id: int, body: QuestionIn, user: dict = Depends(current_user)):
    row = db.get("SELECT id FROM questions WHERE id = ? AND user_id = ?", (question_id, user["id"]))
    if not row:
        raise HTTPException(404, "题目不存在")
    db.execute(
        """UPDATE questions SET course_id = ?, chapter_id = ?, knowledge_point_id = ?, type = ?,
           difficulty = ?, difficulty_coef = ?, ability = ?, question = ?, options = ?, answer = ?,
           analysis = ?, score = ? WHERE id = ?""",
        (
            body.courseId,
            body.chapterId,
            body.knowledgePointId,
            body.type,
            body.difficulty,
            body.difficulty_coef,
            body.ability,
            body.question,
            json.dumps(body.options, ensure_ascii=False) if body.options else None,
            body.answer or "",
            body.analysis or "",
            body.score or DEFAULT_SCORE.get(body.type, 2),
            question_id,
        ),
    )
    return {"ok": True}


@router.delete("/{question_id}")
def delete_question(question_id: int, user: dict = Depends(current_user)):
    with db.transaction() as conn:
        conn.execute("DELETE FROM paper_items WHERE question_id = ?", (question_id,))
        conn.execute("DELETE FROM questions WHERE id = ? AND user_id = ?", (question_id, user["id"]))
    return {"ok": True}


@router.post("/bulk-delete")
def bulk_delete(body: BulkDeleteIn, user: dict = Depends(current_user)):
    ids = [int(i) for i in body.ids if i]
    if not ids:
        raise HTTPException(400, "请选择要删除的题目")
    with db.transaction() as conn:
        conn.executemany(
            "DELETE FROM paper_items WHERE question_id = ?", [(i,) for i in ids]
        )
        conn.executemany(
            "DELETE FROM questions WHERE id = ? AND user_id = ?",
            [(i, user["id"]) for i in ids],
        )
    return {"ok": True, "count": len(ids)}
