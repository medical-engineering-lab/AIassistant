"""教务系统导出的「周次 × 星期 × 节次」网格课表解析。

网格结构：
  - 某行为星期表头：周一 ~ 周日（每天横向合并 6 列）
  - 紧接着一行节次表头：1-2 / 3-4 / 5-6 / 7-8 / 9-10 / 11-12
  - 之后每行 A 列为「第N周（MM/DD-MM/DD）」，单元格内容为多行文本：
      课程名[理论/实验] \\n 教师 \\n 地点 \\n 班级
    一个单元格可能上下堆叠多节课（每 4 行一条）。
"""
import datetime as _dt
import io
import re

import openpyxl

# 节次 → 上课起止时间（与教务系统一致）
SECTION_TIMES: dict[str, tuple[str, str]] = {
    "1-2": ("08:00", "09:40"),
    "3-4": ("09:55", "11:30"),
    "5-6": ("13:30", "15:05"),
    "7-8": ("15:25", "17:00"),
    "9-10": ("18:00", "19:35"),
    "11-12": ("19:45", "21:20"),
}

_WEEKDAY_MAP = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "日": 7, "天": 7}

_WEEK_RE = re.compile(r"第\s*(\d+)\s*周\s*[（(]\s*(\d{1,2})/(\d{1,2})\s*[-–—]\s*(\d{1,2})/(\d{1,2})\s*[）)]")
_COURSE_RE = re.compile(r"^(?P<name>[^\[\]]{1,80})\[(?P<kind>[^\[\]]*)\]\s*$")
# 常见课程类型（用于区分「课程[实验]」与「班级[1-41]」这类行）
_KNOWN_KINDS = {"理论", "实验", "实训", "实习", "上机", "理论课", "实验课", "实训课", "线上", "线下", "混合", "实践"}
_KIND_NUM_RE = re.compile(r"^[\d\s;,，；/\-]*$")


def _norm(v) -> str:
    return str(v).strip() if v is not None else ""


def _split_lines(text: str) -> list[str]:
    return [x.strip() for x in re.split(r"[\r\n]+", text) if x.strip()]


def _infer_year(month: int, day: int, base_year: int | None = None) -> int:
    """周起始日必须是周一，据此在候选年份中推断学期年份。"""
    today = _dt.date.today()
    candidates = [base_year] if base_year else [today.year, today.year + 1, today.year - 1]
    for y in candidates:
        try:
            if _dt.date(int(y), month, day).weekday() == 0:
                return int(y)
        except ValueError:
            continue
    return base_year or today.year


def _is_course_head(line: str) -> bool:
    """「课程[实验]」算课程行；「班级[1-41]」这类不算。"""
    m = _COURSE_RE.match(line)
    if not m:
        return False
    kind = (m.group("kind") or "").strip()
    if kind in _KNOWN_KINDS:
        return True
    # 类型是纯数字区间（1-41、1-50 等）→ 是班级行
    return not _KIND_NUM_RE.fullmatch(kind)


def _parse_cell(text: str) -> list[dict]:
    """把一个单元格解析为 1~N 条课程记录（每条 4 行：课程/教师/地点/班级）。"""
    lines = _split_lines(text)
    if not lines:
        return []

    if len(lines) % 4 == 0:
        blocks = [lines[i : i + 4] for i in range(0, len(lines), 4)]
    else:
        # 行数不是 4 的倍数时，按「课程行」语义切分
        blocks: list[list[str]] = []
        cur: list[str] = []
        for line in lines:
            if cur and (len(cur) >= 4 or (_is_course_head(line) and len(cur) >= 2)):
                blocks.append(cur)
                cur = []
            cur.append(line)
        if cur:
            blocks.append(cur)

    out = []
    for b in blocks:
        m = _COURSE_RE.match(b[0])
        course = m.group("name").strip() if m else b[0]
        kind = m.group("kind").strip() if m else ""
        # 班级行被当成首行时（如「2023xx01班[1-50]」），从其余行里找真正的课程行
        rest = b[1:]
        if kind and _KIND_NUM_RE.fullmatch(kind) and rest:
            m2 = _COURSE_RE.match(rest[0])
            if m2 and m2.group("kind") in _KNOWN_KINDS:
                class_name = b[0]
                course = m2.group("name").strip()
                kind = m2.group("kind").strip()
                teacher = rest[1] if len(rest) > 1 else ""
                location = rest[2] if len(rest) > 2 else ""
                out.append(
                    {
                        "course": course,
                        "kind": kind,
                        "teacher": teacher,
                        "location": location,
                        "className": class_name,
                    }
                )
                continue
        teacher = rest[0] if len(rest) > 0 else ""
        location = rest[1] if len(rest) > 1 else ""
        class_name = " ".join(rest[2:]) if len(rest) > 2 else ""
        if course:
            out.append({"course": course, "kind": kind, "teacher": teacher, "location": location, "className": class_name})
    return out


def parse_schedule(file_bytes: bytes, year: int | None = None) -> dict:
    """解析课表，返回 {events: [...], weeks: N, name_hint: str}。"""
    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    ws = wb.worksheets[0]
    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        raise ValueError("课表文件为空")

    # 1) 定位星期表头行
    header_row = -1
    for i, row in enumerate(rows[:6]):
        cells = [_norm(c) for c in row]
        if any(re.fullmatch(r"周[一二三四五六日天]", c) for c in cells):
            header_row = i
            break
    if header_row < 0:
        raise ValueError("未识别到课表表头（应包含 周一~周日）")

    # 2) 星期 + 节次 → 列映射
    col_map: dict[int, tuple[int, str]] = {}
    cur_weekday = 0
    for j in range(1, len(rows[header_row])):
        w = _norm(rows[header_row][j])
        m = re.fullmatch(r"周([一二三四五六日天])", w)
        if m:
            cur_weekday = _WEEKDAY_MAP[m.group(1)]
        sec_row = rows[header_row + 1] if header_row + 1 < len(rows) else ()
        sec = _norm(sec_row[j]) if j < len(sec_row) else ""
        if cur_weekday and re.fullmatch(r"\d{1,2}-\d{1,2}|\d{1,2}", sec):
            col_map[j] = (cur_weekday, sec)
    if not col_map:
        raise ValueError("未识别到节次表头（1-2、3-4…）")

    # 3) 逐周逐格解析
    events: list[dict] = []
    weeks = 0
    for row in rows[header_row + 2:]:
        label = _norm(row[0]) if row else ""
        wm = _WEEK_RE.search(label)
        if not wm:
            continue
        weeks += 1
        week_no = int(wm.group(1))
        month, day = int(wm.group(2)), int(wm.group(3))
        y = _infer_year(month, day, year)
        try:
            monday = _dt.date(y, month, day)
        except ValueError:
            continue

        for j, (weekday, sec) in col_map.items():
            if j >= len(row):
                continue
            cell = row[j]
            if cell is None or not _norm(cell):
                continue
            if re.fullmatch(r"周[一二三四五六日天]", _norm(cell)) or _WEEK_RE.search(_norm(cell)):
                continue
            start, end = SECTION_TIMES.get(sec, ("", ""))
            lesson_date = (monday + _dt.timedelta(days=weekday - 1)).isoformat()
            for item in _parse_cell(_norm(cell)):
                events.append(
                    {
                        "date": lesson_date,
                        "week": week_no,
                        "weekday": weekday,
                        "section": sec,
                        "startTime": start,
                        "endTime": end,
                        **item,
                    }
                )

    events.sort(key=lambda e: (e["date"], e["startTime"], e["course"]))
    wb.close()
    return {"events": events, "weeks": weeks}
