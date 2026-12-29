"""题库 Excel 导入：解析标准入库版题库 -> 课程 / 章节 / 知识点 / 试题。"""
import io
import json
import re

import openpyxl

from .schemas import DEFAULT_SCORE

TYPE_MAP = {
    "单选题": "single",
    "多选题": "multiple",
    "判断题": "judge",
    "填空题": "fill",
    "简答题": "short",
    "案例分析题": "case",
    "案例题": "case",
    "分析题": "case",
}
DIFFICULTY_MAP = {"容易": "easy", "易": "easy", "简单": "easy", "中等": "medium", "中": "medium", "难": "hard", "困难": "hard"}
DIFF_COEF = {"easy": 0.85, "medium": 0.65, "hard": 0.4}
LETTERS = "ABCDEFGH"

HEADER_ALIASES = {
    "题号": "no",
    "序号": "no",
    "所属章节": "chapter",
    "章节": "chapter",
    "对应知识点": "kp",
    "知识点": "kp",
    "知识点要求": "master",
    "要求层次": "master",
    "试题类型": "type",
    "题型": "type",
    "难度等级": "difficulty",
    "难度": "difficulty",
    "难度系数": "coef",
    "考查能力": "ability",
    "题干": "question",
    "题目": "question",
    "标准答案": "answer",
    "答案": "answer",
    "答案解析/采分点": "analysis",
    "答案解析": "analysis",
    "解析": "analysis",
}


def _cell(row: dict, key: str) -> str:
    v = row.get(key)
    return "" if v is None else str(v).strip()


def _find_header(ws) -> tuple[dict, int]:
    """返回 (列索引映射, 表头行号)。"""
    for r in range(1, min(6, ws.max_row + 1)):
        values = [c.value for c in ws[r]]
        mapping = {}
        for idx, v in enumerate(values):
            if v is None:
                continue
            name = str(v).strip()
            if name in HEADER_ALIASES:
                mapping[HEADER_ALIASES[name]] = idx
            elif name.startswith("选项"):
                letter = name.replace("选项", "").strip().upper()
                if letter in LETTERS:
                    mapping[f"opt_{letter}"] = idx
        if "question" in mapping and ("type" in mapping or "chapter" in mapping):
            return mapping, r
    return {}, 1


def _option_text(raw: str, letter: str) -> str | None:
    if raw is None:
        return None
    text = str(raw).strip()
    if not text:
        return None
    if re.match(rf"^{letter}[\.\、\s]", text, flags=re.IGNORECASE):
        return text
    return f"{letter}. {text}"


def parse_workbook(file_bytes: bytes) -> list[dict]:
    """解析为标准化题目字典列表。"""
    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    ws = wb.worksheets[0]
    mapping, header_row = _find_header(ws)
    if "question" not in mapping:
        raise ValueError("未识别到表头，请确认第 1 行为标题行且包含“题干”列")

    rows = []
    for r in ws.iter_rows(min_row=header_row + 1, values_only=True):
        if r is None or all(v is None for v in r):
            continue

        def cell(key: str) -> str:
            idx = mapping.get(key)
            if idx is None or idx >= len(r):
                return ""
            v = r[idx]
            return "" if v is None else str(v).strip()

        question = cell("question")
        if not question:
            continue
        qtype = TYPE_MAP.get(cell("type"), "single")
        difficulty = DIFFICULTY_MAP.get(cell("difficulty"), "medium")

        options = None
        if qtype in ("single", "multiple", "judge"):
            opts = []
            for letter in LETTERS:
                idx = mapping.get(f"opt_{letter}")
                if idx is None or idx >= len(r):
                    continue
                text = _option_text(r[idx], letter)
                if text:
                    opts.append(text)
            if not opts and qtype == "judge":
                opts = ["A. 正确", "B. 错误"]
            options = opts or None

        try:
            coef = float(cell("coef")) if cell("coef") else DIFF_COEF[difficulty]
        except ValueError:
            coef = DIFF_COEF[difficulty]

        rows.append(
            {
                "chapter": cell("chapter") or "未分章节",
                "kp": cell("kp") or "未分类知识点",
                "master": cell("master") or "了解",
                "type": qtype,
                "difficulty": difficulty,
                "difficulty_coef": coef,
                "ability": cell("ability") or "",
                "question": question,
                "options": options,
                "answer": cell("answer"),
                "analysis": cell("analysis"),
                "score": DEFAULT_SCORE.get(qtype, 2),
            }
        )
    wb.close()
    return rows


def import_rows(conn, user_id: int, course_name: str, rows: list[dict], description: str = "") -> dict:
    """把标准化题目写入数据库，返回统计信息。"""
    course = conn.execute(
        "SELECT id FROM courses WHERE user_id = ? AND name = ?", (user_id, course_name)
    ).fetchone()
    if course:
        course_id = course["id"]
    else:
        cur = conn.execute(
            "INSERT INTO courses (user_id, name, description) VALUES (?, ?, ?)",
            (user_id, course_name, description),
        )
        course_id = cur.lastrowid

    # 章节按首次出现顺序编号
    chapter_ids: dict[str, int] = {}
    order = conn.execute(
        "SELECT COALESCE(MAX(order_no),0) m FROM chapters WHERE course_id = ?", (course_id,)
    ).fetchone()["m"]
    for row in rows:
        title = row["chapter"]
        if title not in chapter_ids:
            exist = conn.execute(
                "SELECT id FROM chapters WHERE course_id = ? AND title = ?", (course_id, title)
            ).fetchone()
            if exist:
                chapter_ids[title] = exist["id"]
            else:
                order += 1
                cur = conn.execute(
                    "INSERT INTO chapters (course_id, title, order_no) VALUES (?, ?, ?)",
                    (course_id, title, order),
                )
                chapter_ids[title] = cur.lastrowid

    # 知识点按 (章节, 名称) 去重
    kp_ids: dict[tuple[str, str], int] = {}
    for row in rows:
        key = (row["chapter"], row["kp"])
        if key in kp_ids:
            continue
        chapter_id = chapter_ids[row["chapter"]]
        exist = conn.execute(
            "SELECT id FROM knowledge_points WHERE course_id = ? AND chapter_id = ? AND name = ?",
            (course_id, chapter_id, row["kp"]),
        ).fetchone()
        if exist:
            kp_ids[key] = exist["id"]
        else:
            cur = conn.execute(
                """INSERT INTO knowledge_points (course_id, chapter_id, name, description, master_level, learning_objective)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (course_id, chapter_id, row["kp"], "", row["master"], ""),
            )
            kp_ids[key] = cur.lastrowid

    for row in rows:
        conn.execute(
            """INSERT INTO questions
               (user_id, course_id, chapter_id, knowledge_point_id, type, difficulty, difficulty_coef,
                ability, question, options, answer, analysis, score, source)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import')""",
            (
                user_id,
                course_id,
                chapter_ids[row["chapter"]],
                kp_ids[(row["chapter"], row["kp"])],
                row["type"],
                row["difficulty"],
                row["difficulty_coef"],
                row["ability"],
                row["question"],
                json.dumps(row["options"], ensure_ascii=False) if row["options"] else None,
                row["answer"],
                row["analysis"],
                row["score"],
            ),
        )

    return {
        "courseId": course_id,
        "courseName": course_name,
        "chapterCount": len(chapter_ids),
        "kpCount": len(kp_ids),
        "questionCount": len(rows),
    }
