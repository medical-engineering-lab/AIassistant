import json

from fastapi import APIRouter, Depends, HTTPException

from .. import db
from ..auth import current_user
from ..schemas import DEFAULT_SCORE, GenerateIn, row_to_question
from ..services.llm import generate
from .ai import resolve_config

router = APIRouter(prefix="/generate", tags=["generate"], dependencies=[Depends(current_user)])


@router.post("")
def generate_questions(body: GenerateIn, user: dict = Depends(current_user)):
    if not body.types:
        raise HTTPException(400, "请选择题型")
    kp = db.get(
        """SELECT kp.* FROM knowledge_points kp JOIN courses c ON c.id = kp.course_id
           WHERE kp.id = ? AND c.user_id = ?""",
        (body.knowledgePointId, user["id"]),
    )
    if not kp:
        raise HTTPException(404, "知识点不存在")
    count = max(1, min(50, body.count))
    ratio = body.ratio or {"easy": 30, "medium": 60, "hard": 10}

    questions, model, demo = generate(kp, count, body.types, ratio, cfg=resolve_config(user["id"]))
    saved_ids = []
    if body.save:
        with db.transaction() as conn:
            for q in questions:
                cur = conn.execute(
                    """INSERT INTO questions
                       (user_id, course_id, chapter_id, knowledge_point_id, type, difficulty,
                        question, options, answer, analysis, score, source)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ai')""",
                    (
                        user["id"],
                        kp["course_id"],
                        kp["chapter_id"],
                        kp["id"],
                        q.get("type", "single"),
                        q.get("difficulty", "medium"),
                        q.get("question", ""),
                        json.dumps(q.get("options"), ensure_ascii=False) if q.get("options") else None,
                        q.get("answer", "") or "",
                        q.get("analysis", "") or "",
                        q.get("score") or DEFAULT_SCORE.get(q.get("type", "single"), 2),
                    ),
                )
                saved_ids.append(cur.lastrowid)
    db.execute(
        "INSERT INTO generation_logs (user_id, knowledge_point_id, model, count) VALUES (?, ?, ?, ?)",
        (user["id"], kp["id"], model, len(questions)),
    )

    saved = []
    if saved_ids:
        marks = ",".join("?" * len(saved_ids))
        rows = db.query(
            f"""SELECT q.*, c.name AS course_name, ch.title AS chapter_title, kp.name AS kp_name
                FROM questions q
                LEFT JOIN courses c ON c.id = q.course_id
                LEFT JOIN chapters ch ON ch.id = q.chapter_id
                LEFT JOIN knowledge_points kp ON kp.id = q.knowledge_point_id
                WHERE q.id IN ({marks}) AND q.user_id = ? ORDER BY q.id""",
            saved_ids + [user["id"]],
        )
        saved = [row_to_question(r) for r in rows]
    else:
        # 未入库：返回候选题（id 为 None），带上归属信息，供前端挑选后批量入库
        for q in questions:
            saved.append(
                {
                    "id": None,
                    "course_id": kp["course_id"],
                    "chapter_id": kp["chapter_id"],
                    "knowledge_point_id": kp["id"],
                    "type": q.get("type", "single"),
                    "difficulty": q.get("difficulty", "medium"),
                    "question": q.get("question", ""),
                    "options": q.get("options"),
                    "answer": q.get("answer", "") or "",
                    "analysis": q.get("analysis", "") or "",
                    "score": q.get("score") or DEFAULT_SCORE.get(q.get("type", "single"), 2),
                    "source": "ai",
                }
            )

    return {
        "questions": saved,
        "savedIds": saved_ids,
        "model": model,
        "demo": demo,
        "count": len(saved),
    }
