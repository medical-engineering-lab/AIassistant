import { useEffect, useMemo, useState } from 'react'
import {
  Card,
  Upload,
  Button,
  InputNumber,
  Space,
  Typography,
  Modal,
  Popconfirm,
  message,
  Empty,
  Calendar,
  Tag,
  Grid,
  Select,
  Spin,
  Divider,
  Tooltip,
  Progress,
  Input,
  List,
  Checkbox,
  Table,
  Steps,
} from 'antd'
import {
  CalendarOutlined,
  UploadOutlined,
  DeleteOutlined,
  DownloadOutlined,
  FilePdfOutlined,
  FileWordOutlined,
  InboxOutlined,
  LoadingOutlined,
  EyeOutlined,
  CloseCircleOutlined,
  CheckCircleOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  ArrowUpOutlined,
  ReloadOutlined,
} from '@ant-design/icons'
import dayjs, { Dayjs } from 'dayjs'
import { api } from '../lib/api'
import { getToken } from '../lib/auth'
import { useI18n } from '../i18n'
import { useResponsive, byDevice } from '../lib/useResponsive'
import { usePaged } from '../lib/usePaged'

interface ScheduleEvent {
  date: string
  week: number
  weekday: number
  section: string
  startTime: string
  endTime: string
  course: string
  kind: string
  teacher: string
  location: string
  className: string
}

interface ScheduleMeta {
  id: number
  name: string
  fileName: string
  year: number | null
  eventCount: number
  createdAt: string
}

interface TeachingPlan {
  id: number
  scheduleId: number
  course: string
  teacher: string
  date: string
  week: number | null
  section: string
  startTime: string
  endTime: string
  sourceFile: string
  downloadName: string
  matchedBy: string
  createdAt: string
}

const PALETTE = ['#3b82f6', '#0d9488', '#d97706', '#7c3aed', '#dc2626', '#059669', '#ea580c', '#0891b2', '#4f46e5', '#be185d']

/** 实验/实训/上机 → 同色系浅色 */
const EXP_KEYWORDS = ['实验', '实训', '上机']
const isExpKind = (kind: string) => EXP_KEYWORDS.some((k) => (kind || '').includes(k))

function hashOf(name: string): number {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0
  return h
}

function hexToRgb(hex: string): [number, number, number] {
  const s = hex.replace('#', '')
  const v = s.length === 3 ? s.split('').map((c) => c + c).join('') : s
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)]
}

/** 与白色混色：ratio 为白色占比，越大越浅（同色系） */
function lighten(hex: string, ratio: number): string {
  const [r, g, b] = hexToRgb(hex)
  const mix = (c: number) => Math.round(c + (255 - c) * ratio)
  return `#${[mix(r), mix(g), mix(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

function rgbStr(hex: string): string {
  const [r, g, b] = hexToRgb(hex)
  return `${r}, ${g}, ${b}`
}

/** 亮度（0~1），用于决定块内文字用白字还是深字 */
function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex)
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

/** 同一门课程：理论用本色（深），实验用同色系浅色 */
function colorOf(name: string, kind = ''): string {
  const base = PALETTE[hashOf(name) % PALETTE.length]
  return isExpKind(kind) ? lighten(base, 0.58) : base
}

function fgOf(bg: string): string {
  return luminance(bg) > 0.62 ? '#1f1f1f' : '#ffffff'
}

const WEEKDAY_LABEL = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

/** 去重合并非空文本（合并课次时汇总教师/地点/班级），用顿号连接 */
const uniqJoin = (arr: string[]) =>
  [...new Set(arr.map((s) => (s || '').trim()).filter(Boolean))].join('、')

/** 教案处理进度：step -> 展示文案 */
const STEP_LABEL: Record<string, string> = {
  prepare: '准备中',
  unzip: '解压压缩包',
  convert: '转换文档格式',
  classify: '识别教案所属课程',
  match: '匹配课次顺序',
  render: '生成教案 PDF',
  save: '写入教案清单',
  done: '处理完成',
  error: '处理失败',
}
const STEP_ORDER = ['prepare', 'unzip', 'convert', 'classify', 'match', 'render', 'save', 'done']

interface PlanProgress {
  status: string
  percent: number
  step: string
  message: string
  done: number
  total: number
  error?: string
}

interface SyllabusMeta {
  id: number
  name: string
  fileName: string
  courseName: string | null
  itemCount: number
  theoryHours: number
  experimentHours: number
  totalHours: number
  createdAt: string
}

interface SyllabusItem {
  id: number
  week: number
  course: string
  topic: string
  theoryHours: number
  experimentHours: number
  masterContent: string
  understandContent: string
}

interface ApplyResult {
  updated: { chapterId: number; chapter: string; course: string; week: number; hours: number;
             theoryHours: number; experimentHours: number }[]
  skipped: { course: string; reason: string }[]
  created: { course: string; chapters: number }[]
  summary: { courses: number; chapters: number; theoryHours: number; experimentHours: number; totalHours: number }
}

/** 题库课程（周历回填学时的目标） */
interface BankCourse {
  id: number
  name: string
}

export default function Schedule() {
  const { t } = useI18n()
  const { isMobile, isTablet, device } = useResponsive()
  const [schedules, setSchedules] = useState<ScheduleMeta[]>([])
  const [currentId, setCurrentId] = useState<number | null>(null)
  const [events, setEvents] = useState<ScheduleEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [year, setYear] = useState<number | null>(null)
  const [detail, setDetail] = useState<ScheduleEvent[] | null>(null)
  const [plans, setPlans] = useState<TeachingPlan[]>([])
  const [downloadingId, setDownloadingId] = useState<number | null>(null)
  const [downloadingDocxId, setDownloadingDocxId] = useState<number | null>(null)
  /** 上传教案压缩包时指定的课程（留空=由系统按教案内容自动识别） */
  const [planCourse, setPlanCourse] = useState<string>('')
  const [uploadingPlan, setUploadingPlan] = useState(false)
  // 按课程删除教案
  const [delCourse, setDelCourse] = useState<string>('')
  const [deletingCourse, setDeletingCourse] = useState(false)
  const [progress, setProgress] = useState<PlanProgress | null>(null)
  const [preview, setPreview] = useState<TeachingPlan | null>(null)
  /** 课次详情弹窗里单份教案上传中 */
  const [uploadingOne, setUploadingOne] = useState(false)
  /** 按周批量下载：已勾选的周次 */
  const [selectedWeeks, setSelectedWeeks] = useState<number[]>([])
  const [zipping, setZipping] = useState(false)

  // ---------- 教学周历 ----------
  const [syllabi, setSyllabi] = useState<SyllabusMeta[]>([])
  const [syllabusId, setSyllabusId] = useState<number | null>(null)
  const [syllabusItems, setSyllabusItems] = useState<SyllabusItem[]>([])
  const [uploadingSyllabus, setUploadingSyllabus] = useState(false)
  /** 周历里没写课程名时用它兜底（一般一份周历就是一门课） */
  const [syllabusCourse, setSyllabusCourse] = useState<string>('')
  const [applying, setApplying] = useState(false)
  const [applyResult, setApplyResult] = useState<ApplyResult | null>(null)
  /** 回填学时的目标课程（留空 = 按周历里的课程名自动匹配；周历课程在题库里没有时可手动指定或新建） */
  const [targetCourseId, setTargetCourseId] = useState<number | null>(null)
  const [bankCourses, setBankCourses] = useState<BankCourse[]>([])
  // 周历明细可能很多，分页并做越界收敛
  const syllabusPaged = usePaged(syllabusItems.length, 10)

  const loadList = async (selectFirst = false) => {
    const { data } = await api.get('/schedule')
    setSchedules(data.schedules || [])
    if (selectFirst && data.schedules?.length) setCurrentId(data.schedules[0].id)
  }

  useEffect(() => {
    loadList(true)
  }, [])

  useEffect(() => {
    if (!currentId) return setEvents([])
    setLoading(true)
    api
      .get(`/schedule/${currentId}`)
      .then((r) => setEvents(r.data.events || []))
      .catch(() => setEvents([]))
      .finally(() => setLoading(false))
  }, [currentId])

  useEffect(() => {
    if (!currentId) return setPlans([])
    api
      .get('/teaching-plan', { params: { scheduleId: currentId } })
      .then((r) => setPlans(r.data.plans || []))
      .catch(() => setPlans([]))
  }, [currentId])

  const upload = async (file: File) => {
    setUploading(true)
    const fd = new FormData()
    fd.append('file', file)
    if (year) fd.append('year', String(year))
    try {
      const { data } = await api.post('/schedule/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      message.success(`${t('课表已导入：')}${data.name}（${data.eventCount} ${t('节课')}）`)
      await loadList()
      setCurrentId(data.id)
    } catch (e: any) {
      message.error(e.response?.data?.detail || e.response?.data?.error || t('导入失败'))
    } finally {
      setUploading(false)
    }
    return false
  }

  const del = async (id: number) => {
    await api.delete(`/schedule/${id}`)
    message.success(t('已删除'))
    const rest = schedules.filter((s) => s.id !== id)
    setSchedules(rest)
    if (currentId === id) setCurrentId(rest[0]?.id ?? null)
  }

  /** 轮询任务进度，直到完成或失败 */
  const pollTask = async (taskId: string): Promise<any> => {
    for (;;) {
      const { data } = await api.get(`/teaching-plan/task/${taskId}`)
      setProgress(data)
      if (data.status === 'done') return data.result
      if (data.status === 'error') throw new Error(data.error || t('教案处理失败'))
      await new Promise((r) => setTimeout(r, 1000))
    }
  }

  /** 课表里的课程（上传教案时用来指定课程名） */
  const scheduleCourses = useMemo(
    () => Array.from(new Set(events.map((e) => e.course).filter(Boolean) as string[])).sort(),
    [events],
  )

  /** 上传教案压缩包（ZIP）：可指定课程名，留空则由系统按教案内容自动识别 */
  const uploadPlan = async (file: File) => {
    if (!currentId) {
      message.warning(t('请先选择课表'))
      return false
    }
    setUploadingPlan(true)
    setProgress({
      status: 'running',
      percent: 0,
      step: 'unzip',
      message: t('正在解压并匹配教案，请稍候…'),
      done: 0,
      total: 0,
    })
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('scheduleId', String(currentId))
      fd.append('replace', 'true')
      fd.append('background', 'true')
      if (planCourse.trim()) fd.append('course', planCourse.trim())
      const { data } = await api.post('/teaching-plan/upload', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      const result = await pollTask(data.taskId)
      const r = await api.get('/teaching-plan', { params: { scheduleId: currentId } })
      setPlans(r.data.plans || [])
      const n = result?.count ?? 0
      if (n > 0) {
        message.success(
          `${t('教案已匹配')} ${n} ${t('份')}${planCourse.trim() ? `（${t('课程')}：${planCourse.trim()}）` : ''}`,
        )
      } else {
        message.warning(t('没有匹配到教案，请指定课程名称后重新上传'))
      }
      setTimeout(() => setProgress(null), 1500)
    } catch (e: any) {
      const detail = e.response?.data?.detail
      message.error(typeof detail === 'string' ? detail : detail?.message || e.message || t('教案处理失败'))
      setTimeout(() => setProgress(null), 4000)
    } finally {
      setUploadingPlan(false)
    }
    return false
  }

  // ---------------- 教学周历 ----------------
  /** 加载周历列表；返回第一份的 id 便于自动选中 */
  const loadSyllabi = async (): Promise<number | null> => {
    try {
      const { data } = await api.get('/syllabus')
      const list: SyllabusMeta[] = data.syllabi || []
      setSyllabi(list)
      return list.length ? list[0].id : null
    } catch {
      setSyllabi([])
      return null
    }
  }

  useEffect(() => {
    loadSyllabi().then((id) => id && setSyllabusId(id))
    api
      .get('/courses')
      .then((r) => setBankCourses((r.data.courses || []).map((c: any) => ({ id: c.id, name: c.name }))))
      .catch(() => setBankCourses([]))
  }, [])

  useEffect(() => {
    if (!syllabusId) return setSyllabusItems([])
    api
      .get(`/syllabus/${syllabusId}`)
      .then((r) => setSyllabusItems(r.data.items || []))
      .catch(() => setSyllabusItems([]))
  }, [syllabusId])

  /** 当前周历里的课程名（一份周历一般就是一门课） */
  const syllabusCourseNames = useMemo(
    () => Array.from(new Set(syllabusItems.map((i) => i.course).filter(Boolean) as string[])),
    [syllabusItems],
  )

  /** 周历里的课程在题库中不存在时，提示用户指定目标课程或一键新建 */
  const missingCourses = useMemo(() => {
    const norm = (s: string) =>
      s.replace(/[《》〈〉\[\]【】（）()\s·、,，。.:：;；\-—_/]/g, '').toLowerCase()
    const bank = bankCourses.map((c) => norm(c.name))
    return syllabusCourseNames.filter((n) => {
      const x = norm(n)
      return x && !bank.some((b) => b === x || b.includes(x) || x.includes(b))
    })
  }, [syllabusCourseNames, bankCourses])

  // ---------------- 顶部引导：课表 → 周历 → 教案 ----------------
  /** 三步各自的完成状态：已上传课表 / 已上传周历 / 已匹配教案 */
  const guideDone = [schedules.length > 0, syllabi.length > 0, plans.length > 0]
  /** 第一个未完成的步骤下标；全部完成时为 3（Steps 全部变已完成） */
  const guideStep = guideDone.indexOf(false) < 0 ? 3 : guideDone.indexOf(false)
  const GUEDE_CARD_IDS = ['scheduleCard', 'syllabusCard', 'planCard']
  const goGuideStep = (i: number) => {
    const el = document.getElementById(GUEDE_CARD_IDS[i])
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const guideItems = [
    {
      title: (
        <span style={{ cursor: 'pointer' }} onClick={() => goGuideStep(0)}>
          {t('录入课表')}
        </span>
      ),
      description: schedules.length
        ? `${t('已上传')} ${schedules.length} ${t('份课表')}`
        : t('上传教务课表 Excel，识别周次×星期×节次'),
    },
    {
      title: (
        <span style={{ cursor: 'pointer' }} onClick={() => goGuideStep(1)}>
          {t('录入周历')}
        </span>
      ),
      description: syllabi.length
        ? `${t('已上传')} ${syllabi.length} ${t('份周历')}`
        : t('上传教学周历（Excel/Word），按「第X章」补齐章节学时'),
    },
    {
      title: (
        <span style={{ cursor: 'pointer' }} onClick={() => goGuideStep(2)}>
          {t('上传教案')}
        </span>
      ),
      description: plans.length
        ? `${t('已匹配教案')} ${plans.length} ${t('份')}`
        : t('上传教案压缩包（ZIP），自动匹配到对应课次'),
    },
  ]

  const uploadSyllabus = async (file: File) => {
    setUploadingSyllabus(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      if (syllabusCourse.trim()) fd.append('course', syllabusCourse.trim())
      const { data } = await api.post('/syllabus/upload', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      await loadSyllabi()
      setSyllabusId(data.id)
      message.success(
        `${t('周历已解析')}：${data.itemCount} ${t('周')} · ${t('理论')} ${data.theoryHours} / ${t('实验')} ${data.experimentHours} ${t('学时')}`,
      )
      if (data.defaultedHours > 0) {
        message.warning(t('其中 {n} 行没写（2h），已按每次课 2 学时补齐，请核对', { n: data.defaultedHours }))
      }
    } catch (e: any) {
      const detail = e.response?.data?.detail
      message.error(typeof detail === 'string' ? detail : detail?.message || e.message || t('周历解析失败'))
    } finally {
      setUploadingSyllabus(false)
    }
    return false
  }

  /** 把周历的理论/实验课时补进章节学时（只填空缺的） */
  const applyHours = async (overwrite = false, createCourse = false) => {
    if (!syllabusId) return message.warning(t('请先上传周历'))
    setApplying(true)
    try {
      const { data } = await api.post(`/syllabus/${syllabusId}/apply-hours`, {
        overwrite,
        createCourse,
        courseId: targetCourseId ?? undefined,
      })
      setApplyResult(data)
      if (data.summary.chapters > 0) {
        message.success(
          `${t('已回填')} ${data.summary.chapters} ${t('个章节')}（${data.summary.totalHours} ${t('学时')}）`,
        )
        api
          .get('/courses')
          .then((r) => setBankCourses((r.data.courses || []).map((c: any) => ({ id: c.id, name: c.name }))))
          .catch(() => undefined)
      } else if (data.skipped?.length) {
        // 有明确原因（例如题库里没有这门课）时把原因直接提示出来
        message.warning(data.skipped[0].reason)
      } else {
        message.info(t('没有空缺的章节学时需要回填'))
      }
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('回填失败'))
    } finally {
      setApplying(false)
    }
  }

  const delSyllabus = async () => {
    if (!syllabusId) return
    try {
      await api.delete(`/syllabus/${syllabusId}`)
      message.success(t('已删除'))
      const id = await loadSyllabi()
      setSyllabusId(id)
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('删除失败'))
    }
  }

  const downloadTemplate = async () => {
    try {
      const res = await api.get('/syllabus/template', { responseType: 'blob', timeout: 60000 })
      const url = URL.createObjectURL(
        new Blob([res.data], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
      )
      const a = document.createElement('a')
      a.href = url
      a.download = 'syllabus_template.xlsx'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 3000)
    } catch {
      message.error(t('模板下载失败'))
    }
  }

  const downloadScheduleTemplate = async () => {
    try {
      const res = await api.get('/schedule/template', { responseType: 'blob', timeout: 60000 })
      const url = URL.createObjectURL(
        new Blob([res.data], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
      )
      const a = document.createElement('a')
      a.href = url
      a.download = 'schedule_template.xlsx'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 3000)
    } catch {
      message.error(t('模板下载失败'))
    }
  }

  const downloadPlan = async (p: TeachingPlan) => {
    setDownloadingId(p.id)
    try {
      const res = await api.get(`/teaching-plan/${p.id}/pdf`, { responseType: 'blob', timeout: 120000 })
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }))
      const a = document.createElement('a')
      a.href = url
      a.download = p.downloadName || `${p.course}-${p.date}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 3000)
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('教案下载失败'))
    } finally {
      setDownloadingId(null)
    }
  }

  const downloadPlanDocx = async (p: TeachingPlan) => {
    setDownloadingDocxId(p.id)
    try {
      const res = await api.get(`/teaching-plan/${p.id}/docx`, {
        responseType: 'blob',
        timeout: 120000,
      })
      const url = URL.createObjectURL(
        new Blob([res.data], {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        }),
      )
      const a = document.createElement('a')
      a.href = url
      const base = (p.downloadName || `${p.course}-${p.date}`).replace(/\.pdf$/i, '')
      a.download = `${base}.docx`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 3000)
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('教案下载失败'))
    } finally {
      setDownloadingDocxId(null)
    }
  }

  const removePlan = async (p: TeachingPlan) => {
    await api.delete(`/teaching-plan/${p.id}`)
    setPlans((prev) => prev.filter((x) => x.id !== p.id))
    message.success(t('已删除'))
  }

  /** 在课次详情弹窗里直接上传一份教案（.doc/.docx）到该课次 */
  const uploadOne = async (file: File, ev: ScheduleEvent) => {
    if (!currentId) {
      message.warning(t('请先选择课表'))
      return false
    }
    setUploadingOne(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('scheduleId', String(currentId))
      fd.append('course', ev.course || '')
      fd.append('date', ev.date || '')
      fd.append('section', ev.section || '')
      fd.append('startTime', ev.startTime || '')
      fd.append('endTime', ev.endTime || '')
      if (ev.week != null) fd.append('week', String(ev.week))
      fd.append('weekday', String(ev.weekday || 0))
      fd.append('teacher', ev.teacher || '')
      fd.append('kind', ev.kind || '')
      await api.post('/teaching-plan/upload-one', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 300000,
      })
      const r = await api.get('/teaching-plan', { params: { scheduleId: currentId } })
      setPlans(r.data.plans || [])
      message.success(t('教案已上传并生成 PDF'))
    } catch (e: any) {
      const detail = e.response?.data?.detail
      message.error(typeof detail === 'string' ? detail : detail?.message || e.message || t('上传失败'))
    } finally {
      setUploadingOne(false)
    }
    return false
  }

  /** date|section -> 教案（同一节课可能有多份，取数组） */
  const planBySlot = useMemo(() => {
    const map = new Map<string, TeachingPlan[]>()
    plans.forEach((p) => {
      const key = `${p.date}|${p.section}`
      const list = map.get(key) || []
      list.push(p)
      map.set(key, list)
    })
    return map
  }, [plans])

  /** 已有教案的课程（用于按课程删除） */
  const planCourses = useMemo(() => {
    const seen: string[] = []
    plans.forEach((p) => {
      if (p.course && !seen.includes(p.course)) seen.push(p.course)
    })
    return seen
  }, [plans])

  /** 每门课的教案覆盖情况：课表里有多少个课次 vs 已生成多少份教案 */
  const coverage = useMemo(() => {
    // 课次去重：同日期同节次同地点算一次课（多班级重复导出会合并）
    const lessons = new Map<string, Set<string>>()
    events.forEach((e) => {
      if (!e.course) return
      const set = lessons.get(e.course) || new Set<string>()
      set.add(`${e.date}|${e.section}|${e.location || ''}`)
      lessons.set(e.course, set)
    })
    const done = new Map<string, number>()
    plans.forEach((p) => {
      if (p.date && p.course) done.set(p.course, (done.get(p.course) || 0) + 1)
    })
    return Array.from(lessons.keys())
      .map((c) => {
        const total = lessons.get(c)?.size || 0
        const has = done.get(c) || 0
        return { course: c, total, has, missing: Math.max(total - has, 0) }
      })
      .sort((a, b) => b.missing - a.missing || b.total - a.total)
  }, [events, plans])

  /** 按周汇总教案：勾选后可批量打包下载 */
  const weekRows = useMemo(() => {
    const map = new Map<number, { week: number; count: number; from: string; to: string }>()
    plans.forEach((p) => {
      if (p.week == null || !p.date) return
      const cur = map.get(p.week)
      if (cur) {
        cur.count += 1
        if (p.date < cur.from) cur.from = p.date
        if (p.date > cur.to) cur.to = p.date
      } else {
        map.set(p.week, { week: p.week, count: 1, from: p.date, to: p.date })
      }
    })
    return Array.from(map.values()).sort((a, b) => a.week - b.week)
  }, [plans])

  /** 勾选的周次对应的教案 id */
  const selectedPlanIds = useMemo(
    () =>
      plans
        .filter((p) => p.week != null && selectedWeeks.includes(p.week))
        .map((p) => p.id),
    [plans, selectedWeeks],
  )

  const allWeeksChecked = weekRows.length > 0 && selectedWeeks.length === weekRows.length

  const toggleWeek = (w: number, checked: boolean) => {
    setSelectedWeeks((prev) => (checked ? [...prev, w] : prev.filter((x) => x !== w)))
  }

  const downloadByWeeks = async () => {
    const ids = selectedPlanIds
    if (!ids.length) {
      message.warning(t('请先勾选要下载的周次'))
      return
    }
    setZipping(true)
    try {
      const res = await api.post(
        '/teaching-plan/download-zip',
        { planIds: ids },
        { responseType: 'blob', timeout: 600000 },
      )
      const blob = new Blob([res.data], { type: 'application/zip' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const wks = selectedWeeks.slice().sort((x, y) => x - y)
      a.download = `教案_${wks.map((w) => `第${w}周`).join('_')}_${ids.length}份.zip`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 3000)
      message.success(`${t('已打包下载')} ${ids.length} ${t('份')}${t('教案')}`)
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('教案下载失败'))
    } finally {
      setZipping(false)
    }
  }

  /** 删除指定课程的全部教案 */
  const deleteCoursePlans = async (course: string) => {
    if (!currentId || !course) return
    setDeletingCourse(true)
    try {
      const { data } = await api.delete('/teaching-plan/by-course', {
        params: { scheduleId: currentId, course },
      })
      const r = await api.get('/teaching-plan', { params: { scheduleId: currentId } })
      setPlans(r.data.plans || [])
      message.success(`${t('已删除')} ${course} ${data?.deleted ?? 0} ${t('份')}${t('教案')}`)
      setDelCourse('')
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('删除失败'))
    } finally {
      setDeletingCourse(false)
    }
  }

  const byDate = useMemo(() => {
    const map = new Map<string, ScheduleEvent[]>()
    events.forEach((e) => {
      const list = map.get(e.date) || []
      list.push(e)
      map.set(e.date, list)
    })
    return map
  }, [events])

  /** 同一天内「时间+课程+类型」相同的课次合并为一组（如多个班级同堂课），按开始时间排序 */
  const mergedByDate = useMemo(() => {
    const map = new Map<string, ScheduleEvent[][]>()
    byDate.forEach((list, date) => {
      const groups = new Map<string, ScheduleEvent[]>()
      list.forEach((e) => {
        const key = `${e.startTime}|${e.endTime}|${e.course}|${e.kind}`
        const g = groups.get(key) || []
        g.push(e)
        groups.set(key, g)
      })
      const arr = [...groups.values()]
      arr.sort((a, b) => (a[0].startTime < b[0].startTime ? -1 : 1))
      map.set(date, arr)
    })
    return map
  }, [byDate])

  /** 图例统计：按「课程 × 理论/实验」统计（已合并后的显示课次） */
  const courseStats = useMemo(() => {
    const map = new Map<string, { theory: number; exp: number }>()
    mergedByDate.forEach((groups) => {
      groups.forEach((g) => {
        const e = g[0]
        const cur = map.get(e.course) || { theory: 0, exp: 0 }
        if (isExpKind(e.kind)) cur.exp += 1
        else cur.theory += 1
        map.set(e.course, cur)
      })
    })
    return [...map.entries()].sort(
      (a, b) => b[1].theory + b[1].exp - (a[1].theory + a[1].exp),
    )
  }, [mergedByDate])

  const cellRender = (value: Dayjs) => {
    const groups = mergedByDate.get(value.format('YYYY-MM-DD')) || []
    if (!groups.length) return null
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {groups.map((g, i) => {
          const e = g[0]
          const hasPlan = g.some((x) => (planBySlot.get(`${x.date}|${x.section}`) || []).length > 0)
          const bg = colorOf(e.course, e.kind)
          const fg = fgOf(bg)
          const inkRgb = fg === '#ffffff' ? '255, 255, 255' : '0, 0, 0'
          return (
            <div
              key={i}
              onClick={() => setDetail(g)}
              style={{
                background: bg,
                color: fg,
                borderRadius: 4,
                padding: '1px 4px',
                fontSize: byDevice(device, 10, 11, 12),
                lineHeight: '16px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 3,
                overflow: 'hidden',
              }}
              title={`${e.startTime} ${e.course}${e.kind ? `[${e.kind}]` : ''}${g.length > 1 ? `（×${g.length}）` : ''}${hasPlan ? `（${t('有教案')}）` : ''}`}
            >
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                  textOverflow: 'ellipsis',
                }}
              >
                {e.startTime} {e.course}
                {e.kind && <span style={{ opacity: 0.85, fontSize: byDevice(device, 9, 10, 11) }}> [{e.kind}]</span>}
              </span>
              {g.length > 1 && (
                <span
                  style={{
                    flex: 'none',
                    fontSize: byDevice(device, 8, 9, 9),
                    lineHeight: '13px',
                    padding: '0 3px',
                    borderRadius: 3,
                    color: fg,
                    background: `rgba(${inkRgb},0.18)`,
                    border: `1px solid rgba(${inkRgb},0.45)`,
                  }}
                >
                  ×{g.length}
                </span>
              )}
              {hasPlan && (
                <span
                  style={{
                    flex: 'none',
                    fontSize: byDevice(device, 8, 9, 9),
                    lineHeight: '13px',
                    padding: '0 3px',
                    borderRadius: 3,
                    color: fg,
                    background: `rgba(${inkRgb},0.18)`,
                    border: `1px solid rgba(${inkRgb},0.45)`,
                  }}
                >
                  {t('教案')}
                </span>
              )}
            </div>
          )
        })}
      </div>
    )
  }

  const current = schedules.find((s) => s.id === currentId)
  /** 合并组的教案：汇总组内所有课次的教案（按 id 去重） */
  const detailPlans = useMemo(() => {
    if (!detail) return []
    const seen = new Set<number>()
    const out: TeachingPlan[] = []
    detail.forEach((e) => {
      ;(planBySlot.get(`${e.date}|${e.section}`) || []).forEach((p) => {
        if (seen.has(p.id)) return
        seen.add(p.id)
        out.push(p)
      })
    })
    return out
  }, [detail, planBySlot])
  const detailRep = detail?.[0]

  return (
    <div>
      <Card className="stat-card" id="guideCard" size="small" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <b>{t('使用引导')}</b>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('按顺序完成：课表 → 周历 → 教案，点任一步骤可跳到对应区域')}
          </Typography.Text>
        </div>
        <div id="guideSteps">
          <Steps
            size="small"
            current={guideStep}
            onChange={goGuideStep}
            direction={isMobile ? 'vertical' : 'horizontal'}
            items={guideItems}
          />
        </div>
      </Card>

      <Card className="stat-card" title={t('课程表')} id="scheduleCard">
        <Space wrap size="middle" align="start">
          <Upload.Dragger
            accept=".xlsx,.xlsm"
            showUploadList={false}
            beforeUpload={(file) => upload(file as unknown as File)}
            style={{ background: '#fafafa', padding: '4px 16px', borderRadius: 8 }}
          >
            <Button icon={<UploadOutlined />} loading={uploading} style={{ pointerEvents: 'none' }}>
              {t('上传课表 Excel')}
            </Button>
          </Upload.Dragger>
          <Button
            id="downloadScheduleTplBtn"
            icon={<DownloadOutlined />}
            onClick={downloadScheduleTemplate}
          >
            {t('下载课表模板')}
          </Button>
          <Space direction="vertical" size={0}>
            <span style={{ fontSize: 12, color: '#999' }}>{t('学期起始年份（可选，默认自动识别）')}</span>
            <InputNumber
              min={2000}
              max={2100}
              value={year ?? undefined}
              placeholder={t('自动识别')}
              onChange={(v) => setYear(v ?? null)}
              style={{ width: 140 }}
              addonAfter={<CalendarOutlined />}
            />
          </Space>
          {schedules.length > 0 && (
            <Select
              style={{ minWidth: byDevice(device, 160, 220, 280) }}
              value={currentId ?? undefined}
              onChange={(v) => setCurrentId(v)}
              placeholder={t('选择课表')}
              options={schedules.map((s) => ({
                value: s.id,
                label: `${s.name}（${s.eventCount} ${t('节课')}）`,
              }))}
            />
          )}
          {current && (
            <Popconfirm title={t('确认删除？')} onConfirm={() => del(current.id)}>
              <Button danger icon={<DeleteOutlined />}>{t('删除课表')}</Button>
            </Popconfirm>
          )}
        </Space>
          <Typography.Paragraph type="secondary" style={{ marginTop: 10, marginBottom: 0, fontSize: 12 }}>
          {t('支持教务系统导出的课表 Excel（第N周 × 周一~周日 × 节次网格），自动换算成日历日期')}
          <br />
          {t('填写本机教案目录后导入，系统按课程与授课顺序匹配课次、区分理论/实验、填写授课时间并生成 PDF，可在课程详情中下载')}
        </Typography.Paragraph>

      </Card>

      <Card className="stat-card" style={{ marginTop: 16 }} title={t('教学周历')} id="syllabusCard">
        <Space wrap size={8} align="center" style={{ marginBottom: 12 }}>
          <Select
            id="syllabusCourseSelect"
            style={{ width: isMobile ? '100%' : 260 }}
            value={syllabusCourse || undefined}
            onChange={(v) => setSyllabusCourse(v || '')}
            allowClear
            placeholder={t('周历所属课程（表内没写课程名时用）')}
            options={scheduleCourses.map((c) => ({ value: c, label: c }))}
          />
          <Upload.Dragger
            accept=".xlsx,.xlsm,.docx"
            showUploadList={false}
            beforeUpload={(file) => uploadSyllabus(file as unknown as File)}
            style={{ background: '#fafafa', padding: '4px 16px', borderRadius: 8 }}
          >
            <Button
              id="uploadSyllabusBtn"
              icon={<UploadOutlined />}
              loading={uploadingSyllabus}
              style={{ pointerEvents: 'none' }}
            >
              {t('上传周历（Excel/Word）')}
            </Button>
          </Upload.Dragger>
          <Button id="downloadSyllabusTplBtn" icon={<DownloadOutlined />} onClick={downloadTemplate}>
            {t('下载周历模板')}
          </Button>
        </Space>

        <Space wrap size={8} align="center" style={{ marginBottom: 12 }}>
          {syllabi.length > 0 && (
            <Select
              id="syllabusSelect"
              style={{ minWidth: 220 }}
              value={syllabusId ?? undefined}
              onChange={(v) => setSyllabusId(v)}
              placeholder={t('选择周历')}
              options={syllabi.map((s) => ({
                value: s.id,
                label: `${s.name}（${s.itemCount} ${t('周')} / ${s.totalHours} ${t('学时')}）`,
              }))}
            />
          )}
          <Select
            id="syllabusTargetCourse"
            style={{ minWidth: isMobile ? '100%' : 220 }}
            value={targetCourseId ?? undefined}
            onChange={(v) => setTargetCourseId(v ?? null)}
            allowClear
            placeholder={t('回填到（留空=按周历课程名自动匹配）')}
            options={bankCourses.map((c) => ({ value: c.id, label: c.name }))}
          />
          <Button
            id="applyHoursBtn"
            type="primary"
            icon={<ReloadOutlined />}
            loading={applying}
            disabled={!syllabusId}
            onClick={() => applyHours(false)}
          >
            {t('回填章节空缺学时')}
          </Button>
          {syllabusId && (
            <Popconfirm title={t('确认删除？')} onConfirm={delSyllabus}>
              <Button id="delSyllabusBtn" danger icon={<DeleteOutlined />}>
                {t('删除周历')}
              </Button>
            </Popconfirm>
          )}
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('按周次顺序把理论 + 实验课时补进章节学时，已填过的章节不会改动')}
          </Typography.Text>
        </Space>

        {missingCourses.length > 0 && (
          <div id="syllabusMissingTip" style={{ marginBottom: 12 }}>
            <Space wrap size={8} align="center">
              <Typography.Text type="warning">
                {t('周历里的课程「{name}」在题库中不存在', { name: missingCourses.join('、') })}
              </Typography.Text>
              <Button
                id="createCourseBtn"
                size="small"
                type="dashed"
                loading={applying}
                onClick={() => applyHours(false, true)}
              >
                {t('新建课程并回填')}
              </Button>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('将按周历的「第X章」自动建课程与章节，或在上方「回填到」里指定已有课程')}
              </Typography.Text>
            </Space>
          </div>
        )}

        {syllabusItems.length === 0 ? (
          <Empty
            description={
              syllabi.length
                ? t('这份周历没有明细行')
                : t('暂无周历，请先下载模板填写后上传（含理论/实验课时、掌握与了解内容）')
            }
          />
        ) : (
          <div id="syllabusTable">
            <Table
              rowKey="id"
              size="small"
              dataSource={syllabusItems}
              scroll={{ x: 900 }}
              pagination={{ ...syllabusPaged.pagination, size: 'small' }}
              columns={[
                { title: t('周次'), dataIndex: 'week', width: 70 },
                { title: t('课程名称'), dataIndex: 'course', width: 160, render: (v: string) => v || '—' },
                { title: t('教学内容'), dataIndex: 'topic', width: 180, render: (v: string) => v || '—' },
                {
                  title: t('理论课时'),
                  dataIndex: 'theoryHours',
                  width: 100,
                  render: (v: number) => <Tag color="green">{v}</Tag>,
                },
                {
                  title: t('实验课时'),
                  dataIndex: 'experimentHours',
                  width: 100,
                  render: (v: number) => <Tag color="orange">{v}</Tag>,
                },
                { title: t('掌握内容'), dataIndex: 'masterContent', render: (v: string) => v || '—' },
                { title: t('了解内容'), dataIndex: 'understandContent', render: (v: string) => v || '—' },
              ]}
            />
          </div>
        )}
      </Card>


      <Card className="stat-card" style={{ marginTop: 16 }} title={t('教案管理')} id="planCard">
        {currentId ? (
          <>
            <Space direction="vertical" size={4} style={{ width: '100%' }}>
              <Space wrap size={8} className="qb-dir-space" style={{ marginTop: 4, width: '100%' }} align="center">
                <Select
                  id="planCourseSelect"
                  style={{ width: isMobile ? '100%' : 260 }}
                  value={planCourse || undefined}
                  onChange={(v) => setPlanCourse(v || '')}
                  allowClear
                  placeholder={t('教案所属课程（留空自动识别）')}
                  options={scheduleCourses.map((c) => ({ value: c, label: c }))}
                />
                <Upload.Dragger
                  accept=".zip"
                  showUploadList={false}
                  beforeUpload={(file) => uploadPlan(file as unknown as File)}
                  style={{ background: '#fafafa', padding: '4px 16px', borderRadius: 8, width: isMobile ? '100%' : 'auto' }}
                >
                  <Button id="uploadPlanBtn" icon={<UploadOutlined />} loading={uploadingPlan} style={{ pointerEvents: 'none' }}>
                    {t('上传教案压缩包（ZIP）')}
                  </Button>
                </Upload.Dragger>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {t('压缩包内放 .doc/.docx 教案，按文件名区分理论与实验')}
                </Typography.Text>
              </Space>
              {planCourses.length > 0 && (
                <Space wrap size={8} className="qb-dir-space" style={{ marginTop: 4, width: '100%' }}>
                  <Select
                    id="delCourseSelect"
                    style={{ width: isMobile ? '100%' : byDevice(device, 150, 180, 200) }}
                    value={delCourse || undefined}
                    onChange={(v) => setDelCourse(v)}
                    placeholder={t('选择要删除教案的课程')}
                    options={planCourses.map((c) => ({
                      value: c,
                      label: `${c}（${plans.filter((p) => p.course === c).length} ${t('份')}）`,
                    }))}
                  />
                  <Popconfirm
                    title={t('删除该课程的全部教案？删除后日历上的教案标记会一并移除，可重新导入。')}
                    onConfirm={() => delCourse && deleteCoursePlans(delCourse)}
                  >
                    <Button id="delCourseBtn" danger icon={<DeleteOutlined />} loading={deletingCourse}>
                      {t('删除该课程教案')}
                    </Button>
                  </Popconfirm>
                </Space>
              )}
              <span style={{ fontSize: 12, color: '#999' }}>
                {uploadingPlan
                  ? t('处理中，请勿关闭页面…')
                  : `${t('已匹配教案')}：${plans.filter((p) => p.date).length} ${t('份')}` +
                    (plans.some((p) => !p.date)
                      ? `（${t('待排课')} ${plans.filter((p) => !p.date).length} ${t('份')}）`
                      : '')}
              </span>
              {coverage.length > 0 && (
                <div id="planCoverage" style={{ marginTop: 6, width: '100%' }}>
                  <Space wrap size={6}>
                    {coverage.map((c) => (
                      <Tooltip
                        key={c.course}
                        title={`${c.course}：${t('课表课次')} ${c.total} ${t('次')} / ${t('已有教案')} ${c.has} ${t('份')}`}
                      >
                        <Tag color={c.missing > 0 ? 'orange' : 'green'} style={{ marginInlineEnd: 0 }}>
                          {c.course} {c.has}/{c.total}
                          {c.missing > 0 ? `（${t('缺')} ${c.missing}）` : `（${t('已排满')}）`}
                        </Tag>
                      </Tooltip>
                    ))}
                  </Space>
                  <div style={{ fontSize: 12, color: '#999', marginTop: 4 }}>
                    {t('教案少于课次时，同一份教案会自动连续复用到相邻课次（如实验1 占第1、2次实验课）')}
                  </div>
                </div>
              )}
              {weekRows.length > 0 && (
                <div
                  id="weekPicker"
                  style={{
                    marginTop: 10,
                    width: '100%',
                    border: '1px solid #f0f0f0',
                    borderRadius: 8,
                    padding: '8px 10px',
                    background: '#fff',
                    maxWidth: 620,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                      marginBottom: 6,
                    }}
                  >
                    <Space size={6}>
                      <Checkbox
                        id="weekCheckAll"
                        checked={allWeeksChecked}
                        indeterminate={selectedWeeks.length > 0 && !allWeeksChecked}
                        onChange={(e) =>
                          setSelectedWeeks(e.target.checked ? weekRows.map((w) => w.week) : [])
                        }
                      >
                        <b style={{ fontSize: 13 }}>{t('按周下载教案')}</b>
                      </Checkbox>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t('已选')} {selectedPlanIds.length} {t('份')}
                      </Typography.Text>
                    </Space>
                    <Button
                      id="downloadByWeekBtn"
                      type="primary"
                      size="small"
                      icon={zipping ? <LoadingOutlined /> : <DownloadOutlined />}
                      disabled={zipping || selectedPlanIds.length === 0}
                      onClick={downloadByWeeks}
                    >
                      {t('打包下载（ZIP）')}
                    </Button>
                  </div>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(3, 1fr)',
                      gap: '2px 10px',
                    }}
                  >
                    {weekRows.map((w) => (
                      <Checkbox
                        key={w.week}
                        className="week-item"
                        data-week={w.week}
                        checked={selectedWeeks.includes(w.week)}
                        onChange={(e) => toggleWeek(w.week, e.target.checked)}
                      >
                        <span style={{ fontSize: 12 }}>
                          {t('第')} {w.week} {t('周')}
                          <span style={{ color: '#999', marginLeft: 4 }}>
                            {w.from.slice(5)}~{w.to.slice(5)}（{w.count}）
                          </span>
                        </span>
                      </Checkbox>
                    ))}
                  </div>
                </div>
              )}
            </Space>
        {progress && (
          <div
            style={{
              marginTop: 12,
              padding: '12px 14px',
              background: progress.status === 'error' ? '#fff2f0' : '#f6f8fa',
              border: `1px solid ${progress.status === 'error' ? '#ffccc7' : '#e6eaf0'}`,
              borderRadius: 8,
              maxWidth: 620,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
              {progress.status === 'error' ? (
                <CloseCircleOutlined style={{ color: '#ff4d4f' }} />
              ) : progress.status === 'done' ? (
                <CheckCircleOutlined style={{ color: '#52c41a' }} />
              ) : (
                <LoadingOutlined style={{ color: '#1677ff' }} />
              )}
              <b style={{ fontSize: 13 }}>{t('教案处理进度')}</b>
              <span style={{ fontSize: 13, color: '#333' }}>
                {t(STEP_LABEL[progress.step] || progress.step)}
              </span>
              {progress.total > 0 && (
                <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                  {progress.done}/{progress.total}
                </Tag>
              )}
            </div>
            <Progress
              percent={progress.percent}
              size="small"
              status={progress.status === 'error' ? 'exception' : progress.status === 'done' ? 'success' : 'active'}
            />
            <div style={{ marginTop: 8, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {STEP_ORDER.map((s) => {
                const idx = STEP_ORDER.indexOf(s)
                const cur = STEP_ORDER.indexOf(progress.step)
                const done = cur > idx || progress.status === 'done'
                const active = cur === idx && progress.status === 'running'
                return (
                  <span
                    key={s}
                    style={{
                      fontSize: 11,
                      color: active ? '#1677ff' : done ? '#52c41a' : '#bbb',
                      fontWeight: active ? 600 : 400,
                    }}
                  >
                    {done ? '✓ ' : active ? '● ' : '○ '}
                    {t(STEP_LABEL[s])}
                  </span>
                )
              })}
            </div>
            {progress.message && (
              <div style={{ fontSize: 12, color: '#888', marginTop: 6, wordBreak: 'break-all' }}>
                {progress.message}
              </div>
            )}
          </div>
        )}
          </>
        ) : (
          <Empty description={t('先上传课表，再上传教案')} />
        )}
      </Card>

      <Modal
        title={t('回填结果')}
        open={!!applyResult}
        onCancel={() => setApplyResult(null)}
        footer={null}
        width={byDevice(device, '100%', 520, 640)}
      >
        {applyResult && (
          <div id="applyResult">
            <Space wrap size={8} style={{ marginBottom: 10 }}>
              <Tag color="blue">
                {t('章节')} {applyResult.summary.chapters}
              </Tag>
              <Tag color="green">
                {t('理论')} {applyResult.summary.theoryHours} {t('学时')}
              </Tag>
              <Tag color="orange">
                {t('实验')} {applyResult.summary.experimentHours} {t('学时')}
              </Tag>
            </Space>
            {applyResult.created?.length > 0 && (
              <div style={{ marginBottom: 10 }}>
                <Typography.Text type="secondary">{t('新建课程')}：</Typography.Text>
                {applyResult.created.map((c) => (
                  <Tag key={c.course} color="purple">
                    {c.course} · {c.chapters} {t('个章节')}
                  </Tag>
                ))}
              </div>
            )}
            <List
              size="small"
              dataSource={applyResult.updated}
              locale={{ emptyText: <Empty description={t('没有需要回填的章节')} /> }}
              renderItem={(u) => (
                <List.Item>
                  <span>
                    <b>{u.chapter}</b>
                    <Typography.Text type="secondary" style={{ marginLeft: 8 }}>
                      {u.course} · {t('第 {n} 周', { n: u.week })}
                    </Typography.Text>
                    <Tag color="blue" style={{ marginLeft: 8 }}>
                      {u.hours} {t('学时')}（{u.theoryHours}+{u.experimentHours}）
                    </Tag>
                  </span>
                </List.Item>
              )}
            />
            {applyResult.skipped.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <Typography.Text type="secondary">{t('未回填')}：</Typography.Text>
                <List
                  size="small"
                  dataSource={applyResult.skipped}
                  renderItem={(s) => (
                    <List.Item>
                      <span>
                        {s.course} — <Typography.Text type="warning">{s.reason}</Typography.Text>
                      </span>
                    </List.Item>
                  )}
                />
              </div>
            )}
          </div>
        )}
      </Modal>

      {schedules.length === 0 && !uploading ? (
        <Card className="stat-card" style={{ marginTop: 16 }}>
          <Empty description={t('暂无课表，先上传一份课表 Excel')} />
        </Card>
      ) : (
        <Card
          className="stat-card"
          style={{ marginTop: 16 }}
          title={
            current ? (
              <span>
                <CalendarOutlined /> {current.name}
                {current.year && <Tag style={{ marginLeft: 8 }}>{current.year}</Tag>}
              </span>
            ) : (
              t('我的课表')
            )
          }
          extra={
            <Space wrap>
              {courseStats.map(([name, s]) => (
                <span key={name} style={{ display: 'inline-flex', gap: 4 }}>
                  {s.theory > 0 && (
                    <Tag style={{ color: '#fff', background: colorOf(name), border: 'none' }}>
                      {name}·{t('理论')} {s.theory}
                    </Tag>
                  )}
                  {s.exp > 0 && (
                    <Tag style={{ color: '#1f1f1f', background: colorOf(name, '实验'), border: 'none' }}>
                      {name}·{t('实验')} {s.exp}
                    </Tag>
                  )}
                </span>
              ))}
              <Tag icon={<InboxOutlined />} color={plans.length ? 'green' : 'default'}>
                {t('教案')} {plans.length}
              </Tag>
            </Space>
          }
        >
          {loading ? (
            <Spin style={{ display: 'block', margin: '40px auto' }} />
          ) : (
            <Calendar cellRender={(value, info) => (info.type === 'date' ? cellRender(value) : info.originNode)} />
          )}
        </Card>
      )}

      <Modal
        title={
          detailRep
            ? `${detailRep.course}${detailRep.kind ? `[${detailRep.kind}]` : ''}${(detail?.length || 0) > 1 ? `（×${detail!.length}）` : ''}`
            : ''
        }
        open={!!detail}
        onCancel={() => setDetail(null)}
        footer={null}
        width={byDevice(device, '100%', 560, 520)}
      >
        {detail && detailRep && (
          <div style={{ display: 'grid', gridTemplateColumns: '88px 1fr', rowGap: 10, fontSize: 14 }}>
            <Typography.Text type="secondary">{t('上课时间')}</Typography.Text>
            <span>
              {detailRep.date}（{WEEKDAY_LABEL[detailRep.weekday]}）{detailRep.startTime}~{detailRep.endTime}
            </span>
            <Typography.Text type="secondary">{t('节次')}</Typography.Text>
            <span>
              {detailRep.section} {t('节')} · {t('第')} {detailRep.week} {t('周')}
            </span>
            <Typography.Text type="secondary">{t('课程')}</Typography.Text>
            <span>
              {detailRep.course}
              {detailRep.kind && <Tag style={{ marginLeft: 6 }}>{detailRep.kind}</Tag>}
              {(detail?.length || 0) > 1 && (
                <Tag color="orange" style={{ marginLeft: 6 }}>
                  {t('合并')} {detail!.length} {t('条课次')}
                </Tag>
              )}
            </span>
            <Typography.Text type="secondary">{t('授课教师')}</Typography.Text>
            <span>{uniqJoin(detail.map((x) => x.teacher)) || '—'}</span>
            <Typography.Text type="secondary">{t('上课地点')}</Typography.Text>
            <span>{uniqJoin(detail.map((x) => x.location)) || '—'}</span>
            <Typography.Text type="secondary">{t('上课班级')}</Typography.Text>
            <span>{uniqJoin(detail.map((x) => x.className)) || '—'}</span>
          </div>
        )}
        {detail && (
          <>
            <Divider style={{ margin: '16px 0 10px' }} />
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                marginBottom: 10,
                flexWrap: 'wrap',
              }}
            >
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                <FilePdfOutlined /> {t('教案')}（{detailPlans.length} {t('份')}）
              </Typography.Text>
              <Upload
                accept=".doc,.docx"
                showUploadList={false}
                beforeUpload={(f) =>
                  detailRep ? uploadOne(f as unknown as File, detailRep) : false
                }
              >
                <Button
                  id="uploadOneBtn"
                  size="small"
                  icon={<UploadOutlined />}
                  loading={uploadingOne}
                >
                  {t('上传教案')}
                </Button>
              </Upload>
            </div>
            {detailPlans.length === 0 ? (
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                {t('暂无教案，可直接上传本课次的教案文件（.doc/.docx），或批量上传教案压缩包')}
              </Typography.Text>
            ) : (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                {detailPlans.map((p) => (
                  <div
                    key={p.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      background: '#fafafa',
                      border: '1px solid #f0f0f0',
                      borderRadius: 6,
                      padding: '8px 10px',
                    }}
                  >
                    <FilePdfOutlined style={{ color: '#d4380d', fontSize: 18 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 500, wordBreak: 'break-all' }}>
                        {p.downloadName}
                      </div>
                      <div style={{ fontSize: 12, color: '#999' }}>
                        {t('源文件')}：{p.sourceFile || '—'}
                        {p.matchedBy === 'llm' && (
                          <Tag color="blue" style={{ marginLeft: 6 }}>
                            {t('智能匹配')}
                          </Tag>
                        )}
                        {p.matchedBy === 'filename' && (
                          <Tag style={{ marginLeft: 6 }}>{t('按文件名匹配')}</Tag>
                        )}
                      </div>
                    </div>
                    <Tooltip title={t('在线预览教案')}>
                      <Button icon={<EyeOutlined />} onClick={() => setPreview(p)} disabled={!p.downloadName}>
                        {t('预览')}
                      </Button>
                    </Tooltip>
                    <Button
                      type="primary"
                      icon={downloadingId === p.id ? <LoadingOutlined /> : <DownloadOutlined />}
                      disabled={downloadingId === p.id}
                      onClick={() => downloadPlan(p)}
                    >
                      {t('下载 PDF')}
                    </Button>
                    <Tooltip title={t('下载教案 Word 源文件')}>
                      <Button
                        id="downloadPlanDocxBtn"
                        icon={
                          downloadingDocxId === p.id ? (
                            <LoadingOutlined />
                          ) : (
                            <FileWordOutlined style={{ color: '#1677ff' }} />
                          )
                        }
                        disabled={downloadingDocxId === p.id}
                        onClick={() => downloadPlanDocx(p)}
                      >
                        {t('下载 Word')}
                      </Button>
                    </Tooltip>
                    <Tooltip title={t('删除该教案')}>
                      <Popconfirm title={t('确认删除？')} onConfirm={() => removePlan(p)}>
                        <Button danger type="text" icon={<DeleteOutlined />} />
                      </Popconfirm>
                    </Tooltip>
                  </div>
                ))}
              </Space>
            )}
          </>
        )}
      </Modal>


      <Modal
        title={
          <span>
            <FilePdfOutlined style={{ color: '#d4380d', marginRight: 6 }} />
            {preview?.downloadName || t('教案预览')}
          </span>
        }
        open={!!preview}
        onCancel={() => setPreview(null)}
        width={byDevice(device, '100%', 860, 1000)}
        style={{ top: 24 }}
        bodyStyle={{ padding: 0, background: '#f0f2f5' }}
        footer={[
          <Button key="close" onClick={() => setPreview(null)}>
            {t('关闭')}
          </Button>,
          <Button
            key="down"
            type="primary"
            icon={<DownloadOutlined />}
            onClick={() => preview && downloadPlan(preview)}
          >
            {t('下载 PDF')}
          </Button>,
        ]}
      >
        {preview && (
          <iframe
            title={preview.downloadName || 'plan-preview'}
            src={`/api/teaching-plan/${preview.id}/preview?token=${encodeURIComponent(getToken() || '')}`}
            style={{ width: '100%', height: byDevice(device, '70vh', '74vh', '72vh'), border: 'none', display: 'block' }}
          />
        )}
      </Modal>
    </div>
  )
}
