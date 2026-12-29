/**
 * 试卷文档构建（排版严格参照标准试卷样例）：
 *  - 页面：A4，四周页边距 2cm
 *  - 正文：宋体五号（10.5pt），固定行距 14 磅，不缩进
 *  - 页眉：第 1 行「单位        试卷名」居中加粗 18pt；第 2 行「年级 / 专业 / 层次 / 考试时间」14pt
 *  - 页脚：「第 N 页    共 M 页」+「单位教务处监制」
 *  - 题型：加粗的「一、单项选择题（30题×1分=30分）」，题型内重新编号
 *  - 选项：短选项两列并排（制表位对齐），长选项单列，选项末尾统一带「；」
 *  - 默认不含答案与解析
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  LineRuleType,
  PageNumber,
  Paragraph,
  TabStopPosition,
  TabStopType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx'
import { Question, QuestionType, QUESTION_TYPE_LABEL } from '../types'

export interface PaperOptions {
  /** 试卷名称：用于页眉标题与导出文件名 */
  paperName?: string
  /** 页眉单位（学校 / 院系） */
  school?: string
  /** 页眉是否显示「年级 / 专业 / 层次 / 考试时间」行，默认显示 */
  headerInfo?: boolean
  /** 考试时间文本，如「2024-2025学年第二学期」 */
  examTime?: string
  /** 是否显示页脚（页码 + 教务处监制），默认显示 */
  footer?: boolean
  /** 是否含答案，默认不含 */
  withAnswer?: boolean
  /** 是否含解析，默认不含 */
  withAnalysis?: boolean
  /** 文末是否附「参考答案」（另起一页，选择题用表格），默认附 */
  answerSheet?: boolean
}

/** 宋体（含 eastAsia，保证中文正确渲染） */
const SONG = { ascii: '宋体', eastAsia: '宋体', hAnsi: '宋体', cs: '宋体', hint: 'eastAsia' }
const BODY_SIZE = 21 // 五号 = 10.5pt
const HEAD_SIZE = 36 // 页眉单位行 18pt
const INFO_SIZE = 28 // 页眉信息行 14pt
const LINE = { line: 280, lineRule: LineRuleType.EXACT } // 固定行距 14 磅
const MARGIN = 1134 // 2cm（twips）
/** 第二列制表位 ≈ 8.5cm */
const SECOND_COL = 4819

/** 题型展示顺序 */
const TYPE_ORDER: QuestionType[] = ['single', 'multiple', 'judge', 'fill', 'short', 'case']
const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']

/** 试卷里的题型名称（比题库标签更贴近标准试卷） */
const PAPER_TYPE_LABEL: Record<string, string> = {
  single: '单项选择题',
  multiple: '多项选择题',
  judge: '判断题',
  fill: '填空题',
  short: '简答题',
  case: '综合题',
}

/** 各题型默认分值 */
const DEFAULT_SCORE: Record<string, number> = {
  single: 1,
  multiple: 2,
  judge: 1,
  fill: 2,
  short: 5,
  case: 10,
}

/**
 * 选项文本：去掉已有前缀后规范成「A. 文本；」。
 * 与样例一致：选项末尾统一带中文分号。
 */
export function normOption(opt: string, idx: number): string {
  const letter = String.fromCharCode(65 + idx)
  // 去掉原有前缀（A. / A．/ A、/ A) / A: …）
  let raw = (opt || '').trim().replace(/^[A-Da-d][.．、）)\]:：]\s*/, '')
  // 与标准试卷一致：选项末尾统一用中文分号
  raw = raw.replace(/[。.]\s*$/, '')
  if (raw && !/[；;，,、？?！!）)]$/.test(raw)) raw += '；'
  return `${letter}. ${raw}`
}

/** 判断选项是否短到可以两列并排（与标准试卷一致：约 20 字以内才并排） */
export function shortOptions(opts: string[]): boolean {
  return opts.length > 0 && opts.every((o) => (o || '').length <= 20)
}

export interface Group {
  type: QuestionType
  label: string
  items: Question[]
  score: number
}

/** 按题型分组，保持固定展示顺序 */
export function groupByType(questions: Question[]): Group[] {
  const map = new Map<QuestionType, Question[]>()
  questions.forEach((q) => {
    const list = map.get(q.type) || []
    list.push(q)
    map.set(q.type, list)
  })
  const types = TYPE_ORDER.filter((t) => map.has(t))
  map.forEach((_, t) => {
    if (!types.includes(t)) types.push(t)
  })
  return types.map((t) => {
    const items = map.get(t) || []
    const scores = new Set(items.map((q) => q.score || DEFAULT_SCORE[t] || 1))
    return {
      type: t,
      label: PAPER_TYPE_LABEL[t] || QUESTION_TYPE_LABEL[t] || t,
      items,
      score: scores.size === 1 ? Number([...scores][0]) : 0,
    }
  })
}

/** 题型标题，如「一、单项选择题（30题×1分=30分）」 */
export function typeHeading(g: Group, index: number): string {
  const n = g.items.length
  if (g.score > 0) {
    return `${CN_NUM[index] || index + 1}、${g.label}（${n}题×${g.score}分=${n * g.score}分）`
  }
  const sum = g.items.reduce((s, q) => s + (q.score || DEFAULT_SCORE[g.type] || 1), 0)
  return `${CN_NUM[index] || index + 1}、${g.label}（${n}题，共${sum}分）`
}

function bodyPara(text: string, opts: { bold?: boolean; color?: string; twoCol?: boolean } = {}) {
  return new Paragraph({
    spacing: LINE,
    tabStops: opts.twoCol ? [{ type: TabStopType.LEFT, position: SECOND_COL }] : undefined,
    children: [
      new TextRun({ text, bold: opts.bold, color: opts.color, font: SONG, size: BODY_SIZE }),
    ],
  })
}

/** 题干/长文本按换行拆成多段（代码题等） */
function pushLines(out: (Paragraph | Table)[], text: string, prefix = '', color?: string) {
  const lines = (text || '').split(/\r?\n/)
  lines.forEach((ln, i) => {
    out.push(bodyPara((i === 0 ? prefix : '') + ln, { color }))
  })
}

/** 答案表每行题号个数 */
export const ANSWER_COLS = 5
/** 答案表里用表格呈现的题型（选择类） */
export const TABLE_TYPES: QuestionType[] = ['single', 'multiple', 'judge']

/** 答案表单元格（细边框、居中） */
function answerCell(text: string, bold = false) {
  const bd = { style: BorderStyle.SINGLE, size: 4, color: '000000' }
  return new TableCell({
    borders: { top: bd, bottom: bd, left: bd, right: bd },
    margins: { top: 40, bottom: 40, left: 60, right: 60 },
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: LINE,
        children: [new TextRun({ text, bold, font: SONG, size: BODY_SIZE })],
      }),
    ],
  })
}

/**
 * 构建文末「参考答案」：
 *  - 选择类（单选 / 多选 / 判断）：表格，第一行题号、第二行答案，每行 5 组
 *      一、单项选择题（30题×1分=30分）
 *      1  2  3  4  5
 *      A  D  C  B  A
 *  - 其它题型：按「N. 答案」逐条列出
 */
export function buildAnswerSheet(groups: Group[]): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = []
  groups.forEach((g, gi) => {
    out.push(bodyPara(typeHeading(g, gi), { bold: true }))
    if (TABLE_TYPES.includes(g.type)) {
      const rows: TableRow[] = []
      for (let start = 0; start < g.items.length; start += ANSWER_COLS) {
        const nums: string[] = []
        const ans: string[] = []
        for (let c = 0; c < ANSWER_COLS; c++) {
          const q = g.items[start + c]
          nums.push(q ? String(start + c + 1) : '')
          ans.push(q ? (q.answer || '').trim() : '')
        }
        rows.push(new TableRow({ children: nums.map((n) => answerCell(n, true)) }))
        rows.push(new TableRow({ children: ans.map((a) => answerCell(a)) }))
      }
      out.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }))
      out.push(new Paragraph({ spacing: LINE, children: [] }))
    } else {
      g.items.forEach((q, i) => {
        const tmp: Paragraph[] = []
        pushLines(tmp, `${i + 1}. ${q.answer || ''}`)
        out.push(...tmp)
      })
    }
  })
  return out
}

/** 构建标准排版的试卷 Word 文档 */
export function buildPaperDocument(questions: Question[], opts: PaperOptions = {}): Document {
  const school = (opts.school || '').trim()
  const paperName = (opts.paperName || '试题').trim()
  const showInfo = opts.headerInfo !== false
  const showFooter = opts.footer !== false

  // ===== 页眉 =====
  const headerChildren: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: LINE,
      children: [
        new TextRun({
          text: school ? `${school}${'　'.repeat(8)}${paperName}` : paperName,
          bold: true,
          font: SONG,
          size: HEAD_SIZE,
        }),
      ],
    }),
  ]
  if (showInfo) {
    headerChildren.push(
      new Paragraph({
        spacing: LINE,
        children: [
          new TextRun({
            text: `年级        专业                层次                        考试时间：${(opts.examTime || '').trim()}`,
            bold: true,
            font: SONG,
            size: INFO_SIZE,
          }),
        ],
      }),
    )
  }

  // ===== 页脚 =====
  const footerChildren: Paragraph[] = []
  if (showFooter) {
    footerChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: LINE,
        children: [
          new TextRun({ text: '第 ', font: SONG, size: BODY_SIZE }),
          new TextRun({ children: [PageNumber.CURRENT], font: SONG, size: BODY_SIZE }),
          new TextRun({ text: ' 页    共 ', font: SONG, size: BODY_SIZE }),
          new TextRun({ children: [PageNumber.TOTAL_PAGES], font: SONG, size: BODY_SIZE }),
          new TextRun({ text: ' 页', font: SONG, size: BODY_SIZE }),
        ],
      }),
    )
    if (school) {
      footerChildren.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: LINE,
          children: [new TextRun({ text: `${school}教务处监制`, font: SONG, size: BODY_SIZE })],
        }),
      )
    }
  }

  // ===== 正文 =====
  const children: (Paragraph | Table)[] = []
  const groups = groupByType(questions)
  groups.forEach((g, gi) => {
    children.push(bodyPara(typeHeading(g, gi), { bold: true }))
    g.items.forEach((q, i) => {
      pushLines(children, q.question, `${i + 1}. `)
      const os = (q.options || []).map(normOption)
      if (shortOptions(os)) {
        for (let k = 0; k < os.length; k += 2) {
          const pair = [os[k], os[k + 1]].filter(Boolean)
          children.push(bodyPara(pair.join('\t'), { twoCol: true }))
        }
      } else if (os.length) {
        os.forEach((o) => pushLines(children, o))
      }
      if (opts.withAnswer) {
        pushLines(children, `答案：${q.answer || ''}`, '', '1d4ed8')
      }
      if (opts.withAnalysis && q.analysis) {
        pushLines(children, `解析：${q.analysis}`, '', '555555')
      }
    })
  })

  // ===== 文末参考答案（另起一页）=====
  if (opts.answerSheet !== false) {
    children.push(
      new Paragraph({
        pageBreakBefore: true,
        alignment: AlignmentType.CENTER,
        spacing: LINE,
        children: [new TextRun({ text: '参考答案', bold: true, font: SONG, size: 24 })],
      }),
    )
    children.push(...buildAnswerSheet(groups))
  }

  return new Document({
    styles: { default: { document: { run: { font: SONG, size: BODY_SIZE } } } },
    sections: [
      {
        properties: {
          page: { margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN } },
        },
        headers: headerChildren.length ? { default: new Header({ children: headerChildren }) } : undefined,
        footers: footerChildren.length ? { default: new Footer({ children: footerChildren }) } : undefined,
        children,
      },
    ],
  })
}
