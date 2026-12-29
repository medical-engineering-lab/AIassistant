"""生成「导入课表」用的 Excel 模板。

结构与 schedule_parser.parse_schedule() 期望的教务课表网格完全一致：

  第 1 行：周一 ~ 周日（每天横向合并 6 列）
  第 2 行：节次 1-2 / 3-4 / 5-6 / 7-8 / 9-10 / 11-12
  第 3 行起：A 列写「第N周（MM/DD-MM/DD）」，其余单元格每节课占 4 行：

      示例课程A[理论]      ← 第 1 行：课程名 + 英文方括号类型
      张老师               ← 第 2 行：教师
      教学楼A-101          ← 第 3 行：地点
      2026级示例班         ← 第 4 行：班级

  同一个单元格内可上下继续堆叠第 2 节课（即 8 行）。

注意：A 列的周起始日期必须是「周一」，程序据此推断年份。
"""
import datetime as _dt
import io

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from .schedule_parser import SECTION_TIMES

DAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
SECTIONS = list(SECTION_TIMES.keys())  # 1-2 / 3-4 / 5-6 / 7-8 / 9-10 / 11-12
BRAND = "4F46E5"

# 示例内容：每节课 4 行（课程[类型] / 教师 / 地点 / 班级）
SAMPLE_ONE = "示例课程A[理论]\n张老师\n教学楼A-101\n2026级示例班"
SAMPLE_STACK = (
    "示例课程B[实验]\n李老师\n实验楼B-203\n2026级示例班\n"
    "示例课程C[理论]\n王老师\n教学楼A-102\n2026级示例班"
)

_NOTES = [
    "【课表导入模板 · 填写说明】",
    "",
    "1. 请勿改动第 1 行（周一~周日）与第 2 行（节次 1-2、3-4…）的结构，"
    "只填写第 3 行及以后的单元格。",
    "",
    "2. A 列写周次与日期范围，格式：第1周（03/02-03/08）",
    "   起始日期必须是「周一」（程序据此推断年份），结束日期为该周周日。",
    "",
    "3. 每个单元格内，一节课占 4 行，顺序固定为：",
    "       第1行  课程名[类型]     例：医学信息技术[理论]",
    "       第2行  教师             例：李老师",
    "       第3行  上课地点         例：教学楼A-101",
    "       第4行  班级             例：2026级医学信息1班",
    "",
    "4. 「类型」写在英文方括号里，常用值：理论 / 实验 / 实训 / 上机 / 实践 / 实习。",
    "   课程名与类型之间不要有空格。类型用于区分理论学时与实验学时。",
    "",
    "5. 同一节课次若有多门课（如分班上课），在同一个单元格内上下继续堆叠即可，"
    "   即第 5~8 行写第二门课，依此类推。",
    "",
    "6. 上课时间由「节次」自动换算，无需填写：",
] + [f"       {sec} 节：{st}-{et}" for sec, (st, et) in SECTION_TIMES.items()] + [
    "",
    "7. 没有课的行 / 单元格留空即可；周六、周日无课可整列留空。",
    "",
    "8. 教务系统直接导出的课表若与本模板结构相同（周次×星期×节次网格），"
    "   可不经修改直接上传。",
]


def _monday_of(base: _dt.date) -> _dt.date:
    """返回 base 所在周的周一。"""
    return base - _dt.timedelta(days=base.weekday())


def build_schedule_template(weeks: int = 8) -> bytes:
    """生成课表模板 xlsx 字节流。

    :param weeks: 预置的周数行（含示例内容的前两周，其余留空待填）
    """
    wb = Workbook()
    ws = wb.active
    ws.title = "课程表"

    thin = Side(style="thin", color="BFC7D5")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    head_fill = PatternFill("solid", fgColor=BRAND)
    head_font = Font(bold=True, color="FFFFFF")
    center = Alignment(horizontal="center", vertical="center")
    n_sec = len(SECTIONS)

    # ---- 第 1 行：星期（每天合并 6 列）----
    a1 = ws.cell(row=1, column=1, value="周次 \\ 节次")
    a1.font, a1.fill, a1.alignment, a1.border = head_font, head_fill, center, border
    for i, day in enumerate(DAYS):
        c0 = 2 + i * n_sec
        c1 = c0 + n_sec - 1
        ws.merge_cells(start_row=1, start_column=c0, end_row=1, end_column=c1)
        cell = ws.cell(row=1, column=c0, value=day)
        cell.font, cell.fill, cell.alignment = head_font, head_fill, center
        for c in range(c0, c1 + 1):
            ws.cell(row=1, column=c).border = border

    # ---- 第 2 行：节次 ----
    a2 = ws.cell(row=2, column=1, value="节次")
    a2.font, a2.fill, a2.alignment, a2.border = head_font, head_fill, center, border
    for i in range(len(DAYS)):
        for k, sec in enumerate(SECTIONS):
            cell = ws.cell(row=2, column=2 + i * n_sec + k, value=sec)
            cell.font, cell.fill, cell.alignment, cell.border = head_font, head_fill, center, border

    # ---- 第 3 行起：周次行 ----
    start = _monday_of(_dt.date.today())
    body = Alignment(wrap_text=True, vertical="top", horizontal="left")
    label_font = Font(bold=True)
    # 示例内容：第 1 周周一第 1-2 节（单节）；第 1 周周三第 5-6 节（堆叠两节）；第 2 周周二第 3-4 节
    samples = {
        (1, 0, 0): SAMPLE_ONE,
        (1, 2, 2): SAMPLE_STACK,
        (2, 1, 1): SAMPLE_ONE,
    }
    for w in range(1, weeks + 1):
        r = 2 + w
        monday = start + _dt.timedelta(days=7 * (w - 1))
        sunday = monday + _dt.timedelta(days=6)
        lab = ws.cell(row=r, column=1, value=f"第{w}周（{monday:%m/%d}-{sunday:%m/%d}）")
        lab.font = label_font
        lab.alignment = Alignment(horizontal="center", vertical="center")
        lab.border = border
        tall = False
        for d in range(len(DAYS)):
            for k in range(n_sec):
                cell = ws.cell(row=r, column=2 + d * n_sec + k)
                cell.border = border
                cell.alignment = body
                text = samples.get((w, d, k))
                if text:
                    cell.value = text
                    if text is SAMPLE_STACK:
                        tall = True
        ws.row_dimensions[r].height = 118 if tall else 72

    # ---- 列宽 / 冻结 ----
    ws.column_dimensions["A"].width = 22
    for c in range(2, 2 + len(DAYS) * n_sec):
        ws.column_dimensions[get_column_letter(c)].width = 15
    ws.row_dimensions[1].height = 24
    ws.row_dimensions[2].height = 22
    ws.freeze_panes = "B3"

    # ---- 第二张表：填写说明 ----
    note = wb.create_sheet("填写说明")
    note.column_dimensions["A"].width = 96
    for i, line in enumerate(_NOTES, start=1):
        c = note.cell(row=i, column=1, value=line)
        c.alignment = Alignment(wrap_text=True, vertical="top")
        if i == 1:
            c.font = Font(bold=True, size=13, color=BRAND)

    bio = io.BytesIO()
    wb.save(bio)
    wb.close()
    return bio.getvalue()
