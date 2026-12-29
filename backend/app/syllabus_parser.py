"""教学周历解析：支持 Excel 模板 与 Word 表格两种形态。

一、Excel 模板式（本系统提供的模板）
    表头含独立的数字列：周次 / 课程名称 / 教学内容 / 理论课时 / 实验课时 /
    掌握内容 / 了解内容

二、Word 周历式（学校教务下发的真实周历，.docx）
    正文里有「课程名称: 软件测试[…]」，正文下方一张表：
        教学周 | 课次 | 授课及学时分配 | 教学基本要求 | 授课教师
    特点：
      - 学时写在单元格的括号里：「第一章 测试导论（2h）」
      - 理论 / 实验靠内容名区分：「第X章…」是理论，「实验N」是实验
      - 掌握 / 了解在同一列，用「掌握：」「了解：」前缀区分，且常拆成两行
      - 课程名不在表格里，而在正文段落中

两种形态统一归一化为：
    {week, course, topic, theoryHours, experimentHours, masterContent, understandContent}
"""
import io
import re

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill

# 字段 → 表头关键字（长关键字在前，避免「理论」抢先匹配掉「理论课时」所在的列）
FIELD_ALIASES: list[tuple[str, tuple[str, ...]]] = [
    ("week", ("教学周", "周次", "周序", "周数", "第周", "周")),
    ("lesson", ("课次", "序号", "讲课次序", "次第")),
    ("course", ("课程名称", "课程名", "课名", "课程", "科目")),
    ("theory", ("理论学时", "理论课时", "理论课", "讲授学时", "讲课学时", "授课学时", "理论")),
    ("experiment", ("实验学时", "实验课时", "实验课", "上机学时", "上机课时", "实践学时", "实验")),
    ("master", ("掌握内容", "掌握要求", "重点掌握", "掌握")),
    ("understand", ("了解内容", "了解要求", "熟悉内容", "了解")),
    ("topic", ("授课及学时分配", "授课及学时", "授课内容", "教学内容", "主要内容",
               "章节内容", "授课章节", "章节", "主题", "内容")),
    ("require", ("教学基本要求", "基本要求", "教学要求", "要求")),
]

REQUIRED_ANY = ("theory", "experiment", "topic")

TEMPLATE_HEADER = ["周次", "课程名称", "教学内容", "理论课时", "实验课时", "掌握内容", "了解内容"]
TEMPLATE_SAMPLE = [
    [1, "示例课程", "第1章 示例章节", 2, 0, "此处填写需掌握的内容", "此处填写需了解的内容"],
    [2, "示例课程", "第2章 示例章节", 2, 2, "此处填写需掌握的内容", "此处填写需了解的内容"],
]

# 学时写法：「（2h）」「(2学时)」「2h」「2 学时」
_BRACKET_HOURS = re.compile(r"[（(]\s*(\d+(?:\.\d+)?)\s*(h|H|学时|课时|节)?\s*[）)]")
_BARE_HOURS = re.compile(r"(\d+(?:\.\d+)?)\s*(?:h|H|学时|课时)")
# 「第X章」
_CHAPTER_RE = re.compile(r"第\s*([一二三四五六七八九十百\d]+)\s*章")
# 默认每次课 2 学时（教务周历里一次课通常就是 2 学时）
DEFAULT_LESSON_HOURS = 2

# 教学基本要求里的前缀
_MASTER_PREFIX = ("掌握", "重点掌握", "熟练掌握")
_UNDERSTAND_PREFIX = ("了解", "熟悉", "一般了解")


def _norm(v) -> str:
    if v is None:
        return ""
    s = str(v).strip()
    s = s.replace("（", "(").replace("）", ")").replace("：", ":").replace("，", ",")
    return re.sub(r"\s+", "", s)


def _to_int(v) -> int:
    if v is None:
        return 0
    if isinstance(v, (int, float)):
        return int(v)
    m = re.search(r"\d+(?:\.\d+)?", str(v))
    return int(float(m.group())) if m else 0


def _match_columns(cells: list[str]) -> dict[str, int]:
    """把表头行映射成 {字段: 列下标}：先精确、再包含（长关键字优先），一列只认一个字段。"""
    mapping: dict[str, int] = {}
    used: set[int] = set()

    for field, aliases in FIELD_ALIASES:
        for j, text in enumerate(cells):
            if j in used or not text:
                continue
            if text in aliases:
                mapping[field] = j
                used.add(j)
                break

    for field, aliases in FIELD_ALIASES:
        if field in mapping:
            continue
        for j, text in enumerate(cells):
            if j in used or not text:
                continue
            for a in aliases:
                if len(a) >= 2 and a in text:
                    mapping[field] = j
                    used.add(j)
                    break
            if field in mapping:
                break
    return mapping


def _find_header(rows: list[list[str]]) -> int:
    """定位表头行。

    注意「学期教学周历」这类文档标题也会含「教学周」而被误判，
    因此要求：命中列数 >= 2，且必须识别出内容/学时类列之一。
    """
    for i, row in enumerate(rows[:12]):
        cells = [_norm(c) for c in row]
        joined = "".join(cells)
        if not (
            "周次" in joined or "教学周" in joined or "授课" in joined
            or "教学内容" in joined or "章节" in joined
            or ("理论" in joined and "实验" in joined)
        ):
            continue
        col = _match_columns(cells)
        if len(col) >= 2 and any(f in col for f in ("topic", "theory", "experiment", "require")):
            return i
    return -1


def _is_summary(row_cells: list[str]) -> bool:
    joined = "".join(row_cells)
    return any(k in joined for k in ("合计", "总计", "小计", "共计"))


def _pick_hours(text: str) -> tuple[int, str]:
    """从「第一章 测试导论（2h）」里抽出学时并返回去掉学时后的内容。

    坑：教务周历里常出现「实践上机（1） （2h）」，前面那个（1）是**实验序号**不是学时，
    直接取第一个括号会把学时读成 1、2、3……。
    因此优先取带学时单位（h / 学时 / 课时 / 节）的括号；
    只有整段文字里确实出现了学时单位、却没有带单位的括号时，才取最后一个纯数字括号。
    """
    cands = list(_BRACKET_HOURS.finditer(text))
    m = None
    if cands:
        with_unit = [c for c in cands if c.group(2)]
        if with_unit:
            m = with_unit[-1]
        elif re.search(r"(?:h|H|学时|课时|节)", text):
            # 有学时单位但不是写在括号里（例如「2h）」半截括号），退而取最后一个括号数字
            m = cands[-1]
    if m is not None:
        hours = int(float(m.group(1)))
        rest = (text[: m.start()] + text[m.end():]).strip(" （）()")
        return hours, rest
    m = _BARE_HOURS.search(text)
    if m:
        hours = int(float(m.group(1)))
        rest = (text[: m.start()] + text[m.end():]).strip(" （）()")
        return hours, rest
    return 0, text.strip()


def _is_experiment(topic: str) -> bool:
    return "实验" in topic or "上机" in topic or "实训" in topic


def _split_requirement(text: str) -> tuple[str, str]:
    """把「掌握：1、…；了解：8、…」拆成 (掌握内容, 了解内容)。

    同一单元格里可能只有其一，也可能两者都有（甚至顺序颠倒）。
    """
    text = (text or "").strip()
    if not text:
        return "", ""
    # 在「掌握」/「了解」等关键字前切分
    parts = re.split(r"(掌握|重点掌握|熟练掌握|了解|熟悉|一般了解)\s*[:：]", text)
    master, understand = "", ""
    i = 1
    while i + 1 < len(parts) + 1 and i < len(parts):
        key = parts[i]
        val = parts[i + 1].strip(" ；;") if i + 1 < len(parts) else ""
        if key in _MASTER_PREFIX:
            master = (master + "；" + val).strip("；") if master else val
        elif key in _UNDERSTAND_PREFIX:
            understand = (understand + "；" + val).strip("；") if understand else val
        i += 2
    if not master and not understand:
        # 没有前缀时整体当作掌握内容
        return text.strip("；;"), ""
    return master, understand


def _build_items(rows: list[list], default_course: str) -> dict:
    """把二维表（含表头）归一化为周历明细。"""
    norm_rows = [[_norm(c) for c in r] for r in rows]
    header = _find_header(norm_rows)
    if header < 0:
        raise ValueError("未识别到周历表头（需要「周次 / 教学周」或「授课及学时分配」等列）")
    col = _match_columns(norm_rows[header])
    if not any(f in col for f in REQUIRED_ANY):
        raise ValueError("周历缺少可识别的内容列（理论/实验课时列，或「授课及学时分配」列）")

    raw: dict[tuple, dict] = {}
    order: list[tuple] = []
    auto_week = 0
    # 有独立的数字列（Excel 模板）时严格按表填；只有「（2h）」写法的 Word 周历才用默认学时兜底
    has_num_cols = "theory" in col or "experiment" in col

    for r_i, row in enumerate(rows[header + 1:], start=header + 1):
        cells = norm_rows[r_i]
        if not any(cells):
            continue
        if _is_summary(cells):
            continue

        def cell_of(field: str) -> str:
            j = col.get(field)
            return str(row[j]).strip() if j is not None and j < len(row) and row[j] is not None else ""

        def norm_of(field: str) -> str:
            j = col.get(field)
            return cells[j] if j is not None and j < len(cells) else ""

        topic_raw = cell_of("topic")
        theory = _to_int(row[col["theory"]]) if "theory" in col and col["theory"] < len(row) else 0
        experiment = _to_int(row[col["experiment"]]) if "experiment" in col and col["experiment"] < len(row) else 0

        # 学时写在内容括号里的写法（Word 周历）
        picked = 0
        defaulted = False
        if not (theory or experiment) and topic_raw:
            picked, topic = _pick_hours(topic_raw)
            if picked:
                if _is_experiment(topic_raw):
                    experiment = picked
                else:
                    theory = picked
            elif not has_num_cols:
                # 教务周历里常省略「（2h）」，按一次课 = 2 学时补齐
                if _is_experiment(topic_raw):
                    experiment = DEFAULT_LESSON_HOURS
                else:
                    theory = DEFAULT_LESSON_HOURS
                defaulted = True
        else:
            topic = topic_raw

        # 掌握 / 了解
        if "master" in col or "understand" in col:
            master = cell_of("master")
            understand = cell_of("understand")
        else:
            master, understand = _split_requirement(cell_of("require"))

        if not topic and not master and not understand and not (theory or experiment):
            continue

        week = _to_int(norm_of("week")) if "week" in col else 0
        if not week:
            auto_week += 1
            week = auto_week
        lesson = _to_int(norm_of("lesson")) if "lesson" in col else 0
        course = cell_of("course") or (default_course or "").strip()

        # 同一课次可能拆成「掌握行 / 了解行」两行 → 合并
        key = (course, week, lesson or 0, _norm(topic))
        if key not in raw:
            raw[key] = {
                "week": week,
                "lesson": lesson,
                "course": course,
                "topic": topic,
                "theoryHours": theory,
                "experimentHours": experiment,
                "masterContent": master,
                "understandContent": understand,
                "hoursDefaulted": defaulted,
            }
            order.append(key)
        else:
            it = raw[key]
            it["theoryHours"] = max(it["theoryHours"], theory)
            it["experimentHours"] = max(it["experimentHours"], experiment)
            if master and master not in it["masterContent"]:
                it["masterContent"] = (it["masterContent"] + "；" + master).strip("；") if it["masterContent"] else master
            if understand and understand not in it["understandContent"]:
                it["understandContent"] = (
                    (it["understandContent"] + "；" + understand).strip("；") if it["understandContent"] else understand
                )

    items = [raw[k] for k in order]
    if not items:
        raise ValueError("未解析到任何周历数据行")

    items.sort(key=lambda x: (x["week"] or 0, x["lesson"] or 0))
    for it in items:
        it.pop("lesson", None)
    return {
        "items": items,
        "weeks": max((i["week"] or 0) for i in items),
        "courses": sorted({i["course"] for i in items if i["course"]}),
    }


def parse_syllabus_xlsx(file_bytes: bytes, default_course: str = "") -> dict:
    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    try:
        ws = wb.worksheets[0]
        rows = [list(r) for r in ws.iter_rows(values_only=True)]
    finally:
        wb.close()
    if not rows:
        raise ValueError("周历文件为空")
    return _build_items(rows, default_course)


def parse_syllabus_docx(file_bytes: bytes, default_course: str = "", file_name: str = "") -> dict:
    import docx  # python-docx

    d = docx.Document(io.BytesIO(file_bytes))
    course = (default_course or "").strip()

    # 课程名：正文里的「课程名称: xxx」
    for p in d.paragraphs:
        m = re.search(r"课程名称\s*[:：]\s*(.+)", p.text)
        if m:
            course = re.split(r"[\[\]（(]", m.group(1).strip())[0].strip()
            break
    # 兜底：文件名《软件测试》
    if not course and file_name:
        m = re.search(r"《(.+?)》", file_name)
        if m:
            course = m.group(1).strip()

    if not d.tables:
        raise ValueError("周历 Word 文档里没有表格")
    tb = max(d.tables, key=lambda t: len(t.rows))
    rows = [[c.text.strip().replace("\n", " ") for c in r.cells] for r in tb.rows]
    result = _build_items(rows, course)
    return result


def parse_syllabus(file_bytes: bytes, default_course: str = "", file_name: str = "") -> dict:
    """按扩展名分派；file_name 只用于从《》里兜底取课程名。"""
    if file_name.lower().endswith((".docx",)):
        return parse_syllabus_docx(file_bytes, default_course, file_name)
    return parse_syllabus_xlsx(file_bytes, default_course)


_CN_NUM = {"零": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5,
           "六": 6, "七": 7, "八": 8, "九": 9, "十": 10}


def chapter_key_of(text: str) -> str | None:
    """从「第一章 测试导论（2h）」里取出章节序号，归一化为阿拉伯数字字符串。

    周历里写「第五章」，章节标题可能写「第五章」或「第5章」，统一成 "5" 便于匹配。
    """
    m = _CHAPTER_RE.search(text or "")
    if not m:
        return None
    raw = m.group(1)
    if raw.isdigit():
        return str(int(raw))
    if raw in _CN_NUM:
        return str(_CN_NUM[raw])
    if "十" in raw:
        a, _, b = raw.partition("十")
        tens = _CN_NUM.get(a, 1) if a else 1
        ones = _CN_NUM.get(b, 0) if b else 0
        return str(tens * 10 + ones) if (tens * 10 + ones) else None
    total = sum(_CN_NUM.get(ch, 0) for ch in raw)
    return str(total) if total else None


# 章节标题的截断符：小节号「§3.1」、破折号、括号、斜杠之后的都属于小节/副标题
_CHAPTER_STOP = re.compile(r"§|--|—|–|／|/|（|\(|\[")


def chapter_title_of(text: str, max_len: int = 40) -> str | None:
    """从周历内容里取出干净的章节标题，用于自动建章节。

    「第3章 Word字处理软件 §3.1-§3.3创建文档的基本操作」→「第3章 Word字处理软件」
    「第4章 Excel电子表格软件-- 数据处理…」        →「第4章 Excel电子表格软件」
    「第7章 海量医学数据的管理（一」                →「第7章 海量医学数据的管理」
    没有「第X章」时返回 None。
    """
    m = _CHAPTER_RE.search(text or "")
    if not m:
        return None
    rest = text[m.start():]
    s = _CHAPTER_STOP.search(rest)
    if s:
        rest = rest[: s.start()]
    title = re.sub(r"\s+", " ", rest).strip(" -—·、,，。:：;；")
    if not title:
        return None
    return title[:max_len]


def build_template() -> bytes:
    """生成周历模板 xlsx（含表头与两行示例）。"""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "教学周历"
    head_font = Font(bold=True, color="FFFFFF")
    fill = PatternFill("solid", fgColor="4F46E5")
    for j, name in enumerate(TEMPLATE_HEADER, start=1):
        c = ws.cell(row=1, column=j, value=name)
        c.font = head_font
        c.fill = fill
        c.alignment = Alignment(horizontal="center", vertical="center")
    for i, row in enumerate(TEMPLATE_SAMPLE, start=2):
        for j, v in enumerate(row, start=1):
            ws.cell(row=i, column=j, value=v)
    widths = [8, 20, 30, 12, 12, 34, 30]
    for j, w in enumerate(widths, start=1):
        ws.column_dimensions[ws.cell(row=1, column=j).column_letter].width = w
    bio = io.BytesIO()
    wb.save(bio)
    wb.close()
    return bio.getvalue()
