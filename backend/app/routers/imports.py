import io
import os
import re
from urllib.parse import quote

import openpyxl
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

from .. import db
from ..auth import current_user
from ..config import DATA_DIR
from ..importer import DIFF_COEF, _option_text, import_rows, parse_workbook
from ..schemas import DEFAULT_SCORE, ManualImportIn

router = APIRouter(prefix="/import", tags=["import"], dependencies=[Depends(current_user)])

IMPORT_DIR = os.getenv("QB_IMPORT_DIR") or os.path.join(DATA_DIR, "import")

TEMPLATE_HEADERS = [
    "题号",
    "所属章节",
    "对应知识点",
    "知识点要求",
    "试题类型",
    "难度等级",
    "难度系数",
    "考查能力",
    "题干",
    "选项A",
    "选项B",
    "选项C",
    "选项D",
    "标准答案",
    "答案解析/采分点",
]

TEMPLATE_SAMPLE = [
    [
        1,
        "第1章 示例章节",
        "示例知识点",
        "掌握",
        "单选题",
        "容易",
        0.85,
        "记忆",
        "下列关于示例知识点的描述，正确的是：",
        "错误选项一",
        "正确选项",
        "错误选项二",
        "错误选项三",
        "B",
        "此处填写答案解析。",
    ],
    [
        2,
        "第1章 示例章节",
        "示例知识点二",
        "了解",
        "简答题",
        "中等",
        0.65,
        "应用",
        "请简述示例知识点的主要内容。",
        None,
        None,
        None,
        None,
        "此处填写参考答案。",
        "此处填写采分点说明。",
    ],
]

TEMPLATE_NOTES = [
    ["字段", "是否必填", "填写说明"],
    ["题号", "选填", "仅用于排序核对，系统不入库"],
    ["所属章节", "必填", "如：第3章 事务与并发；留空会归入「未分章节」"],
    ["对应知识点", "必填", "知识点名称，同一章节下同名知识点会自动合并"],
    ["知识点要求", "选填", "填「掌握」或「了解」，默认「了解」"],
    ["试题类型", "必填", "单选题 / 多选题 / 判断题 / 填空题 / 简答题 / 案例分析题"],
    ["难度等级", "必填", "容易 / 中等 / 难（也可写 简单、困难）"],
    ["难度系数", "选填", "0~1 的小数，留空按难度等级自动取值"],
    ["考查能力", "选填", "如 记忆 / 分析 / 应用"],
    ["题干", "必填", "题目正文，必填；整行为空会被跳过"],
    ["选项A~选项D", "客观题必填", "单选题/多选题/判断题填写；判断题留空时自动补「A. 正确 / B. 错误」"],
    ["标准答案", "必填", "客观题填 A 或 A,B；主观题填写答案要点"],
    ["答案解析/采分点", "选填", "解析或评分标准"],
    ["", "", ""],
    ["提示", "", "表头必须放在第 1 行；支持 .xlsx / .xlsm；一次最多 20MB"],
    ["提示", "", "同一份文件里重复的章节名、知识点名会自动去重合并"],
]


def _guess_course_name(filename: str) -> str:
    """从《课程名》试题库（入库版）.xlsx 这类文件名推断课程名。"""
    base = os.path.splitext(os.path.basename(filename))[0]
    m = re.search(r"[《【](.+?)[》】]", base)
    name = m.group(1) if m else base
    name = re.sub(r"(试题库|题库|入库版|含答案|\(.*?\)|（.*?）)", "", name).strip(" -_")
    return name or "未命名课程"


@router.post("/xlsx")
async def import_xlsx(
    file: UploadFile = File(...),
    courseName: str | None = Form(None),
    mode: str = Form("append"),
    user: dict = Depends(current_user),
):
    if not file.filename.lower().endswith((".xlsx", ".xlsm")):
        raise HTTPException(400, "仅支持 .xlsx / .xlsm 文件")
    content = await file.read()
    if len(content) > 20 * 1024 * 1024:
        raise HTTPException(400, "文件过大（上限 20MB）")
    try:
        rows = parse_workbook(content)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(400, f"文件解析失败：{e}")
    if not rows:
        raise HTTPException(400, "未解析到有效题目")

    course_name = (courseName or "").strip() or _guess_course_name(file.filename)
    try:
        with db.transaction() as conn:
            if mode == "replace":
                course = conn.execute(
                    "SELECT id FROM courses WHERE user_id = ? AND name = ?", (user["id"], course_name)
                ).fetchone()
                if course:
                    conn.execute(
                        "DELETE FROM paper_items WHERE question_id IN (SELECT id FROM questions WHERE course_id = ?)",
                        (course["id"],),
                    )
                    conn.execute("DELETE FROM questions WHERE course_id = ?", (course["id"],))
                    conn.execute("DELETE FROM knowledge_points WHERE course_id = ?", (course["id"],))
                    conn.execute("DELETE FROM chapters WHERE course_id = ?", (course["id"],))
            stats = import_rows(conn, user["id"], course_name, rows)
            conn.execute(
                """INSERT INTO import_logs (user_id, file_name, course_name, question_count, chapter_count, kp_count)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    user["id"],
                    file.filename,
                    course_name,
                    stats["questionCount"],
                    stats["chapterCount"],
                    stats["kpCount"],
                ),
            )
    except Exception as e:  # noqa: BLE001
        raise HTTPException(500, f"导入失败：{e}")

    return {"ok": True, **stats, "fileName": file.filename}


@router.post("/local")
def import_local(mode: str = "append", user: dict = Depends(current_user)):
    """一键导入服务端 backend/data/import 目录下的全部题库 Excel。

    mode=append（默认）追加同名课程；mode=replace 先清空同名课程再导入（幂等）。
    """
    if not os.path.isdir(IMPORT_DIR):
        raise HTTPException(404, f"导入目录不存在：{IMPORT_DIR}")
    files = sorted(
        f for f in os.listdir(IMPORT_DIR) if f.lower().endswith((".xlsx", ".xlsm")) and not f.startswith("~$")
    )
    if not files:
        raise HTTPException(400, "导入目录下没有 Excel 文件")

    results = []
    for name in files:
        path = os.path.join(IMPORT_DIR, name)
        try:
            with open(path, "rb") as f:
                rows = parse_workbook(f.read())
            if not rows:
                results.append({"file": name, "error": "未解析到题目"})
                continue
            course_name = _guess_course_name(name)
            with db.transaction() as conn:
                if mode == "replace":
                    course = conn.execute(
                        "SELECT id FROM courses WHERE user_id = ? AND name = ?", (user["id"], course_name)
                    ).fetchone()
                    if course:
                        conn.execute(
                            "DELETE FROM paper_items WHERE question_id IN (SELECT id FROM questions WHERE course_id = ?)",
                            (course["id"],),
                        )
                        conn.execute("DELETE FROM questions WHERE course_id = ?", (course["id"],))
                        conn.execute("DELETE FROM knowledge_points WHERE course_id = ?", (course["id"],))
                        conn.execute("DELETE FROM chapters WHERE course_id = ?", (course["id"],))
                stats = import_rows(conn, user["id"], course_name, rows)
                conn.execute(
                    """INSERT INTO import_logs (user_id, file_name, course_name, question_count, chapter_count, kp_count)
                       VALUES (?, ?, ?, ?, ?, ?)""",
                    (user["id"], name, course_name, stats["questionCount"], stats["chapterCount"], stats["kpCount"]),
                )
            results.append({"file": name, **stats})
        except Exception as e:  # noqa: BLE001
            results.append({"file": name, "error": str(e)})
    return {"ok": True, "results": results}


@router.get("/template")
def download_template(user: dict = Depends(current_user)):
    """下载标准入库版题库 Excel 模板（含示例数据与填写说明）。"""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "试题库"
    ws.append(TEMPLATE_HEADERS)
    for row in TEMPLATE_SAMPLE:
        ws.append(row)

    # 表头样式：加粗 + 底色，方便用户一眼识别
    from openpyxl.styles import Alignment, Font, PatternFill

    head_fill = PatternFill("solid", fgColor="DDEBF7")
    for cell in ws[1]:
        cell.font = Font(bold=True)
        cell.fill = head_fill
        cell.alignment = Alignment(horizontal="center", vertical="center")
    widths = [6, 16, 18, 10, 10, 10, 10, 10, 46, 22, 22, 22, 22, 30, 36]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = w
    ws.freeze_panes = "A2"

    note = wb.create_sheet("填写说明")
    for row in TEMPLATE_NOTES:
        note.append(row)
    for cell in note[1]:
        cell.font = Font(bold=True)
        cell.fill = head_fill
    note.column_dimensions["A"].width = 16
    note.column_dimensions["B"].width = 10
    note.column_dimensions["C"].width = 70
    for row in note.iter_rows(min_row=1):
        for cell in row:
            cell.alignment = Alignment(vertical="top", wrap_text=True)

    buf = io.BytesIO()
    wb.save(buf)
    wb.close()
    # 同时给出 ASCII 兜底名与 UTF-8 名，兼容不同浏览器
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": "attachment; filename=question-bank-template.xlsx; "
            f"filename*=UTF-8''{quote('题库导入模板.xlsx')}"
        },
    )


@router.post("/manual")
def import_manual(body: ManualImportIn, user: dict = Depends(current_user)):
    """手动录入 / 批量粘贴的题目直接入库，无需先做 Excel。"""
    course_name = (body.courseName or "").strip()
    if not course_name:
        raise HTTPException(400, "请填写课程名称")

    rows = []
    for it in body.items:
        question = (it.question or "").strip()
        if not question:
            continue
        qtype = it.type or "single"
        # 选项统一补上 "A. " 前缀，判断题未填时自动补全
        raw_opts = [str(o).strip() for o in (it.options or []) if o and str(o).strip()]
        options = [_option_text(text, "ABCDEFGH"[i]) for i, text in enumerate(raw_opts) if i < 8]
        if qtype == "judge" and not options:
            options = ["A. 正确", "B. 错误"]
        if qtype not in ("single", "multiple", "judge"):
            options = None
        rows.append(
            {
                "chapter": (it.chapter or "").strip() or "未分章节",
                "kp": (it.kp or "").strip() or "未分类知识点",
                "master": it.master or "了解",
                "type": qtype,
                "difficulty": it.difficulty or "medium",
                "difficulty_coef": DIFF_COEF.get(it.difficulty or "medium", 0.65),
                "ability": it.ability or "",
                "question": question,
                "options": options or None,
                "answer": (it.answer or "").strip(),
                "analysis": (it.analysis or "").strip(),
                "score": it.score or DEFAULT_SCORE.get(qtype, 2),
            }
        )

    if not rows:
        raise HTTPException(400, "没有可导入的题目，请至少填写一道题的题干")

    try:
        with db.transaction() as conn:
            stats = import_rows(conn, user["id"], course_name, rows, description=body.description or "")
            conn.execute(
                """INSERT INTO import_logs (user_id, file_name, course_name, question_count, chapter_count, kp_count)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    user["id"],
                    "[手动录入]",
                    course_name,
                    stats["questionCount"],
                    stats["chapterCount"],
                    stats["kpCount"],
                ),
            )
    except Exception as e:  # noqa: BLE001
        raise HTTPException(500, f"导入失败：{e}")

    return {"ok": True, **stats, "fileName": "[手动录入]"}


@router.get("/logs")
def import_logs(user: dict = Depends(current_user)):
    return {
        "logs": db.query(
            "SELECT * FROM import_logs WHERE user_id = ? ORDER BY id DESC LIMIT 20", (user["id"],)
        )
    }
