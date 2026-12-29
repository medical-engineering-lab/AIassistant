import { useEffect, useMemo, useState } from 'react'
import {
  Card,
  Select,
  InputNumber,
  Button,
  Table,
  Tag,
  Space,
  Input,
  message,
  Popconfirm,
  Typography,
  Empty,
  Alert,
  Modal,
  Grid,
  List,
  Tooltip,
  Form,
  Segmented,
} from 'antd'
import {
  FileTextOutlined,
  DownloadOutlined,
  PlusOutlined,
  RedoOutlined,
  SearchOutlined,
  ArrowUpOutlined,
  ArrowDownOutlined,
  DeleteOutlined,
  EditOutlined,
} from '@ant-design/icons'
import { api } from '../lib/api'
import {
  Course,
  Chapter,
  Question,
  QuestionType,
  Difficulty,
  DIFFICULTY_LABEL,
  QUESTION_TYPE_LABEL,
  DEFAULT_SCORE,
  DEFAULT_EXAM_PLAN,
  EXAM_FULL_SCORE,
  ExamPlanRow,
} from '../types'
import { exportExcel, exportWord, exportPdf } from '../utils/export'
import { useI18n } from '../i18n'
import { useResponsive, byDevice } from '../lib/useResponsive'
import { usePaged } from '../lib/usePaged'

let seq = 0
const makePlan = (): ExamPlanRow[] =>
  DEFAULT_EXAM_PLAN.map((p) => ({ key: ++seq, ...p }))

/** 需要选项的客观题型 */
const OBJECTIVE: QuestionType[] = ['single', 'multiple', 'judge']

/** 按知识点组卷：一行 = 一个知识点 */
interface KpExamRow {
  kpId: number
  name: string
  chapterId: number
  chapterTitle: string
  available: number
  counts: Partial<Record<QuestionType, number>>
  difficulty: '' | Difficulty
}
/** 按知识点组卷：一列 = 一种题型（含分值） */
interface KpCol {
  type: QuestionType
  score: number
}

/** 按章节组卷：一行 = 一种题型，chapters 记录每章出几题 */
interface ChPlanRow {
  key: number
  type: QuestionType
  /** 计划题量（章节分配之和应等于它） */
  count: number
  score: number
  difficulty: '' | Difficulty
  chapters: Record<number, number>
}

/** 章节分配弹窗正在编辑的题型行 */
let chSeq = 0
const makeChPlan = (): ChPlanRow[] =>
  DEFAULT_EXAM_PLAN.map((p) => ({ key: ++chSeq, ...p, difficulty: '' as const, chapters: {} }))

/** 能力层次：题库里存的是布鲁姆层次，展示成教学目标说法 */
const ABILITY_ORDER = ['记忆', '应用', '分析']
const ABILITY_LABEL: Record<string, string> = {
  记忆: '了解（记忆）',
  应用: '掌握（应用）',
  分析: '综合运用（分析）',
}

export default function SmartExam() {
  const { t } = useI18n()
  const { isMobile, isTablet, device } = useResponsive()
  const [courses, setCourses] = useState<Course[]>([])
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [courseId, setCourseId] = useState<number | null>(null)
  const [chapterIds, setChapterIds] = useState<number[]>([])
  const [plan, setPlan] = useState<ExamPlanRow[]>(makePlan)
  const [poolStats, setPoolStats] = useState<Record<string, number>>({})
  const [easy, setEasy] = useState(30)
  const [medium, setMedium] = useState(60)
  const [hard, setHard] = useState(10)
  const [papers, setPapers] = useState<any[]>([])
  /** 「我的试卷」分页受控：删除试卷后总数变少时自动收敛页码，避免停在空白页 */
  const [paperPage, setPaperPage] = useState(1)
  const [paperPageSize, setPaperPageSize] = useState(6)
  const paperTotalPages = Math.max(1, Math.ceil(papers.length / paperPageSize))
  const safePaperPage = Math.min(paperPage, paperTotalPages)
  useEffect(() => {
    if (paperPage !== safePaperPage) setPaperPage(safePaperPage)
  }, [paperPage, safePaperPage])
  const [current, setCurrent] = useState<{ paper: any; questions: Question[]; totalScore: number } | null>(null)
  const [loading, setLoading] = useState(false)
  // 试卷内题目是否全部展开（显示答案与解析），默认展开
  const [expandAll, setExpandAll] = useState(true)
  // 试卷名称：生成时可指定，生成后也可在「我的试卷」里重命名
  const [paperName, setPaperName] = useState('')
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameId, setRenameId] = useState<number | null>(null)
  const [renameName, setRenameName] = useState('')
  // 一次生成几份（份间题目重复率控制在 20% 以内）
  const [copies, setCopies] = useState(1)
  const [lastBatch, setLastBatch] = useState<{ papers: any[]; max: number; limit: number } | null>(null)
  // ===== 组卷模式：type = 按题型配额；kp = 按知识点设置题量；chapter = 按章节设置题量 =====
  const [mode, setMode] = useState<'type' | 'kp' | 'chapter'>('type')
  const [kpCols, setKpCols] = useState<KpCol[]>([
    { type: 'single', score: 1 },
    { type: 'short', score: 5 },
  ])
  const [kpRows, setKpRows] = useState<KpExamRow[]>([])
  const [kpLoading, setKpLoading] = useState(false)
  const [newKpCol, setNewKpCol] = useState<QuestionType>('multiple')
  /** 按知识点组卷：当前显示的章节（一次只显示一章的知识点） */
  const [kpChapterId, setKpChapterId] = useState<number | null>(null)

  // ===== 按章节设置题量 =====
  const [chPlan, setChPlan] = useState<ChPlanRow[]>(makeChPlan)
  const [chStats, setChStats] = useState<any>({ chapters: [], matrix: {}, difficulty: {}, ability: {} })
  const [chEditKey, setChEditKey] = useState<number | null>(null)
  const [chModalOpen, setChModalOpen] = useState(false)
  const [lastSummary, setLastSummary] = useState<any>(null)

  // ===== 试卷内容编辑（增 / 删 / 改 / 查）=====
  const [editItems, setEditItems] = useState<Question[]>([])
  const [dirty, setDirty] = useState(false)
  const [savingItems, setSavingItems] = useState(false)
  const [qKeyword, setQKeyword] = useState('')
  const [qType, setQType] = useState<QuestionType | ''>('')
  const [qDiff, setQDiff] = useState<Difficulty | ''>('')
  // 从题库添加题目
  const [addOpen, setAddOpen] = useState(false)
  const [cands, setCands] = useState<Question[]>([])
  const [candTotal, setCandTotal] = useState(0)
  const [candPage, setCandPage] = useState(1)
  const [candKw, setCandKw] = useState('')
  const [candType, setCandType] = useState<QuestionType | ''>('')
  const [candDiff, setCandDiff] = useState<Difficulty | ''>('')
  const [candSel, setCandSel] = useState<number[]>([])
  const [candLoading, setCandLoading] = useState(false)
  // 修改单个题目的内容（题干 / 选项 / 答案 / 解析 / 题型 / 难度 / 分值）
  const [qeOpen, setQeOpen] = useState(false)
  const [qe, setQe] = useState<Question | null>(null)
  const [qeOpts, setQeOpts] = useState<string[]>([])
  const [qeSaving, setQeSaving] = useState(false)
  const [qeType, setQeType] = useState<QuestionType>('single')
  const [qeForm] = Form.useForm()

  const totalCount = useMemo(() => plan.reduce((s, r) => s + (r.count || 0), 0), [plan])
  const totalScore = useMemo(() => plan.reduce((s, r) => s + (r.count || 0) * (r.score || 0), 0), [plan])
  const isFull = totalScore === EXAM_FULL_SCORE

  useEffect(() => {
    api.get('/courses').then((r) => {
      setCourses(r.data.courses)
      if (r.data.courses.length) onCourse(r.data.courses[0].id)
    })
    api.get('/exam').then((r) => setPapers(r.data.papers))
  }, [])

  useEffect(() => {
    if (!kpRows.length) return
    if (kpChapterId == null || !kpRows.some((r) => r.chapterId === kpChapterId)) {
      setKpChapterId(kpRows[0].chapterId)
    }
  }, [kpRows, kpChapterId])

  useEffect(() => {
    if (!courseId) return setPoolStats({})
    const qs = chapterIds.length ? `&chapterIds=${chapterIds.join(',')}` : ''
    api.get(`/exam/pool-stats?courseId=${courseId}${qs}`).then((r) => setPoolStats(r.data.stats || {}))
  }, [courseId, chapterIds])

  const onCourse = (id: number) => {
    setCourseId(id)
    setChapterIds([])
    setPaperName(`${courses.find((c) => c.id === id)?.name || ''}试题`)
    api.get(`/courses/${id}/chapters`).then((r) => setChapters(r.data.chapters))
    // 按章节组卷：拉取「章节 × 题型」可用题量，换课程时清空已分配的数量
    setChPlan(makeChPlan())
    api
      .get('/exam/chapter-stats', { params: { courseId: id } })
      .then((r) => setChStats(r.data))
      .catch(() => setChStats({ chapters: [], matrix: {}, difficulty: {}, ability: {} }))
    // 按知识点组卷：拉取全部知识点（含每章标题与题量）
    setKpLoading(true)
    api
      .get('/knowledge', { params: { courseId: id } })
      .then((r) => {
        setKpRows(
          (r.data.knowledgePoints || []).map((k: any) => ({
            kpId: k.id,
            name: k.name,
            chapterId: k.chapter_id,
            chapterTitle: k.chapter_title || '',
            available: k.questionCount || 0,
            counts: {},
            difficulty: '' as KpExamRow['difficulty'],
          })),
        )
      })
      .catch(() => setKpRows([]))
      .finally(() => setKpLoading(false))
  }

  /** 重命名已有试卷 */
  const renamePaper = async () => {
    const name = renameName.trim()
    if (!renameId) return
    if (!name) return message.warning(t('请输入试卷名称'))
    try {
      await api.patch(`/exam/${renameId}`, { name })
      message.success(t('已重命名'))
      setRenameOpen(false)
      const r = await api.get('/exam')
      setPapers(r.data.papers)
      if (current?.paper?.id === renameId) {
        setCurrent({ ...current, paper: { ...current.paper, name } })
      }
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('重命名失败'))
    }
  }

  const updateRow = (key: number, patch: Partial<ExamPlanRow>) =>
    setPlan((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  const runGenerate = async () => {
    if (!courseId) return message.warning(t('请选择课程'))
    const valid = plan.filter((r) => r.count > 0)
    if (!valid.length) return message.warning(t('请至少配置一种题型的数量'))
    setLoading(true)
    try {
      const { data } = await api.post('/exam/generate', {
        courseId,
        chapterIds,
        ratio: { easy, medium, hard },
        plan: valid.map((r) => ({ type: r.type, count: r.count, score: r.score })),
        name: paperName.trim() || undefined,
        copies,
        maxOverlap: 0.2,
      })
      // 多份生成结果：展示最高重复率
      if (data.papers?.length) {
        setLastBatch({ papers: data.papers, max: data.overlap?.max ?? 0, limit: data.overlap?.limit ?? 0.2 })
      }
      message.success(
        copies > 1
          ? `${t('已生成')} ${data.papers.length} ${t('份试卷')}`
          : `${t('已生成试卷（')}${data.count} ${t('题')} / ${data.totalScore} ${t('分')}）`,
      )
      if (data.warnings?.length) {
        Modal.warning({
          title: t('部分题型题量不足'),
          content: (
            <div>
              {(data.warnings as string[]).map((w, i) => (
                <div key={i} style={{ marginTop: 4 }}>· {w}</div>
              ))}
            </div>
          ),
          width: 480,
        })
      }
      viewPaper(data.paperId)
      api.get('/exam').then((r) => setPapers(r.data.papers))
    } catch (e: any) {
      message.error(e.response?.data?.detail || e.response?.data?.error || t('生成失败'))
    } finally {
      setLoading(false)
    }
  }

  const generate = () => {
    if (isFull) return runGenerate()
    Modal.confirm({
      title: t('满分不是 100 分'),
      icon: null,
      content: t('当前配额满分为 {n} 分，与 100 分相差 {d} 分。确定仍要生成吗？', {
        n: totalScore,
        d: Math.abs(EXAM_FULL_SCORE - totalScore),
      }),
      okText: t('仍然生成'),
      cancelText: t('取消'),
      onOk: runGenerate,
    })
  }

  // ===== 按知识点组卷（矩阵）=====
  const updateKp = (kpId: number, patch: Partial<KpExamRow>) =>
    setKpRows((list) => list.map((r) => (r.kpId === kpId ? { ...r, ...patch } : r)))

  const kpRowTotal = (r: KpExamRow) => kpCols.reduce((s, c) => s + (r.counts[c.type] || 0), 0)
  const kpTotalCount = useMemo(
    () => kpRows.reduce((s, r) => s + kpCols.reduce((x, c) => x + (r.counts[c.type] || 0), 0), 0),
    [kpRows, kpCols],
  )
  const kpTotalScore = useMemo(
    () => kpRows.reduce((s, r) => s + kpCols.reduce((x, c) => x + (r.counts[c.type] || 0) * c.score, 0), 0),
    [kpRows, kpCols],
  )
  const kpColTotal = (type: QuestionType) => kpRows.reduce((s, r) => s + (r.counts[type] || 0), 0)
  const kpIsFull = kpTotalScore === EXAM_FULL_SCORE

  /** 有知识点的章节（切换器只列出这些章） */
  const kpChapters = useMemo(() => {
    const ids = Array.from(new Set(kpRows.map((r) => r.chapterId)))
    return ids
      .map((id) => ({ id, title: kpRows.find((r) => r.chapterId === id)?.chapterTitle || `第 ${id} 章` }))
      .sort((a, b) => chapters.findIndex((c) => c.id === a.id) - chapters.findIndex((c) => c.id === b.id))
  }, [kpRows, chapters])

  /** 当前章节的知识点行（一次只显示一章，避免长表格） */
  const kpRowsOfChapter = useMemo(
    () => (kpChapterId == null ? kpRows : kpRows.filter((r) => r.chapterId === kpChapterId)),
    [kpRows, kpChapterId],
  )
  /** 本章已设置的题量与分值 */
  const kpChapterCount = kpRowsOfChapter.reduce((s, r) => s + kpRowTotal(r), 0)
  const kpChapterScore = kpRowsOfChapter.reduce(
    (s, r) => s + kpCols.reduce((x, c) => x + (r.counts[c.type] || 0) * c.score, 0),
    0,
  )
  /** 切换到上 / 下一章 */
  const kpSwitchChapter = (delta: number) => {
    if (!kpChapters.length) return
    const i = kpChapters.findIndex((c) => c.id === kpChapterId)
    const next = kpChapters[(i + delta + kpChapters.length) % kpChapters.length]
    setKpChapterId(next.id)
  }
  /** 清空本章已填数量 */
  const kpClearChapter = () =>
    setKpRows((l) => l.map((r) => (r.chapterId === kpChapterId ? { ...r, counts: {} } : r)))

  const addKpCol = () => {
    if (kpCols.some((c) => c.type === newKpCol)) return message.warning(t('该题型已在列'))
    setKpCols((l) => [...l, { type: newKpCol, score: 2 }])
  }
  const removeKpCol = (type: QuestionType) => {
    if (kpCols.length <= 1) return message.warning(t('至少保留一种题型'))
    setKpCols((l) => l.filter((c) => c.type !== type))
  }

  // ===== 按章节设置题量 =====
  /** 某章某题型的题库可用量（指定了难度时只算该难度） */
  const chAvail = (chapterId: number, type: QuestionType, difficulty?: string) => {
    const cell = chStats.matrix?.[String(chapterId)]?.[type]
    if (!cell) return 0
    return difficulty && difficulty in cell ? cell[difficulty] : cell.total ?? 0
  }

  const chRowCount = (r: ChPlanRow) =>
    Object.values(r.chapters).reduce((s: number, n: any) => s + (Number(n) || 0), 0)
  const chTotalCount = useMemo(() => chPlan.reduce((s, r) => s + chRowCount(r), 0), [chPlan])
  const chTotalScore = useMemo(
    () => chPlan.reduce((s, r) => s + chRowCount(r) * (r.score || 0), 0),
    [chPlan],
  )
  const chIsFull = chTotalScore === EXAM_FULL_SCORE
  /** 当前模式下的满分与「是否 100 分」 */
  const activeScore = mode === 'kp' ? kpTotalScore : mode === 'chapter' ? chTotalScore : totalScore
  const activeIsFull = activeScore === EXAM_FULL_SCORE

  const updateCh = (key: number, patch: Partial<ChPlanRow>) =>
    setChPlan((l) => l.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  const chEditRow = chPlan.find((r) => r.key === chEditKey) || null
  const chEditCount = chEditRow ? chRowCount(chEditRow) : 0

  /** 一键均分：把计划题量平均分到所有章节，余数给前几章 */
  const chEvenSplit = () => {
    if (!chEditRow) return
    const list = chStats.chapters || chapters
    if (!list.length) return message.warning(t('该课程还没有章节'))
    const total = chEditRow.count || 0
    const n = list.length
    const base = Math.floor(total / n)
    const rest = total % n
    const next: Record<number, number> = {}
    list.forEach((c: any, i: number) => {
      next[c.id] = base + (i < rest ? 1 : 0)
    })
    updateCh(chEditRow.key, { chapters: next })
  }

  /** 按题库比例分配：按各章该题型的可用量加权分摊 */
  const chSplitByPool = () => {
    if (!chEditRow) return
    const list = chStats.chapters || chapters
    const weights = list.map((c: any) => chAvail(c.id, chEditRow.type, chEditRow.difficulty || undefined))
    const sum = weights.reduce((s: number, w: number) => s + w, 0)
    if (!sum) return message.warning(t('该题型在这些章节下没有可用题目'))
    const total = chEditRow.count || 0
    const next: Record<number, number> = {}
    let assigned = 0
    list.forEach((c: any, i: number) => {
      const v = i === list.length - 1 ? total - assigned : Math.round((total * weights[i]) / sum)
      next[c.id] = Math.max(0, v)
      assigned += next[c.id]
    })
    updateCh(chEditRow.key, { chapters: next })
  }

  const chClear = () => chEditRow && updateCh(chEditRow.key, { chapters: {} })

  const runGenerateChapter = async () => {
    if (!courseId) return message.warning(t('请选择课程'))
    const plan = chPlan
      .filter((r) => chRowCount(r) > 0)
      .map((r) => ({
        type: r.type,
        score: r.score,
        difficulty: r.difficulty || null,
        chapters: Object.entries(r.chapters)
          .filter(([, n]) => (Number(n) || 0) > 0)
          .map(([chapterId, n]) => ({ chapterId: Number(chapterId), count: Number(n) || 0 })),
      }))
    if (!plan.length) return message.warning(t('请先给题型分配章节题量'))
    setLoading(true)
    try {
      const { data } = await api.post('/exam/generate-by-chapter', {
        courseId,
        plan,
        name: paperName.trim() || undefined,
        copies,
        maxOverlap: 0.2,
      })
      setLastSummary(data.summary || null)
      afterGenerate(data)
    } catch (e: any) {
      message.error(e.response?.data?.detail || e.response?.data?.error || t('生成失败'))
    } finally {
      setLoading(false)
    }
  }

  const generateChapter = () => {
    if (chIsFull) return runGenerateChapter()
    Modal.confirm({
      title: t('满分不是 100 分'),
      icon: null,
      content: t('当前配额满分为 {n} 分，与 100 分相差 {d} 分。确定仍要生成吗？', {
        n: chTotalScore,
        d: Math.abs(EXAM_FULL_SCORE - chTotalScore),
      }),
      okText: t('仍然生成'),
      cancelText: t('取消'),
      onOk: runGenerateChapter,
    })
  }

  /** 矩阵数据源：只在当前章节下显示知识点（章节用上方的切换器选择） */
  const kpTableRows = useMemo(
    () => kpRowsOfChapter.map((k) => ({ key: `kp-${k.kpId}`, kind: 'kp', ...k })),
    [kpRowsOfChapter],
  )

  /** 矩阵表头：题型列带分值与删除；章节行合并前几列只显示章名 + 合计 */
  const kpColumns = useMemo(() => {
    const cols: any[] = [
      {
        title: t('知识点内容'),
        dataIndex: 'name',
        width: isMobile ? 170 : 230,
        onCell: (r: any) => (r.kind === 'chapter' ? { colSpan: kpCols.length + 2 } : {}),
        render: (_: any, r: any) =>
          r.kind === 'chapter' ? (
            <b>{r.name}</b>
          ) : (
            <div style={{ paddingLeft: 8, lineHeight: 1.3 }}>
              <div>{r.name}</div>
              <div style={{ fontSize: 11, color: '#999' }}>
                {t('题库')} {r.available}
              </div>
            </div>
          ),
      },
      ...kpCols.map((c) => ({
        title: (
          <Space size={2}>
            <span>{QUESTION_TYPE_LABEL[c.type]}</span>
            <InputNumber
              size="small"
              min={0}
              max={100}
              value={c.score}
              style={{ width: 58 }}
              onChange={(v) =>
                setKpCols((l) => l.map((x) => (x.type === c.type ? { ...x, score: v || 0 } : x)))
              }
              addonAfter={t('分')}
            />
            <Button
              size="small"
              type="text"
              danger
              icon={<DeleteOutlined />}
              onClick={() => removeKpCol(c.type)}
            />
          </Space>
        ),
        dataIndex: c.type,
        width: 150,
        onCell: (r: any) => (r.kind === 'chapter' ? { colSpan: 0 } : {}),
        render: (_: any, r: any) =>
          r.kind === 'chapter' ? null : (
            <InputNumber
              size="small"
              min={0}
              max={99}
              value={r.counts[c.type] || 0}
              onChange={(v) => updateKp(r.kpId, { counts: { ...r.counts, [c.type]: v || 0 } })}
            />
          ),
      })),
      {
        title: t('难度分布'),
        dataIndex: 'difficulty',
        width: 110,
        onCell: (r: any) => (r.kind === 'chapter' ? { colSpan: 0 } : {}),
        render: (_: any, r: any) =>
          r.kind === 'chapter' ? null : (
            <Select
              size="small"
              style={{ width: 92 }}
              value={r.difficulty || ''}
              onChange={(v) => updateKp(r.kpId, { difficulty: v })}
              options={[
                { value: '', label: t('不限') },
                { value: 'easy', label: t('容易') },
                { value: 'medium', label: t('中等') },
                { value: 'hard', label: t('困难') },
              ]}
            />
          ),
      },
      {
        title: t('合计'),
        key: 'total',
        width: 70,
        align: 'center' as const,
        render: (_: any, r: any) => <b>{r.kind === 'chapter' ? r.total : kpRowTotal(r)}</b>,
      },
    ]
    return cols
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kpCols, kpRows, chapters, isMobile, t])

  const afterGenerate = (data: any) => {
    if (data.papers?.length) {
      setLastBatch({ papers: data.papers, max: data.overlap?.max ?? 0, limit: data.overlap?.limit ?? 0.2 })
    }
    message.success(
      copies > 1
        ? `${t('已生成')} ${data.papers.length} ${t('份试卷')}`
        : `${t('已生成试卷（')}${data.count} ${t('题')} / ${data.totalScore} ${t('分')}）`,
    )
    if (data.warnings?.length) {
      Modal.warning({
        title: t('部分题型题量不足'),
        content: (
          <div>
            {(data.warnings as string[]).map((w, i) => (
              <div key={i} style={{ marginTop: 4 }}>· {w}</div>
            ))}
          </div>
        ),
        width: 520,
      })
    }
    viewPaper(data.paperId)
    api.get('/exam').then((r) => setPapers(r.data.papers))
  }

  const runGenerateKp = async () => {
    if (!courseId) return message.warning(t('请选择课程'))
    const plan = kpRows.flatMap((r) =>
      kpCols
        .filter((c) => (r.counts[c.type] || 0) > 0)
        .map((c) => ({
          kpId: r.kpId,
          type: c.type,
          count: r.counts[c.type] || 0,
          score: c.score,
          difficulty: r.difficulty || null,
        })),
    )
    if (!plan.length) return message.warning(t('请先在矩阵中给知识点设置题量'))
    setLoading(true)
    try {
      const { data } = await api.post('/exam/generate-by-kp', {
        courseId,
        plan,
        name: paperName.trim() || undefined,
        copies,
        maxOverlap: 0.2,
      })
      afterGenerate(data)
    } catch (e: any) {
      message.error(e.response?.data?.detail || e.response?.data?.error || t('生成失败'))
    } finally {
      setLoading(false)
    }
  }

  const generateKp = () => {
    if (kpIsFull) return runGenerateKp()
    Modal.confirm({
      title: t('满分不是 100 分'),
      icon: null,
      content: t('当前配额满分为 {n} 分，与 100 分相差 {d} 分。确定仍要生成吗？', {
        n: kpTotalScore,
        d: Math.abs(EXAM_FULL_SCORE - kpTotalScore),
      }),
      okText: t('仍然生成'),
      cancelText: t('取消'),
      onOk: runGenerateKp,
    })
  }

  const viewPaper = async (id: number) => {
    const { data } = await api.get(`/exam/${id}`)
    setCurrent({ paper: data.paper, questions: data.questions, totalScore: data.totalScore })
    // 进入编辑态：副本可增删改，点「保存修改」才写库
    setEditItems((data.questions as Question[]).map((q) => ({ ...q })))
    setDirty(false)
    setQKeyword('')
    setQType('')
    setQDiff('')
  }

  /** 试卷内题目：按关键词 / 题型 / 难度查询 */
  const filteredItems = useMemo(() => {
    const kw = qKeyword.trim().toLowerCase()
    return editItems.filter((q) => {
      if (kw) {
        const hay = `${q.question} ${q.answer || ''} ${(q.options || []).join(' ')}`.toLowerCase()
        if (!hay.includes(kw)) return false
      }
      if (qType && q.type !== qType) return false
      if (qDiff && q.difficulty !== qDiff) return false
      return true
    })
  }, [editItems, qKeyword, qType, qDiff])
  // 试卷内题目列表的分页：筛选/删除后条数变少时页码自动收敛
  const itemsPaged = usePaged(filteredItems.length, 10)

  const editTotal = useMemo(() => editItems.reduce((s, q) => s + (q.score || 0), 0), [editItems])

  const patchItem = (id: number, patch: Partial<Question>) => {
    setEditItems((list) => list.map((q) => (q.id === id ? { ...q, ...patch } : q)))
    setDirty(true)
  }
  const removeItem = (id: number) => {
    if (editItems.length <= 1) return message.warning(t('试卷至少保留一道题'))
    setEditItems((list) => list.filter((q) => q.id !== id))
    setDirty(true)
  }
  const moveItem = (idx: number, delta: number) => {
    const from = editItems.findIndex((q) => q.id === filteredItems[idx]?.id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= editItems.length) return
    const next = [...editItems]
    ;[next[from], next[to]] = [next[to], next[from]]
    setEditItems(next)
    setDirty(true)
  }

  /** 保存试卷内容（整体提交） */
  const saveItems = async () => {
    if (!current) return
    if (!editItems.length) return message.warning(t('试卷至少保留一道题'))
    setSavingItems(true)
    try {
      const { data } = await api.put(`/exam/${current.paper.id}/questions`, {
        items: editItems.map((q) => ({ questionId: q.id, score: q.score || 0 })),
      })
      setDirty(false)
      setCurrent({ paper: { ...current.paper, total_score: data.totalScore }, questions: editItems, totalScore: data.totalScore })
      message.success(`${t('已保存')}：${data.count} ${t('题')} / ${data.totalScore} ${t('分')}`)
      const r = await api.get('/exam')
      setPapers(r.data.papers)
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('保存失败'))
    } finally {
      setSavingItems(false)
    }
  }

  /** 打开「修改题目内容」弹窗 */
  const openEditItem = (q: Question) => {
    setQe(q)
    setQeType(q.type)
    setQeOpts(q.options && q.options.length ? [...q.options] : ['', '', '', ''])
    qeForm.setFieldsValue({
      type: q.type,
      difficulty: q.difficulty,
      score: q.score,
      question: q.question,
      answer: q.answer,
      analysis: q.analysis,
    })
    setQeOpen(true)
  }

  /** 保存题目内容：同步更新题库记录 + 本卷显示 */
  const saveEditItem = async () => {
    if (!qe) return
    const v = await qeForm.validateFields()
    const type = v.type as QuestionType
    const options = OBJECTIVE.includes(type) ? qeOpts.map((s) => s.trim()).filter(Boolean) : null
    if (OBJECTIVE.includes(type) && !options?.length) {
      return message.warning(t('请填写选项'))
    }
    const patch: Partial<Question> = {
      type,
      difficulty: v.difficulty as Difficulty,
      question: (v.question || '').trim(),
      answer: v.answer ?? '',
      analysis: v.analysis ?? '',
      options,
      score: v.score ?? qe.score,
    }
    if (!(patch.question || '').trim()) return message.warning(t('请填写题干'))
    setQeSaving(true)
    try {
      await api.put(`/questions/${qe.id}`, {
        ...patch,
        courseId: qe.course_id,
        chapterId: qe.chapter_id,
        knowledgePointId: qe.knowledge_point_id,
        difficulty_coef: qe.difficulty_coef,
        ability: qe.ability,
      })
      setEditItems((list) => list.map((x) => (x.id === qe.id ? { ...x, ...patch } : x)))
      if (patch.score !== qe.score) setDirty(true)
      message.success(t('题目内容已更新（题库同步）'))
      setQeOpen(false)
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('保存失败'))
    } finally {
      setQeSaving(false)
    }
  }

  /** 加载可加入本题库的题目 */
  const loadCands = async (page = 1) => {
    if (!current) return
    setCandLoading(true)
    try {
      const qs = new URLSearchParams()
      if (candKw.trim()) qs.set('keyword', candKw.trim())
      if (candType) qs.set('type', candType)
      if (candDiff) qs.set('difficulty', candDiff)
      qs.set('page', String(page))
      qs.set('pageSize', '10')
      const { data } = await api.get(`/exam/${current.paper.id}/candidates?${qs}`)
      setCands(data.questions)
      setCandTotal(data.total)
      setCandPage(page)
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('加载失败'))
    } finally {
      setCandLoading(false)
    }
  }

  /** 候选题表固定每页 10 条；筛选后条数变少时把页码拉回最后一页，避免停在空白页 */
  const candTotalPages = Math.max(1, Math.ceil(candTotal / 10))
  const safeCandPage = Math.min(Math.max(1, candPage), candTotalPages)
  useEffect(() => {
    if (candTotal > 0 && candPage > candTotalPages) loadCands(candTotalPages)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candTotal, candPage, candTotalPages])

  const openAdd = () => {
    if (!current) return message.warning(t('请先生成或选择一个试卷'))
    setCandSel([])
    setCandKw('')
    setCandType('')
    setCandDiff('')
    setAddOpen(true)
    loadCands(1)
  }

  /** 本卷各题型正在使用的分值：新加入的题目沿用该分值，而不是题库自带分值 */
  const scoreByType = useMemo(() => {
    const m = new Map<QuestionType, number>()
    editItems.forEach((q) => {
      if (!m.has(q.type)) m.set(q.type, q.score || DEFAULT_SCORE[q.type] || 2)
    })
    return m
  }, [editItems])

  /** 把勾选的题目加入试卷（分值沿用本卷该题型的分值） */
  const doAdd = () => {
    if (!candSel.length) return message.warning(t('请先选择题库中的题目'))
    const picked = cands.filter((q) => candSel.includes(q.id))
    const exist = new Set(editItems.map((q) => q.id))
    const add = picked
      .filter((q) => !exist.has(q.id))
      .map((q) => ({
        ...q,
        score: scoreByType.get(q.type) ?? q.score ?? DEFAULT_SCORE[q.type] ?? 2,
      }))
    if (!add.length) return message.warning(t('所选题目已在试卷中'))
    setEditItems((list) => [...list, ...add])
    setDirty(true)
    setAddOpen(false)
    message.success(`${t('已加入')} ${add.length} ${t('题')}（${t('记得保存修改')}）`)
  }
  const delPaper = async (id: number) => {
    await api.delete(`/exam/${id}`)
    message.success(t('已删除'))
    setPapers((p) => p.filter((x) => x.id !== id))
    if (current?.paper.id === id) setCurrent(null)
  }
  const exp = (fn: (q: Question[], tt: string) => void) => {
    if (!current) return message.warning(t('请先生成或选择一个试卷'))
    fn(editItems.length ? editItems : current.questions, current.paper.name)
  }

  const planColumns = [
    {
      title: t('题型'),
      dataIndex: 'type',
      width: 150,
      render: (v: QuestionType, r: ExamPlanRow) => (
        <Select
          size="small"
          style={{ width: 130 }}
          value={v}
          onChange={(val) => updateRow(r.key, { type: val })}
          options={(Object.keys(QUESTION_TYPE_LABEL) as QuestionType[]).map((k) => ({
            value: k,
            label: t(QUESTION_TYPE_LABEL[k]),
          }))}
        />
      ),
    },
    {
      title: t('题库可用'),
      dataIndex: 'type',
      key: 'avail',
      width: 90,
      render: (_: any, r: ExamPlanRow) => {
        const n = poolStats[r.type] ?? 0
        const lack = r.count > n
        return (
          <Tag color={lack ? 'red' : n === 0 ? 'default' : 'blue'}>
            {n}
            {lack ? ` / ${t('不足')}` : ''}
          </Tag>
        )
      },
    },
    {
      title: t('题量'),
      dataIndex: 'count',
      width: 110,
      render: (v: number, r: ExamPlanRow) => (
        <InputNumber
          size="small"
          min={0}
          max={200}
          value={v}
          onChange={(val) => updateRow(r.key, { count: val || 0 })}
        />
      ),
    },
    {
      title: t('每题分值'),
      dataIndex: 'score',
      width: 110,
      render: (v: number, r: ExamPlanRow) => (
        <InputNumber
          size="small"
          min={0}
          max={100}
          value={v}
          onChange={(val) => updateRow(r.key, { score: val || 0 })}
        />
      ),
    },
    {
      title: t('小计'),
      key: 'sub',
      width: 90,
      render: (_: any, r: ExamPlanRow) => `${(r.count || 0) * (r.score || 0)} ${t('分')}`,
    },
    {
      title: t('操作'),
      key: 'op',
      width: 70,
      fixed: 'right' as const,
      render: (_: any, r: ExamPlanRow) => (
        <Popconfirm title={t('确认删除？')} onConfirm={() => setPlan((l) => l.filter((x) => x.key !== r.key))}>
          <Button size="small" danger>
            {t('删')}
          </Button>
        </Popconfirm>
      ),
    },
  ]

  return (
    <div>
      <Card className="stat-card" title={t('智能组卷')}>
        <Space wrap size="middle">
          <Select
            style={{ width: 200 }}
            placeholder={t('选择课程')}
            value={courseId || undefined}
            onChange={onCourse}
            options={courses.map((c) => ({ value: c.id, label: c.name }))}
          />
          <Select
            style={{ width: 260 }}
            mode="multiple"
            placeholder={t('限定章节（可空，默认全部）')}
            value={chapterIds}
            onChange={setChapterIds}
            options={chapters.map((c) => ({ value: c.id, label: c.title }))}
          />
        </Space>

        <div style={{ marginTop: 16 }}>
          <Segmented
            value={mode}
            onChange={(v) => setMode(v as 'type' | 'kp' | 'chapter')}
            options={[
              { label: t('按题型配额'), value: 'type' },
              { label: t('按知识点设置题量'), value: 'kp' },
              { label: t('按章节设置题量'), value: 'chapter' },
            ]}
            style={{ marginBottom: 12 }}
          />
        </div>

        {mode === 'type' && (
        <div style={{ marginTop: 16 }}>
          <Space wrap style={{ marginBottom: 8 }}>
            <Typography.Text strong>{t('题型配额')}</Typography.Text>
            <Button size="small" icon={<PlusOutlined />} onClick={() => setPlan((l) => [...l, { key: ++seq, type: 'judge', count: 5, score: 1 }])}>
              {t('添加题型')}
            </Button>
            <Button size="small" icon={<RedoOutlined />} onClick={() => setPlan(makePlan())}>
              {t('恢复默认')}
            </Button>
            <Typography.Text type="secondary">
              {t('默认：单选 30×1、多选 10×2、简答 6×5、案例分析 2×10')}
            </Typography.Text>
          </Space>
          <Table
            rowKey="key"
            size="small"
            dataSource={plan}
            columns={planColumns}
            pagination={false}
            scroll={{ x: isMobile ? 800 : undefined }}
            locale={{ emptyText: <Empty description={t('暂无题型配额')} /> }}
            summary={() => (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0}>{t('合计')}</Table.Summary.Cell>
                <Table.Summary.Cell index={1}>—</Table.Summary.Cell>
                <Table.Summary.Cell index={2}>
                  <b>{totalCount}</b> {t('题')}
                </Table.Summary.Cell>
                <Table.Summary.Cell index={3}>—</Table.Summary.Cell>
                <Table.Summary.Cell index={4}>
                  <b style={{ color: isFull ? '#16a34a' : '#d46b08' }}>{totalScore}</b> {t('分')}
                </Table.Summary.Cell>
                <Table.Summary.Cell index={5} />
              </Table.Summary.Row>
            )}
          />
        </div>
        )}

        <div style={{ marginTop: 12 }}>
          {activeIsFull ? (
            <Alert type="success" showIcon message={t('满分校验通过：本卷满分 100 分')} />
          ) : (
            <Alert
              type="warning"
              showIcon
              message={t('满分校验：当前满分 {n} 分，与 100 分相差 {d} 分', {
                n: activeScore,
                d: Math.abs(EXAM_FULL_SCORE - activeScore),
              })}
            />
          )}
        </div>

        <div style={{ marginTop: 12, display: mode === 'type' ? 'block' : 'none' }}>
          <Typography.Text>
            {t('难度比例（简单 : 中等 : 困难）')}　{easy}% / {medium}% / {hard}%
          </Typography.Text>
          <Space size="large" style={{ marginLeft: 12 }} wrap>
            <InputNumber min={0} max={100} value={easy} onChange={(v) => setEasy(v ?? 0)} />
            <InputNumber min={0} max={100} value={medium} onChange={(v) => setMedium(v ?? 0)} />
            <InputNumber min={0} max={100} value={hard} onChange={(v) => setHard(v ?? 0)} />
          </Space>
        </div>
        {mode === 'kp' && (
          <div style={{ marginTop: 16 }}>
            <Space wrap style={{ marginBottom: 8 }} align="center">
              <Typography.Text strong>{t('知识点 × 题型矩阵')}</Typography.Text>
              <Select
                style={{ width: 220 }}
                value={kpChapterId ?? undefined}
                onChange={setKpChapterId}
                size="small"
                placeholder={t('选择章节')}
                options={kpChapters.map((c) => ({ value: c.id, label: c.title }))}
              />
              <Button size="small" onClick={() => kpSwitchChapter(-1)} disabled={kpChapters.length < 2}>
                {t('上一章')}
              </Button>
              <Button size="small" onClick={() => kpSwitchChapter(1)} disabled={kpChapters.length < 2}>
                {t('下一章')}
              </Button>
              <Button size="small" onClick={kpClearChapter}>
                {t('清空本章')}
              </Button>
              <Tag>
                {t('本章')} <b>{kpChapterCount}</b> {t('题')} / <b>{kpChapterScore}</b> {t('分')}
              </Tag>
              <Tag color="blue">
                {t('全部合计')} <b>{kpTotalCount}</b> {t('题')} / <b>{kpTotalScore}</b> {t('分')}
              </Tag>
            </Space>
            <Space wrap style={{ marginBottom: 8 }} align="center">
              <Select
                style={{ width: 150 }}
                value={newKpCol}
                onChange={setNewKpCol}
                size="small"
                placeholder={t('选择题型')}
                options={(['single', 'multiple', 'judge', 'fill', 'short', 'case'] as QuestionType[])
                  .filter((ty) => !kpCols.some((c) => c.type === ty))
                  .map((ty) => ({ value: ty, label: QUESTION_TYPE_LABEL[ty] }))}
              />
              <Button size="small" icon={<PlusOutlined />} onClick={addKpCol}>
                {t('添加题型列')}
              </Button>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('一次显示一个章节的知识点，切换章节继续设置，各章题量会累计到全卷')}
              </Typography.Text>
            </Space>
            <Table
              rowKey="key"
              size="small"
              loading={kpLoading}
              dataSource={kpTableRows}
              pagination={false}
              scroll={{ x: isMobile ? 900 : undefined }}
              locale={{ emptyText: <Empty description={t('该课程还没有知识点，请先在题库中维护')} /> }}
              columns={kpColumns}
              summary={() => (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0}>{t('合计')}</Table.Summary.Cell>
                  {kpCols.map((c, ci) => (
                    <Table.Summary.Cell key={c.type} index={ci + 1}>
                      <b>{kpColTotal(c.type)}</b> {t('题')}
                    </Table.Summary.Cell>
                  ))}
                  <Table.Summary.Cell index={kpCols.length + 1}>—</Table.Summary.Cell>
                  <Table.Summary.Cell index={kpCols.length + 2}>
                    <b style={{ color: kpIsFull ? '#16a34a' : '#d46b08' }}>{kpTotalScore}</b> {t('分')}
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              )}
            />
          </div>
        )}

        {mode === 'chapter' && (
          <div style={{ marginTop: 16 }}>
            <Space wrap style={{ marginBottom: 8 }} align="center">
              <Typography.Text strong>{t('题型 × 章节分配')}</Typography.Text>
              <Tag color="blue">
                {t('共')} <b>{chTotalCount}</b> {t('题')} / <b>{chTotalScore}</b> {t('分')}
              </Tag>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('点「设置章节」给每种题型分配各章题量，可用「一键均分」按章平均分配')}
              </Typography.Text>
            </Space>
            <Table
              rowKey="key"
              size="small"
              dataSource={chPlan}
              pagination={false}
              scroll={{ x: isMobile ? 820 : undefined }}
              columns={[
                {
                  title: t('题型'),
                  dataIndex: 'type',
                  width: 140,
                  render: (v: QuestionType, r: ChPlanRow) => (
                    <Select
                      size="small"
                      style={{ width: 120 }}
                      value={v}
                      onChange={(val) => updateCh(r.key, { type: val })}
                      options={(Object.keys(QUESTION_TYPE_LABEL) as QuestionType[]).map((k) => ({
                        value: k,
                        label: t(QUESTION_TYPE_LABEL[k]),
                      }))}
                    />
                  ),
                },
                {
                  title: t('每题分值'),
                  dataIndex: 'score',
                  width: 100,
                  render: (v: number, r: ChPlanRow) => (
                    <InputNumber size="small" min={0} max={100} value={v} onChange={(val) => updateCh(r.key, { score: val || 0 })} />
                  ),
                },
                {
                  title: t('计划题量'),
                  dataIndex: 'count',
                  width: 100,
                  render: (v: number, r: ChPlanRow) => (
                    <InputNumber size="small" min={0} max={200} value={v} onChange={(val) => updateCh(r.key, { count: val || 0 })} />
                  ),
                },
                {
                  title: t('难度分布'),
                  dataIndex: 'difficulty',
                  width: 110,
                  render: (_: any, r: ChPlanRow) => (
                    <Select
                      size="small"
                      style={{ width: 92 }}
                      value={r.difficulty || ''}
                      onChange={(val) => updateCh(r.key, { difficulty: (val || '') as ChPlanRow['difficulty'] })}
                      options={[
                        { value: '', label: t('不限') },
                        { value: 'easy', label: t('容易') },
                        { value: 'medium', label: t('中等') },
                        { value: 'hard', label: t('困难') },
                      ]}
                    />
                  ),
                },
                {
                  title: t('章节分配'),
                  key: 'chapters',
                  render: (_: any, r: ChPlanRow) => {
                    const picked = Object.entries(r.chapters).filter(([, n]) => (Number(n) || 0) > 0)
                    const sum = chRowCount(r)
                    const over = sum > (r.count || 0)
                    return (
                      <Space size={6} wrap>
                        <Button size="small" icon={<EditOutlined />} onClick={() => { setChEditKey(r.key); setChModalOpen(true) }}>
                          {t('设置章节')}
                        </Button>
                        {picked.length ? (
                          <Tag color={over ? 'red' : 'blue'}>
                            {t('已分配')} {sum} / {r.count || 0} {t('题')}（{picked.length} {t('章')}）
                          </Tag>
                        ) : (
                          <Tag>{t('未分配')}</Tag>
                        )}
                      </Space>
                    )
                  },
                },
                {
                  title: t('小计'),
                  key: 'sub',
                  width: 80,
                  render: (_: any, r: ChPlanRow) => `${chRowCount(r) * (r.score || 0)} ${t('分')}`,
                },
                {
                  title: t('操作'),
                  key: 'op',
                  width: 70,
                  render: (_: any, r: ChPlanRow) => (
                    <Popconfirm title={t('确认删除？')} onConfirm={() => setChPlan((l) => l.filter((x) => x.key !== r.key))}>
                      <Button size="small" danger>{t('删')}</Button>
                    </Popconfirm>
                  ),
                },
              ]}
              summary={() => (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0}>{t('合计')}</Table.Summary.Cell>
                  <Table.Summary.Cell index={1}>—</Table.Summary.Cell>
                  <Table.Summary.Cell index={2}>
                    <b>{chPlan.reduce((s, r) => s + (r.count || 0), 0)}</b> {t('题')}
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={3}>—</Table.Summary.Cell>
                  <Table.Summary.Cell index={4}>
                    <b>{chTotalCount}</b> {t('题已分配')}
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={5}>
                    <b style={{ color: chIsFull ? '#16a34a' : '#d46b08' }}>{chTotalScore}</b> {t('分')}
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={6} />
                </Table.Summary.Row>
              )}
            />
            <Space style={{ marginTop: 8 }}>
              <Button
                size="small"
                icon={<PlusOutlined />}
                onClick={() => setChPlan((l) => [...l, { key: ++chSeq, type: 'judge', count: 5, score: 1, difficulty: '' as const, chapters: {} }])}
              >
                {t('添加题型')}
              </Button>
              <Button size="small" icon={<RedoOutlined />} onClick={() => setChPlan(makeChPlan())}>
                {t('恢复默认')}
              </Button>
            </Space>
          </div>
        )}

        <Space wrap style={{ marginTop: 16 }}>
          <Space direction="vertical" size={0}>
            <span style={{ fontSize: 12, color: '#999' }}>{t('试卷名称（可修改）')}</span>
            <Input
              style={{ width: 240 }}
              value={paperName}
              onChange={(e) => setPaperName(e.target.value)}
              placeholder={t('如：软件自动化测试-试题4')}
              allowClear
            />
          </Space>
          <Space direction="vertical" size={0}>
            <span style={{ fontSize: 12, color: '#999' }}>{t('生成份数（份间重复率 ≤ 20%）')}</span>
            <InputNumber
              id="copiesInput"
              min={1}
              max={50}
              value={copies}
              onChange={(v) => setCopies(v || 1)}
              style={{ width: 90 }}
            />
          </Space>
          <Button
            type="primary"
            icon={<FileTextOutlined />}
            loading={loading}
            onClick={mode === 'chapter' ? generateChapter : mode === 'kp' ? generateKp : generate}
            style={{ marginTop: 18 }}
          >
            {t('生成试卷')}
          </Button>
        </Space>

        {lastBatch && lastBatch.papers.length > 1 && (
          <Alert
            style={{ marginTop: 12 }}
            type={lastBatch.max <= lastBatch.limit ? 'success' : 'warning'}
            showIcon
            message={
              lastBatch.max <= lastBatch.limit
                ? t('本次共生成 {n} 份试卷，两两最高重复率 {r}（上限 {l}）', {
                    n: lastBatch.papers.length,
                    r: `${Math.round(lastBatch.max * 100)}%`,
                    l: `${Math.round(lastBatch.limit * 100)}%`,
                  })
                : t('本次共生成 {n} 份试卷，两两最高重复率 {r}，已超过上限 {l}（题库同类题目不足）', {
                    n: lastBatch.papers.length,
                    r: `${Math.round(lastBatch.max * 100)}%`,
                    l: `${Math.round(lastBatch.limit * 100)}%`,
                  })
            }
            description={
              <div style={{ marginTop: 6 }}>
                {lastBatch.papers.map((p: any) => (
                  <Tag key={p.id} style={{ marginBottom: 4 }}>
                    {p.name}：{p.count} {t('题')} / {p.totalScore} {t('分')}
                  </Tag>
                ))}
              </div>
            }
          />
        )}
        {mode === 'chapter' && lastSummary && (
          <Card size="small" style={{ marginTop: 12 }} title={t('组卷统计')}>
            <Space wrap size="large">
              <span>
                {t('总题量')}：<b>{lastSummary.count}</b> {t('题')}　{t('满分')}：<b>{lastSummary.totalScore}</b> {t('分')}
              </span>
              <span>
                {t('难度分布')}：
                {(['easy', 'medium', 'hard'] as Difficulty[]).map((d) => (
                  <Tag key={d} color={d === 'easy' ? 'green' : d === 'medium' ? 'blue' : 'red'} style={{ marginLeft: 4 }}>
                    {DIFFICULTY_LABEL[d]} {lastSummary.difficulty?.[d] || 0}
                  </Tag>
                ))}
              </span>
              <span>
                {t('掌握程度')}：
                {ABILITY_ORDER.map((a) => (
                  <Tag key={a} color="purple" style={{ marginLeft: 4 }}>
                    {t(ABILITY_LABEL[a])} {lastSummary.ability?.[a] || 0}
                  </Tag>
                ))}
              </span>
            </Space>
            <div style={{ marginTop: 8 }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('按章节')}：</Typography.Text>
              {(lastSummary.byChapter || []).map((c: any) => (
                <Tag key={c.chapterId} style={{ marginBottom: 4 }}>
                  {c.chapterTitle || `ID ${c.chapterId}`}：{c.count} {t('题')}
                </Tag>
              ))}
            </div>
            <div style={{ marginTop: 4 }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('按题型')}：</Typography.Text>
              {(lastSummary.byType || []).map((b: any) => (
                <Tag key={b.type} color="geekblue" style={{ marginBottom: 4 }}>
                  {b.typeLabel}：{b.count} {t('题')} / {b.subtotal} {t('分')}
                </Tag>
              ))}
            </div>
          </Card>
        )}
      </Card>

      <Card className="stat-card" style={{ marginTop: 16 }} title={t('我的试卷')}>
        <Table
          rowKey="id"
          dataSource={papers}
          pagination={{
            current: safePaperPage,
            pageSize: paperPageSize,
            total: papers.length,
            showSizeChanger: true,
            pageSizeOptions: [6, 10, 20, 50],
            showTotal: (total) =>
              `${t('共')} ${total} ${t('份试卷')}${total > 0 ? `，${t('第 {n} / {m} 页', { n: safePaperPage, m: paperTotalPages })}` : ''}`,
            size: isMobile ? 'small' : 'default',
            onChange: (p, s) => {
              if (s !== paperPageSize) {
                setPaperPageSize(s)
                setPaperPage(1)
              } else {
                setPaperPage(p)
              }
            },
          }}
          locale={{ emptyText: <Empty description={t('暂无试卷')} /> }}
          columns={[
            { title: t('试卷名称'), dataIndex: 'name' },
            { title: t('题量'), dataIndex: 'questionCount', width: 80 },
            {
              title: t('满分'),
              dataIndex: 'totalScore',
              width: 90,
              render: (v: number) => (
                <Tag color={v === EXAM_FULL_SCORE ? 'green' : 'orange'}>{v ?? 0} {t('分')}</Tag>
              ),
            },
            { title: t('创建时间'), dataIndex: 'created_at', width: 180 },
            {
              title: t('操作'),
              width: 250,
              render: (_: any, r: any) => (
                <Space>
                  <Button size="small" onClick={() => viewPaper(r.id)}>{t('查看')}</Button>
                  <Button
                    size="small"
                    onClick={() => {
                      setRenameId(r.id)
                      setRenameName(r.name || '')
                      setRenameOpen(true)
                    }}
                  >
                    {t('重命名')}
                  </Button>
                  <Popconfirm title={t('确认删除？')} onConfirm={() => delPaper(r.id)}>
                    <Button size="small" danger>{t('删除')}</Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      {current && (
        <Card
          className="stat-card"
          style={{ marginTop: 16 }}
          title={`${current.paper.name}（${editItems.length} ${t('题')} · ${t('满分')} ${editTotal} ${t('分')}）`}
          extra={
            <Space wrap>
              <Button size="small" onClick={() => setExpandAll((v) => !v)}>
                {expandAll ? t('全部隐藏') : t('全部展开')}
              </Button>
              <Button size="small" icon={<PlusOutlined />} onClick={openAdd}>{t('添加题目')}</Button>
              <Button size="small" type="primary" loading={savingItems} disabled={!dirty} onClick={saveItems}>{t('保存修改')}</Button>
              <Button size="small" disabled={!dirty} onClick={() => viewPaper(current.paper.id)}>{t('撤销')}</Button>
              <Button size="small" icon={<DownloadOutlined />} onClick={() => exp(exportExcel)}>Excel</Button>
              <Button size="small" icon={<DownloadOutlined />} onClick={() => exp((q, tt) => exportWord(q, tt))}>Word</Button>
              <Button size="small" icon={<DownloadOutlined />} onClick={() => exp((q, tt) => exportPdf(q, tt))}>PDF</Button>
            </Space>
          }
        >
          {dirty && (
            <Alert
              style={{ marginBottom: 12 }}
              type="info"
              showIcon
              message={t('有未保存的修改，点「保存修改」后写入试卷')}
            />
          )}
          {editTotal !== EXAM_FULL_SCORE && (
            <Alert
              style={{ marginBottom: 12 }}
              type="warning"
              showIcon
              message={t('本卷满分 {n} 分，不是 100 分', { n: editTotal })}
            />
          )}

          <Space wrap size="small" style={{ marginBottom: 12 }}>
            <Input
              id="paperSearchInput"
              allowClear
              style={{ width: byDevice(device, '100%', 204, 240) }}
              prefix={<SearchOutlined />}
              placeholder={t('搜索试卷内题目')}
              value={qKeyword}
              onChange={(e) => setQKeyword(e.target.value)}
            />
            <Select
              allowClear
              style={{ width: 140 }}
              placeholder={t('全部题型')}
              value={qType || undefined}
              onChange={(v) => setQType(v ?? '')}
              options={(Object.keys(QUESTION_TYPE_LABEL) as QuestionType[]).map((k) => ({
                value: k,
                label: t(QUESTION_TYPE_LABEL[k]),
              }))}
            />
            <Select
              allowClear
              style={{ width: 130 }}
              placeholder={t('全部难度')}
              value={qDiff || undefined}
              onChange={(v) => setQDiff(v ?? '')}
              options={(Object.keys(DIFFICULTY_LABEL) as Difficulty[]).map((d) => ({
                value: d,
                label: t(DIFFICULTY_LABEL[d]),
              }))}
            />
            <Typography.Text type="secondary">
              {t('共')} {editItems.length} {t('题')}
              {filteredItems.length !== editItems.length ? `（${t('筛出')} ${filteredItems.length}）` : ''}
            </Typography.Text>
          </Space>

          <List
            dataSource={filteredItems}
            pagination={
              filteredItems.length > 10
                ? { ...itemsPaged.pagination, size: 'small', showSizeChanger: false }
                : false
            }
            locale={{ emptyText: <Empty description={t('没有符合条件的题目')} /> }}
            renderItem={(q: Question) => {
              const no = editItems.findIndex((x) => x.id === q.id) + 1
              return (
                <List.Item
                  key={q.id}
                  actions={[
                    <Tooltip key="edit" title={t('修改题目内容')}>
                      <Button size="small" icon={<EditOutlined />} onClick={() => openEditItem(q)} />
                    </Tooltip>,
                    <Tooltip key="up" title={t('上移')}>
                      <Button
                        size="small"
                        icon={<ArrowUpOutlined />}
                        onClick={() => moveItem(filteredItems.indexOf(q), -1)}
                      />
                    </Tooltip>,
                    <Tooltip key="down" title={t('下移')}>
                      <Button
                        size="small"
                        icon={<ArrowDownOutlined />}
                        onClick={() => moveItem(filteredItems.indexOf(q), 1)}
                      />
                    </Tooltip>,
                    <Popconfirm
                      key="del"
                      title={t('确认从试卷中移除？')}
                      onConfirm={() => removeItem(q.id)}
                    >
                      <Button size="small" danger icon={<DeleteOutlined />} />
                    </Popconfirm>,
                  ]}
                >
                  <div style={{ width: '100%' }}>
                    <Space wrap size={6}>
                      <Tag color="blue">
                        {t('题号')} {no}
                      </Tag>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        ID {q.id}
                      </Typography.Text>
                      <Tag>{t(QUESTION_TYPE_LABEL[q.type])}</Tag>
                      <Tag color={q.difficulty === 'easy' ? 'green' : q.difficulty === 'medium' ? 'gold' : 'red'}>
                        {t(DIFFICULTY_LABEL[q.difficulty])}
                      </Tag>
                      <Space size={4}>
                        <span style={{ fontSize: 13 }}>{t('分值')}</span>
                        <InputNumber
                          size="small"
                          min={0}
                          max={100}
                          value={q.score}
                          onChange={(v) => patchItem(q.id, { score: v || 0 })}
                        />
                      </Space>
                    </Space>
                    <div style={{ marginTop: 6 }}>{q.question}</div>
                    {q.options && (
                      <ul style={{ margin: '4px 0' }}>
                        {q.options.map((o: string, idx: number) => (
                          <li key={idx}>{o}</li>
                        ))}
                      </ul>
                    )}
                    {expandAll && (
                      <>
                        <Typography.Paragraph style={{ marginBottom: 2, color: '#1d4ed8' }}>
                          {t('答案：')}
                          {q.answer}
                        </Typography.Paragraph>
                        <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                          {t('解析：')}
                          {q.analysis}
                        </Typography.Paragraph>
                      </>
                    )}
                  </div>
                </List.Item>
              )
            }}
          />
        </Card>
      )}

      <Modal
        title={t('修改题目内容')}
        open={qeOpen}
        onOk={saveEditItem}
        confirmLoading={qeSaving}
        onCancel={() => setQeOpen(false)}
        width={byDevice(device, '100%', 578, 680)}
        destroyOnClose
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          {t('修改后会同步更新题库中的这道题，其他引用该题的试卷也会变化')}
        </Typography.Paragraph>
        <Form form={qeForm} layout="vertical">
          <Space wrap>
            <Form.Item name="type" label={t('题型')} rules={[{ required: true }]} style={{ width: 160 }}>
              <Select
                onChange={(v) => {
                  setQeType(v)
                  if (v === 'judge' && !qeOpts.filter(Boolean).length) setQeOpts(['A. 正确', 'B. 错误'])
                }}
                options={(Object.keys(QUESTION_TYPE_LABEL) as QuestionType[]).map((k) => ({
                  value: k,
                  label: t(QUESTION_TYPE_LABEL[k]),
                }))}
              />
            </Form.Item>
            <Form.Item name="difficulty" label={t('难度')} rules={[{ required: true }]} style={{ width: 130 }}>
              <Select
                options={(Object.keys(DIFFICULTY_LABEL) as Difficulty[]).map((d) => ({
                  value: d,
                  label: t(DIFFICULTY_LABEL[d]),
                }))}
              />
            </Form.Item>
            <Form.Item name="score" label={t('分值')} rules={[{ required: true }]} style={{ width: 110 }}>
              <InputNumber min={0} max={100} />
            </Form.Item>
          </Space>
          <Form.Item name="question" label={t('题干')} rules={[{ required: true }]}>
            <Input.TextArea rows={3} />
          </Form.Item>
          {qe && OBJECTIVE.includes(qeType) && (
            <div style={{ marginBottom: 12 }}>
              <Typography.Text>{t('选项')}</Typography.Text>
              {qeOpts.map((opt, i) => (
                <Space key={i} style={{ display: 'flex', margin: '6px 0' }}>
                  <Input
                    style={{ width: isMobile ? 260 : 460 }}
                    placeholder={`${t('选项')} ${i + 1}`}
                    value={opt}
                    onChange={(e) => {
                      const next = [...qeOpts]
                      next[i] = e.target.value
                      setQeOpts(next)
                    }}
                  />
                  <Button danger size="small" onClick={() => setQeOpts(qeOpts.filter((_, idx) => idx !== i))}>
                    {t('删')}
                  </Button>
                </Space>
              ))}
              <Button size="small" onClick={() => setQeOpts([...qeOpts, ''])}>
                + {t('添加选项')}
              </Button>
            </div>
          )}
          <Form.Item name="answer" label={t('答案')} rules={[{ required: true }]}>
            <Input.TextArea rows={2} placeholder={t('客观题如 A 或 A,B；主观题填写要点')} />
          </Form.Item>
          <Form.Item name="analysis" label={t('解析 / 评分标准')}>
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={t('重命名试卷')}
        open={renameOpen}
        onOk={renamePaper}
        onCancel={() => setRenameOpen(false)}
        width={byDevice(device, '100%', 391, 460)}
      >
        <Typography.Text>{t('试卷名称')}</Typography.Text>
        <Input
          id="renamePaperInput"
          style={{ marginTop: 6 }}
          value={renameName}
          onChange={(e) => setRenameName(e.target.value)}
          placeholder={t('如：软件自动化测试-试题4')}
        />
      </Modal>

      <Modal
        title={t('从题库添加题目')}
        open={addOpen}
        onCancel={() => setAddOpen(false)}
        width={byDevice(device, '100%', 765, 900)}
        footer={
          <Space>
            <Typography.Text type="secondary">
              {t('已选择')} {candSel.length} {t('题')}
            </Typography.Text>
            <Button onClick={() => setAddOpen(false)}>{t('取消')}</Button>
            <Button type="primary" onClick={doAdd} disabled={!candSel.length}>
              {t('加入试卷')}
            </Button>
          </Space>
        }
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 10 }}>
          {t('加入的题目沿用本卷该题型的分值，不使用题库自带分值')}
        </Typography.Paragraph>
        <Space wrap size="small" style={{ marginBottom: 12 }}>
          <Input
            allowClear
            style={{ width: 220 }}
            prefix={<SearchOutlined />}
            placeholder={t('搜索题库题目')}
            value={candKw}
            onChange={(e) => setCandKw(e.target.value)}
            onPressEnter={() => loadCands(1)}
          />
          <Select
            allowClear
            style={{ width: 140 }}
            placeholder={t('全部题型')}
            value={candType || undefined}
            onChange={(v) => setCandType(v ?? '')}
            options={(Object.keys(QUESTION_TYPE_LABEL) as QuestionType[]).map((k) => ({
              value: k,
              label: t(QUESTION_TYPE_LABEL[k]),
            }))}
          />
          <Select
            allowClear
            style={{ width: 130 }}
            placeholder={t('全部难度')}
            value={candDiff || undefined}
            onChange={(v) => setCandDiff(v ?? '')}
            options={(Object.keys(DIFFICULTY_LABEL) as Difficulty[]).map((d) => ({
              value: d,
              label: t(DIFFICULTY_LABEL[d]),
            }))}
          />
          <Button onClick={() => loadCands(1)}>{t('搜索')}</Button>
        </Space>
        <Table
          rowKey="id"
          size="small"
          loading={candLoading}
          dataSource={cands}
          pagination={{
            current: safeCandPage,
            pageSize: 10,
            total: candTotal,
            size: 'small',
            onChange: (p) => loadCands(p),
          }}
          rowSelection={{ selectedRowKeys: candSel, onChange: (keys) => setCandSel(keys as number[]) }}
          locale={{ emptyText: <Empty description={t('没有可加入的题目')} /> }}
          columns={[
            {
              title: t('题型'),
              dataIndex: 'type',
              width: 100,
              render: (v: QuestionType) => t(QUESTION_TYPE_LABEL[v]),
            },
            {
              title: t('题干'),
              dataIndex: 'question',
              render: (v: string) => <Typography.Text ellipsis style={{ maxWidth: 520 }}>{v}</Typography.Text>,
            },
            {
              title: t('难度'),
              dataIndex: 'difficulty',
              width: 90,
              render: (v: Difficulty) => (
                <Tag color={v === 'easy' ? 'green' : v === 'medium' ? 'gold' : 'red'}>{t(DIFFICULTY_LABEL[v])}</Tag>
              ),
            },
            {
              title: t('分值'),
              width: 130,
              render: (_: any, r: Question) => (
                <Typography.Text type="secondary">
                  {scoreByType.get(r.type) ?? DEFAULT_SCORE[r.type] ?? 2} {t('分')}（{t('本卷')}）
                </Typography.Text>
              ),
            },
          ]}
        />
      </Modal>

      {/* 按章节设置题量：给某题型分配各章数量 */}
      <Modal
        open={chModalOpen}
        onCancel={() => setChModalOpen(false)}
        onOk={() => {
          if (chEditRow && chEditCount > (chEditRow.count || 0)) {
            message.warning(t('已分配题量超过计划题量'))
            return
          }
          setChModalOpen(false)
        }}
        title={`${t('章节分配')} — ${chEditRow ? t(QUESTION_TYPE_LABEL[chEditRow.type]) : ''}`}
        width={isMobile ? '96vw' : 640}
      >
        {chEditRow && (
          <>
            <Space wrap style={{ marginBottom: 10 }}>
              <Tag color="blue">
                {t('计划题量')} {chEditRow.count || 0} {t('题')}
              </Tag>
              <Tag color={chEditCount === chEditRow.count ? 'green' : chEditCount > chEditRow.count ? 'red' : 'orange'}>
                {t('已分配')} {chEditCount} {t('题')}
              </Tag>
              <Button size="small" onClick={chEvenSplit}>{t('一键均分')}</Button>
              <Button size="small" onClick={chSplitByPool}>{t('按题库比例')}</Button>
              <Button size="small" onClick={chClear}>{t('清空分配')}</Button>
            </Space>
            <Table
              rowKey="id"
              size="small"
              dataSource={chStats.chapters?.length ? chStats.chapters : chapters}
              pagination={false}
              scroll={{ y: 380 }}
              columns={[
                { title: t('章节'), dataIndex: 'title', render: (v: string) => <span style={{ fontSize: 13 }}>{v}</span> },
                {
                  title: t('题库可用'),
                  key: 'avail',
                  width: 90,
                  render: (_: any, r: any) => {
                    const n = chAvail(r.id, chEditRow.type, chEditRow.difficulty || undefined)
                    return <Tag color={n ? 'blue' : 'default'}>{n}</Tag>
                  },
                },
                {
                  title: t('出题数量'),
                  key: 'count',
                  width: 120,
                  render: (_: any, r: any) => (
                    <InputNumber
                      size="small"
                      min={0}
                      max={200}
                      value={chEditRow.chapters[r.id] || 0}
                      onChange={(v) =>
                        updateCh(chEditRow.key, {
                          chapters: { ...chEditRow.chapters, [r.id]: Number(v) || 0 },
                        })
                      }
                    />
                  ),
                },
              ]}
            />
          </>
        )}
      </Modal>
    </div>
  )
}
