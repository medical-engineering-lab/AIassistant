"""教案 Word 处理：文本提取、填写授课时间、转 PDF。"""
import os
import re
import shutil
import subprocess
import tempfile
from html import escape

import docx

CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
]

# 教案里常见的授课时间标签（越具体的放前面，避免误匹配「出版时间」之类）
TIME_LABELS = ("教学时间", "授课时间", "上课时间", "授课日期", "上课日期", "时间")


def lesson_hours(section: str) -> int:
    """节次 → 学时：'1-2' 计 2 学时，单节计 1 学时。"""
    nums = re.findall(r"\d+", section or "")
    if len(nums) >= 2:
        a, b = int(nums[0]), int(nums[1])
        if b >= a:
            return b - a + 1
    return 1


def format_teaching_time(date: str, start_time: str, end_time: str, section: str = "") -> str:
    """按教案原有格式生成授课时间：2026年8月25日13时30分-15时05分计2学时"""
    y, m, d = (date.split("-") + ["", "", ""])[:3]
    try:
        yi, mi, di = int(y), int(m), int(d)
    except Exception:  # noqa: BLE001
        return ""
    sh, sm = ((start_time or "08:00").split(":") + ["00"])[:2]
    eh, em = ((end_time or "09:40").split(":") + ["00"])[:2]
    try:
        shi, ehi = int(sh), int(eh)
    except Exception:  # noqa: BLE001
        shi, ehi = 8, 9
    hours = lesson_hours(section)
    return f"{yi}年{mi}月{di}日{shi}时{sm}分-{ehi}时{em}分计{hours}学时"


def extract_text(path: str, limit: int = 1200) -> str:
    """提取 docx 的文本（段落 + 表格），用于匹配与预览。读取失败返回空串。"""
    try:
        doc = docx.Document(path)
    except Exception:  # noqa: BLE001
        return ""
    parts: list[str] = []
    try:
        for p in doc.paragraphs:
            t = p.text.strip()
            if t:
                parts.append(t)
        for tb in doc.tables:
            for row in tb.rows:
                cells = [c.text.strip().replace("\n", " ") for c in row.cells]
                line = " | ".join([c for c in cells if c])
                if line:
                    parts.append(line)
    except Exception:  # noqa: BLE001
        pass
    # 表格单元格会重复出现（合并单元格），去重后更利于关键词判断
    seen: set[str] = set()
    uniq: list[str] = []
    for t in parts:
        if t not in seen:
            seen.add(t)
            uniq.append(t)
    text = "\n".join(uniq)
    return text[:limit]


def ensure_docx(path: str, workdir: str) -> str | None:
    """.doc（旧格式）转成 .docx，python-docx 才能处理；已是 docx 则原样返回。"""
    low = path.lower()
    if low.endswith(".docx"):
        return path
    if not low.endswith(".doc"):
        return None
    dst = os.path.join(workdir, os.path.splitext(os.path.basename(path))[0] + ".docx")
    idx = 1
    while os.path.exists(dst):
        dst = os.path.join(workdir, f"{os.path.splitext(os.path.basename(path))[0]}_{idx}.docx")
        idx += 1
    if os.name != "nt":
        # Linux / Docker：用 LibreOffice 把 .doc 转成 .docx
        src_dir = os.path.dirname(os.path.abspath(path))
        if _soffice_convert(path, src_dir, "docx"):
            produced = os.path.join(src_dir, os.path.splitext(os.path.basename(path))[0] + ".docx")
            if os.path.exists(produced):
                shutil.move(produced, dst)
                return dst
        print("[docx] .doc 转 .docx 失败：LibreOffice 不可用")
        return None
    try:
        import pythoncom  # type: ignore
        import win32com.client as win32  # type: ignore

        pythoncom.CoInitialize()
        word = None
        try:
            word = win32.DispatchEx("Word.Application")
            word.Visible = False
            word.DisplayAlerts = 0
            doc = word.Documents.Open(os.path.abspath(path), ReadOnly=True)
            try:
                doc.SaveAs(os.path.abspath(dst), FileFormat=16)  # 16 = docx
            finally:
                doc.Close(False)
        finally:
            try:
                if word is not None:
                    word.Quit()
            except Exception:  # noqa: BLE001
                pass
            try:
                pythoncom.CoUninitialize()
            except Exception:  # noqa: BLE001
                pass
    except Exception as e:  # noqa: BLE001
        print(f"[docx] .doc 转 .docx 失败：{e}")
        return None
    return dst if os.path.exists(dst) else None


def _set_cell_text(cell, value: str) -> bool:
    """尽量保留原格式的写入：改首个 run，清空其余 run。"""
    if not cell.paragraphs:
        cell.add_paragraph(value)
        return True
    p = cell.paragraphs[0]
    if not p.runs:
        run = p.add_run(value)
        if run.font.size is None:
            run.font.size = None
        return True
    p.runs[0].text = value
    for r in p.runs[1:]:
        r.text = ""
    for extra in cell.paragraphs[1:]:
        for r in extra.runs:
            r.text = ""
    return True


def _row_cells(row):
    """合并单元格在 row.cells 里会重复出现，按底层 <w:tc> 去重后返回真实单元格。"""
    out, seen = [], set()
    for c in row.cells:
        key = id(c._tc)
        if key in seen:
            continue
        seen.add(key)
        out.append(c)
    return out


def fill_teaching_time(src: str, dst: str, time_text: str) -> str:
    """把授课时间写入教案，返回写入方式（table / paragraph / appended）。

    表格形态（教案常见）：标签格「教学时间 / 授课时间」右侧是值格，
    只改值格、保持教案原有格式（如 2026年8月25日13时30分-15时05分计2学时）。
    """
    doc = docx.Document(src)

    # 1) 表格中「授课时间」标签 → 填同行右侧的值单元格
    for tb in doc.tables:
        for r_i, row in enumerate(tb.rows):
            cells = _row_cells(row)
            for c_i, cell in enumerate(cells):
                ct = cell.text.strip()
                for label in TIME_LABELS:
                    if not (ct.startswith(label) or ct == label):
                        continue
                    # 右侧还有单元格 → 写值格（保留教案原有格式，不带标签）
                    if c_i + 1 < len(cells):
                        _set_cell_text(cells[c_i + 1], time_text)
                        doc.save(dst)
                        return "table"
                    # 否则写下方同列单元格
                    if r_i + 1 < len(tb.rows):
                        nxt = _row_cells(tb.rows[r_i + 1])
                        if c_i < len(nxt):
                            _set_cell_text(nxt[c_i], time_text)
                            doc.save(dst)
                            return "table"
                    # 没有值格：写在标签格内（保留标签）
                    _set_cell_text(cell, f"{label}：{time_text}")
                    doc.save(dst)
                    return "table"

    # 2) 段落正则替换「授课时间：xxx」
    pat = re.compile(rf"({'|'.join(TIME_LABELS)})[:：]\s*[^\n。；;]*")
    for p in doc.paragraphs:
        if pat.search(p.text):
            new = pat.sub(lambda m: f"{m.group(1)}：{time_text}", p.text, count=1)
            if p.runs:
                p.runs[0].text = new
                for r in p.runs[1:]:
                    r.text = ""
            else:
                p.add_run(new)
            doc.save(dst)
            return "paragraph"

    # 3) 都没有则追加到文档末尾
    doc.add_paragraph(f"授课时间：{time_text}")
    doc.save(dst)
    return "appended"


def _docx_to_html(src: str) -> str:
    """把 docx 转成简单 HTML（Word COM 不可用时的兜底渲染）。"""
    doc = docx.Document(src)
    parts = [
        '<meta charset="utf-8">',
        "<style>body{font-family:'Microsoft YaHei',SimSun,sans-serif;font-size:12pt;line-height:1.5;}"
        "table{border-collapse:collapse;width:100%;margin:8px 0}"
        "td,th{border:1px solid #666;padding:4px 6px;font-size:11pt}"
        "h1,h2,h3{font-size:16pt}</style>",
    ]
    for p in doc.paragraphs:
        t = escape(p.text.strip())
        if t:
            parts.append(f"<p>{t}</p>")
    for tb in doc.tables:
        parts.append("<table>")
        for row in tb.rows:
            parts.append("<tr>" + "".join(f"<td>{escape(c.text.strip())}</td>" for c in row.cells) + "</tr>")
        parts.append("</table>")
    return "\n".join(parts)


def _pdf_via_chrome(src: str, dst: str) -> bool:
    chrome = next((c for c in CHROME_CANDIDATES if os.path.exists(c)), None)
    if not chrome:
        return False
    tmp_dir = tempfile.mkdtemp(prefix="qb-html-")
    try:
        html_path = os.path.join(tmp_dir, "plan.html")
        with open(html_path, "w", encoding="utf-8") as f:
            f.write(_docx_to_html(src))
        out_dir = os.path.dirname(dst)
        os.makedirs(out_dir, exist_ok=True)
        cmd = [
            chrome, "--headless=new", "--disable-gpu", "--no-sandbox",
            "--no-pdf-header-footer", f"--print-to-pdf={dst}", f"file:///{html_path}",
        ]
        r = subprocess.run(cmd, timeout=120, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if r.returncode == 0 and os.path.exists(dst):
            return True
        # 老版本 Chrome 无 --no-pdf-header-footer
        cmd.remove("--no-pdf-header-footer")
        r = subprocess.run(cmd, timeout=120, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return r.returncode == 0 and os.path.exists(dst)
    except Exception:  # noqa: BLE001
        return False
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


SOFFICE_CANDIDATES = (
    "/usr/bin/soffice",
    "/usr/bin/libreoffice",
    "/opt/libreoffice/program/soffice",
    "/usr/local/bin/soffice",
)


def _soffice_bin() -> str | None:
    """定位 LibreOffice 可执行文件。"""
    return (
        os.getenv("QB_SOFFICE")
        or next((c for c in SOFFICE_CANDIDATES if os.path.exists(c)), None)
        or shutil.which("soffice")
        or shutil.which("libreoffice")
    )


def _soffice_convert(src: str, out_dir: str, fmt: str) -> bool:
    """LibreOffice 无头转换：把 src 转成 fmt（pdf / docx）输出到 out_dir。"""
    soffice = _soffice_bin()
    if not soffice:
        return False
    os.makedirs(out_dir, exist_ok=True)
    profile = tempfile.mkdtemp(prefix="qb-lo-")
    cmd = [
        soffice, "--headless", "--norestore", "--invisible",
        f"-env:UserInstallation=file://{profile}",
        "--convert-to", fmt, "--outdir", out_dir, os.path.abspath(src),
    ]
    try:
        r = subprocess.run(cmd, timeout=180, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        produced = os.path.join(out_dir, os.path.splitext(os.path.basename(src))[0] + "." + fmt)
        if os.path.exists(produced):
            return True
        print(f"[docx] LibreOffice 转换失败：{r.stderr.decode('utf-8', 'ignore')[:300]}")
        return False
    except Exception as e:  # noqa: BLE001
        print(f"[docx] LibreOffice 不可用：{e}")
        return False
    finally:
        shutil.rmtree(profile, ignore_errors=True)


def _pdf_via_libreoffice(src: str, dst: str) -> bool:
    """Linux / Docker：LibreOffice 无头转换 docx → pdf。"""
    out_dir = os.path.dirname(os.path.abspath(dst))
    if not _soffice_convert(src, out_dir, "pdf"):
        return False
    produced = os.path.join(out_dir, os.path.splitext(os.path.basename(src))[0] + ".pdf")
    if os.path.abspath(produced) != os.path.abspath(dst):
        shutil.move(produced, dst)
    return True


def to_pdf(src: str, dst: str) -> str:
    """Word/DOCX → PDF。

    - Linux / Docker：优先 LibreOffice（返回 "libreoffice"），失败回退 Chrome；
    - Windows：优先本机 Word COM（返回 "word"），失败回退 Chrome（返回 "chrome"）。
    全部失败时抛异常。
    """
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    if os.name != "nt":
        if _pdf_via_libreoffice(src, dst):
            return "libreoffice"
        if _pdf_via_chrome(src, dst):
            return "chrome"
        raise RuntimeError("PDF 转换失败：LibreOffice 与 Chrome 均不可用")
    try:
        import pythoncom  # type: ignore
        import win32com.client as win32  # type: ignore

        pythoncom.CoInitialize()
        word = None
        try:
            word = win32.DispatchEx("Word.Application")
            word.Visible = False
            word.DisplayAlerts = 0
            doc = word.Documents.Open(os.path.abspath(src), ReadOnly=True)
            try:
                # FileFormat=17 → PDF
                doc.SaveAs(os.path.abspath(dst), FileFormat=17)
            finally:
                doc.Close(False)
            return "word"
        finally:
            try:
                if word is not None:
                    word.Quit()
            except Exception:  # noqa: BLE001
                pass
            try:
                pythoncom.CoUninitialize()
            except Exception:  # noqa: BLE001
                pass
    except Exception as e:  # noqa: BLE001
        print(f"[docx] Word COM 转换失败，回退 Chrome：{e}")
    if _pdf_via_chrome(src, dst):
        return "chrome"
    raise RuntimeError("PDF 转换失败：本机 Word 与 Chrome 均不可用")
