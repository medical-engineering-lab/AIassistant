import { useEffect, useMemo, useState } from 'react'
import {
  Card,
  Select,
  InputNumber,
  Input,
  Button,
  Tag,
  Alert,
  List,
  Modal,
  Form,
  Checkbox,
  Popconfirm,
  message,
  Space,
  Typography,
  Spin,
  Grid,
  Empty,
  Divider,
} from 'antd'
import {
  ThunderboltOutlined,
  DatabaseOutlined,
  EditOutlined,
  DeleteOutlined,
  PlusOutlined,
  SearchOutlined,
  EyeOutlined,
  EyeInvisibleOutlined,
  CloudUploadOutlined,
  DownloadOutlined,
  FileWordOutlined,
  FilePdfOutlined,
} from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import {
  Course,
  Chapter,
  KnowledgePoint,
  QuestionType,
  Difficulty,
  DIFFICULTY_LABEL,
  QUESTION_TYPE_LABEL,
  DEFAULT_SCORE,
} from '../types'
import { exportWord, exportPdf, ExportOptions } from '../utils/export'
import { useI18n } from '../i18n'
import { useResponsive, byDevice } from '../lib/useResponsive'
import { usePaged } from '../lib/usePaged'

const TYPE_COLOR: Record<QuestionType, string> = {
  single: 'blue',
  multiple: 'geekblue',
  judge: 'cyan',
  fill: 'purple',
  short: 'orange',
  case: 'volcano',
}

const OBJECTIVE: QuestionType[] = ['single', 'multiple', 'judge']

/** 生成结果：未入库时 id 为 null，入库后回填真实 id */
interface GenItem {
  key: number
  id: number | null
  saved: boolean
  course_id: number | null
  chapter_id: number | null
  knowledge_point_id: number | null
  type: QuestionType
  difficulty: Difficulty
  question: string
  options: string[] | null
  answer: string
  analysis: string
  score: number
}

let seq = 0

export default function AIGenerate() {
  const navigate = useNavigate()
  const { t } = useI18n()
  const { isMobile, isTablet, device } = useResponsive()
  const [courses, setCourses] = useState<Course[]>([])
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [kps, setKps] = useState<KnowledgePoint[]>([])
  const [courseId, setCourseId] = useState<number | null>(null)
  const [chapterId, setChapterId] = useState<number | null>(null)
  const [kpId, setKpId] = useState<number | null>(null)
  const [count, setCount] = useState(5)
  const [types, setTypes] = useState<QuestionType[]>(['single', 'multiple'])
  const [easy, setEasy] = useState(30)
  const [medium, setMedium] = useState(60)
  const [hard, setHard] = useState(10)
  const [result, setResult] = useState<GenItem[]>([])
  const [demo, setDemo] = useState(false)
  const [loading, setLoading] = useState(false)
  const [autoSave, setAutoSave] = useState(false)

  // 生成结果的编辑 / 删除 / 入库
  const [selected, setSelected] = useState<number[]>([])
  const [editOpen, setEditOpen] = useState(false)
  const [editing, setEditing] = useState<GenItem | null>(null)
  const [editType, setEditType] = useState<QuestionType>('single')
  const [optList, setOptList] = useState<string[]>(['', ''])
  const [savingBank, setSavingBank] = useState(false)
  const [form] = Form.useForm()

  // 结果列表的查询筛选
  const [keyword, setKeyword] = useState('')
  const [fType, setFType] = useState<QuestionType[]>([])
  const [fDiff, setFDiff] = useState<Difficulty[]>([])
  const [fSaved, setFSaved] = useState<'all' | 'saved' | 'pending'>('all')
  const [showAnswer, setShowAnswer] = useState(true)
  // 导出试卷：名称可修改
  const [exportOpen, setExportOpen] = useState(false)
  const [exportName, setExportName] = useState('试题')
  // 新增/编辑弹窗里是否同时写入题库
  const [saveToBank, setSaveToBank] = useState(false)

  useEffect(() => {
    api.get('/courses').then((r) => {
      setCourses(r.data.courses)
      if (r.data.courses.length) loadCourse(r.data.courses[0].id)
    })
  }, [])

  const loadCourse = (id: number) => {
    setCourseId(id)
    setChapterId(null)
    setKpId(null)
    api.get(`/courses/${id}/chapters`).then((r) => setChapters(r.data.chapters))
    api.get(`/knowledge?courseId=${id}`).then((r) => setKps(r.data.knowledgePoints))
  }

  const filteredKps = chapterId ? kps.filter((k) => k.chapter_id === chapterId) : kps

  /** 结果列表：关键词 + 题型 + 难度 + 入库状态 组合查询 */
  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    return result.filter((q) => {
      if (kw) {
        const hay = `${q.question} ${q.answer} ${q.analysis} ${(q.options || []).join(' ')}`.toLowerCase()
        if (!hay.includes(kw)) return false
      }
      if (fType.length && !fType.includes(q.type)) return false
      if (fDiff.length && !fDiff.includes(q.difficulty)) return false
      if (fSaved === 'saved' && !q.saved) return false
      if (fSaved === 'pending' && q.saved) return false
      return true
    })
  }, [result, keyword, fType, fDiff, fSaved])
  // 结果列表分页：筛选后条数变少时页码自动收敛，避免停在越界页
  const resPaged = usePaged(filtered.length, 10)

  const hasFilter = !!keyword.trim() || fType.length > 0 || fDiff.length > 0 || fSaved !== 'all'

  const generate = async () => {
    if (!kpId) return message.warning(t('请选择知识点'))
    if (!types.length) return message.warning(t('请选择至少一种题型'))
    setLoading(true)
    try {
      const { data } = await api.post('/generate', {
        knowledgePointId: kpId,
        count,
        types,
        ratio: { easy, medium, hard },
        save: autoSave,
      })
      const items: GenItem[] = (data.questions || []).map((q: any) => ({
        key: ++seq,
        id: q.id ?? null,
        saved: !!q.id,
        course_id: q.course_id ?? courseId,
        chapter_id: q.chapter_id ?? null,
        knowledge_point_id: q.knowledge_point_id ?? kpId,
        type: q.type || 'single',
        difficulty: q.difficulty || 'medium',
        question: q.question || '',
        options: q.options || null,
        answer: q.answer || '',
        analysis: q.analysis || '',
        score: q.score || DEFAULT_SCORE[(q.type || 'single') as QuestionType],
      }))
      setResult(items)
      setDemo(data.demo)
      setSelected([])
      message.success(
        autoSave
          ? `${t('已生成')} ${items.length} ${t('道题并存入题库')}`
          : `${t('已生成')} ${items.length} ${t('道候选题，确认后加入题库')}`,
      )
    } catch (e: any) {
      message.error(e.response?.data?.detail || e.response?.data?.error || t('生成失败'))
    } finally {
      setLoading(false)
    }
  }

  /** 把选中的候选题加入题库（未勾选时加入全部候选题） */
  const addToBank = async () => {
    const picked = result.filter((q) => !q.saved && (selected.length ? selected.includes(q.key) : true))
    if (!picked.length) {
      return message.warning(t('没有待入库的题目'))
    }
    setSavingBank(true)
    try {
      const { data } = await api.post('/questions/bulk-create', {
        source: 'ai',
        items: picked.map((q) => ({
          courseId: q.course_id,
          chapterId: q.chapter_id,
          knowledgePointId: q.knowledge_point_id,
          type: q.type,
          difficulty: q.difficulty,
          question: q.question,
          options: OBJECTIVE.includes(q.type) ? q.options : null,
          answer: q.answer,
          analysis: q.analysis,
          score: q.score,
        })),
      })
      // 按提交顺序把返回的真实 id 回填到结果列表
      const idList: number[] = data.ids || []
      let idx = 0
      setResult((list) =>
        list.map((q) => {
          if (!q.saved && (selected.length ? selected.includes(q.key) : true)) {
            const realId = idList[idx++] ?? null
            return { ...q, id: realId, saved: realId !== null }
          }
          return q
        }),
      )
      message.success(`${t('已加入题库')} ${idList.length} ${t('题')}`)
      setSelected([])
    } catch (e: any) {
      message.error(e.response?.data?.detail || e.response?.data?.error || t('加入题库失败'))
    } finally {
      setSavingBank(false)
    }
  }

  /** 打开新增弹窗 */
  const openCreate = () => {
    if (!courseId) return message.warning(t('请先选择课程'))
    setEditing(null)
    setEditType('single')
    setOptList(['', '', '', ''])
    setSaveToBank(false)
    form.setFieldsValue({
      type: 'single',
      difficulty: 'medium',
      score: DEFAULT_SCORE.single,
      question: '',
      answer: '',
      analysis: '',
    })
    setEditOpen(true)
  }

  /** 单题入库 */
  const addOne = async (q: GenItem) => {
    if (q.saved) return
    try {
      const { data } = await api.post('/questions/bulk-create', {
        source: 'manual',
        items: [
          {
            courseId: q.course_id,
            chapterId: q.chapter_id,
            knowledgePointId: q.knowledge_point_id,
            type: q.type,
            difficulty: q.difficulty,
            question: q.question,
            options: OBJECTIVE.includes(q.type) ? q.options : null,
            answer: q.answer,
            analysis: q.analysis,
            score: q.score,
          },
        ],
      })
      const realId = (data.ids || [])[0] ?? null
      setResult((list) => list.map((x) => (x.key === q.key ? { ...x, id: realId, saved: realId !== null } : x)))
      message.success(t('已加入题库'))
    } catch (e: any) {
      message.error(e.response?.data?.detail || e.response?.data?.error || t('加入题库失败'))
    }
  }

  /** 打开编辑弹窗 */
  const openEdit = (q: GenItem) => {
    setEditing(q)
    setEditType(q.type)
    setOptList(q.options && q.options.length ? [...q.options] : ['', ''])
    setSaveToBank(q.saved)
    form.setFieldsValue({
      type: q.type,
      difficulty: q.difficulty,
      score: q.score,
      question: q.question,
      answer: q.answer,
      analysis: q.analysis,
    })
    setEditOpen(true)
  }

  /** 组装题目字段（新增与编辑共用） */
  const buildPayload = (v: any) => ({
    type: v.type as QuestionType,
    difficulty: v.difficulty as Difficulty,
    score: v.score || DEFAULT_SCORE[v.type as QuestionType],
    question: (v.question || '').trim(),
    answer: v.answer ?? '',
    analysis: v.analysis ?? '',
    options: OBJECTIVE.includes(v.type) ? optList.map((s) => s.trim()).filter(Boolean) : null,
  })

  const saveEdit = async () => {
    const v = await form.validateFields()
    if (OBJECTIVE.includes(v.type) && !optList.filter(Boolean).length) {
      return message.warning(t('请填写选项'))
    }
    const patch = buildPayload(v)
    try {
      if (!editing) {
        // === 新增 ===
        if (!courseId) return message.warning(t('请先选择课程'))
        const body = {
          ...patch,
          courseId,
          chapterId,
          knowledgePointId: kpId,
        }
        let item: GenItem
        if (saveToBank) {
          const { data } = await api.post('/questions', body)
          item = {
            key: ++seq,
            id: data.id,
            saved: true,
            course_id: courseId,
            chapter_id: chapterId,
            knowledge_point_id: kpId,
            ...patch,
          }
          message.success(t('已新增并存入题库'))
        } else {
          item = {
            key: ++seq,
            id: null,
            saved: false,
            course_id: courseId,
            chapter_id: chapterId,
            knowledge_point_id: kpId,
            ...patch,
          }
          message.success(t('已新增候选题'))
        }
        setResult((list) => [...list, item])
      } else if (editing.saved && editing.id) {
        // === 编辑已入库题目：同步修改题库记录 ===
        await api.put(`/questions/${editing.id}`, {
          ...patch,
          courseId: editing.course_id,
          chapterId: editing.chapter_id,
          knowledgePointId: editing.knowledge_point_id,
        })
        setResult((list) => list.map((q) => (q.key === editing.key ? { ...q, ...patch } : q)))
        message.success(t('已保存'))
      } else {
        // === 编辑候选题：仅改本地 ===
        setResult((list) => list.map((q) => (q.key === editing.key ? { ...q, ...patch } : q)))
        message.success(t('已保存'))
      }
      setEditOpen(false)
    } catch (e: any) {
      message.error(e.response?.data?.detail || e.response?.data?.error || t('保存失败'))
    }
  }

  const del = async (q: GenItem) => {
    // 已入库的连库里的记录一起删，未入库的仅从结果列表移除
    if (q.saved && q.id) {
      await api.delete(`/questions/${q.id}`)
    }
    message.success(t('已删除'))
    setResult((list) => list.filter((x) => x.key !== q.key))
    setSelected((ids) => ids.filter((id) => id !== q.key))
  }

  const bulkDel = async (keys: number[]) => {
    if (!keys.length) return message.warning(t('请先选择题目'))
    const savedIds = result.filter((q) => keys.includes(q.key) && q.saved && q.id).map((q) => q.id as number)
    if (savedIds.length) {
      await api.post('/questions/bulk-delete', { ids: savedIds })
    }
    message.success(`${t('已删除')} ${keys.length} ${t('题')}`)
    setResult((list) => list.filter((x) => !keys.includes(x.key)))
    setSelected([])
  }

  const toggleSelect = (key: number, checked: boolean) => {
    setSelected((ids) => (checked ? [...ids, key] : ids.filter((x) => x !== key)))
  }

  const doExport = async (kind: 'word' | 'pdf') => {
    const name = exportName.trim() || '试题'
    const opts: ExportOptions = {
      paperName: name,
      withAnswer: false,
      withAnalysis: false,
      headerInfo: true,
      footer: true,
    }
    try {
      if (kind === 'word') await exportWord(filtered as any, name, opts)
      else await exportPdf(filtered as any, name, opts)
      message.success(`${t('已导出')} ${name}`)
      setExportOpen(false)
    } catch (e: any) {
      message.error(e?.message || t('导出失败'))
    }
  }

  const pendingCount = result.filter((q) => !q.saved).length
  const selectedPending = result.filter((q) => selected.includes(q.key) && !q.saved).length
  const toAdd = selected.length ? selectedPending : pendingCount
  const allChecked = result.length > 0 && selected.length === result.length

  return (
    <div>
      <Card className="stat-card" title={t('AI 智能出题')}>
        <Space wrap size="middle" style={{ marginBottom: 16 }}>
          <Select
            style={{ width: 200 }}
            placeholder={t('选择课程')}
            value={courseId || undefined}
            onChange={loadCourse}
            options={courses.map((c) => ({ value: c.id, label: c.name }))}
          />
          <Select
            style={{ width: 180 }}
            placeholder={t('按章节筛选（可选）')}
            allowClear
            value={chapterId || undefined}
            onChange={(v) => setChapterId(v ?? null)}
            options={chapters.map((c) => ({ value: c.id, label: c.title }))}
          />
          <Select
            style={{ width: 220 }}
            placeholder={t('选择知识点')}
            value={kpId || undefined}
            onChange={setKpId}
            options={filteredKps.map((k) => ({ value: k.id, label: `${k.name}（${t(k.master_level)}）` }))}
          />
        </Space>

        <Space wrap size="middle" style={{ marginBottom: 16 }}>
          <span>{t('题量')}：</span>
          <InputNumber min={1} max={50} value={count} onChange={(v) => setCount(v || 1)} />
          <span>{t('题型')}：</span>
          <Select
            mode="multiple"
            style={{ minWidth: 280 }}
            value={types}
            onChange={setTypes}
            options={(Object.keys(QUESTION_TYPE_LABEL) as QuestionType[]).map((k) => ({ value: k, label: t(QUESTION_TYPE_LABEL[k]) }))}
          />
        </Space>

        <div style={{ marginBottom: 16 }}>
          <Typography.Text>{t('难度比例（简单 : 中等 : 困难）')}</Typography.Text>
          <Space size="large" style={{ marginLeft: 12 }} wrap>
            <span>{t('简单')} {easy}%</span>
            <InputNumber min={0} max={100} value={easy} onChange={(v) => setEasy(v ?? 0)} />
            <span>{t('中等')} {medium}%</span>
            <InputNumber min={0} max={100} value={medium} onChange={(v) => setMedium(v ?? 0)} />
            <span>{t('困难')} {hard}%</span>
            <InputNumber min={0} max={100} value={hard} onChange={(v) => setHard(v ?? 0)} />
          </Space>
        </div>

        <Space wrap>
          <Button type="primary" icon={<ThunderboltOutlined />} loading={loading} onClick={generate}>
            {t('生成试题')}
          </Button>
          <Button icon={<PlusOutlined />} onClick={openCreate}>
            {t('手动添加题目')}
          </Button>
          <Button icon={<DatabaseOutlined />} onClick={() => navigate('/questions')}>
            {t('查看题库')}
          </Button>
          <Checkbox checked={autoSave} onChange={(e) => setAutoSave(e.target.checked)}>
            {t('生成后直接入库')}
          </Checkbox>
        </Space>
        {!autoSave && (
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0, fontSize: 12 }}>
            {t('生成结果为候选题，需点「添加至题库」才会写入题库')}
          </Typography.Paragraph>
        )}
      </Card>

      {demo && result.length > 0 && (
        <Alert
          style={{ marginTop: 16 }}
          type="info"
          showIcon
          message={t('当前为演示生成模式')}
          description={t('尚未配置大模型 API Key，下方为题面示例。在 backend/.env 填入 DEEPSEEK_API_KEY 后，即可生成真实题目。')}
        />
      )}

      {loading && <Spin style={{ display: 'block', margin: '24px auto' }} />}

      {result.length > 0 && (
        <Card
          className="stat-card"
          style={{ marginTop: 16 }}
          title={`${t('生成结果')}（${filtered.length}/${result.length}）`}
          extra={
            <Space wrap>
              <Checkbox
                checked={allChecked}
                indeterminate={selected.length > 0 && !allChecked}
                onChange={(e) => setSelected(e.target.checked ? result.map((q) => q.key) : [])}
              >
                {t('全选')}
              </Checkbox>
              <Button
                type="primary"
                icon={<PlusOutlined />}
                loading={savingBank}
                disabled={toAdd === 0}
                onClick={addToBank}
              >
                {t('添加至题库')}（{toAdd}）
              </Button>
              <Popconfirm
                title={t('确认删除选中的 {n} 题？', { n: selected.length })}
                onConfirm={() => bulkDel(selected)}
                disabled={!selected.length}
              >
                <Button danger icon={<DeleteOutlined />} disabled={!selected.length}>
                  {t('删除选中')}
                </Button>
              </Popconfirm>
              <Popconfirm
                title={t('确认清空本次生成的全部题目？')}
                onConfirm={() => bulkDel(result.map((q) => q.key))}
              >
                <Button danger>{t('清空本次结果')}</Button>
              </Popconfirm>
              <Button
                icon={<DownloadOutlined />}
                disabled={!filtered.length}
                onClick={() => {
                  setExportName(`${courses.find((c) => c.id === courseId)?.name || ''}试题`)
                  setExportOpen(true)
                }}
              >
                {t('导出试卷')}
              </Button>
            </Space>
          }
        >
          <Space wrap size="small" style={{ marginBottom: 12 }}>
            <Input
              allowClear
              style={{ width: byDevice(device, '100%', 204, 240) }}
              prefix={<SearchOutlined />}
              placeholder={t('搜索题干 / 选项 / 答案')}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <Select
              mode="multiple"
              allowClear
              style={{ minWidth: 180 }}
              placeholder={t('全部题型')}
              value={fType}
              onChange={setFType}
              options={(Object.keys(QUESTION_TYPE_LABEL) as QuestionType[]).map((k) => ({
                value: k,
                label: t(QUESTION_TYPE_LABEL[k]),
              }))}
            />
            <Select
              mode="multiple"
              allowClear
              style={{ minWidth: 150 }}
              placeholder={t('全部难度')}
              value={fDiff}
              onChange={setFDiff}
              options={(Object.keys(DIFFICULTY_LABEL) as Difficulty[]).map((d) => ({
                value: d,
                label: t(DIFFICULTY_LABEL[d]),
              }))}
            />
            <Select
              style={{ width: 130 }}
              value={fSaved}
              onChange={setFSaved}
              options={[
                { value: 'all', label: t('全部状态') },
                { value: 'saved', label: t('已入库') },
                { value: 'pending', label: t('待入库') },
              ]}
            />
            {hasFilter && (
              <Button
                size="small"
                onClick={() => {
                  setKeyword('')
                  setFType([])
                  setFDiff([])
                  setFSaved('all')
                }}
              >
                {t('重置筛选')}
              </Button>
            )}
            <Checkbox
              checked={showAnswer}
              onChange={(e) => setShowAnswer(e.target.checked)}
              style={{ marginLeft: 8 }}
            >
              {showAnswer ? <EyeOutlined /> : <EyeInvisibleOutlined />} {t('显示答案')}
            </Checkbox>
          </Space>

          {!filtered.length && (
            <Empty description={t('没有符合条件的题目')} style={{ margin: '24px 0' }} />
          )}

          <List
            dataSource={filtered}
            pagination={
              filtered.length > 10
                ? { ...resPaged.pagination, size: 'small', showSizeChanger: false }
                : false
            }
            renderItem={(q: GenItem, i) => (
              <List.Item
                key={q.key}
                actions={[
                  <Button key="edit" size="small" icon={<EditOutlined />} onClick={() => openEdit(q)}>
                    {t('编辑')}
                  </Button>,
                  !q.saved && (
                    <Button key="add" size="small" icon={<CloudUploadOutlined />} onClick={() => addOne(q)}>
                      {t('入库')}
                    </Button>
                  ),
                  <Popconfirm key="del" title={t('确认删除？')} onConfirm={() => del(q)}>
                    <Button size="small" danger icon={<DeleteOutlined />}>
                      {t('删除')}
                    </Button>
                  </Popconfirm>,
                ].filter(Boolean) as any}
              >
                <div style={{ width: '100%' }}>
                  <Space wrap>
                    <Checkbox
                      checked={selected.includes(q.key)}
                      onChange={(e) => toggleSelect(q.key, e.target.checked)}
                    />
                    <Tag color={TYPE_COLOR[q.type]}>{t(QUESTION_TYPE_LABEL[q.type])}</Tag>
                    <Tag color={q.difficulty === 'easy' ? 'green' : q.difficulty === 'medium' ? 'gold' : 'red'}>
                      {t(DIFFICULTY_LABEL[q.difficulty])}
                    </Tag>
                    <Typography.Text type="secondary">{q.score} {t('分')}</Typography.Text>
                    {q.saved ? (
                      <Tag color="success">{t('已入库')}#{q.id}</Tag>
                    ) : (
                      <Tag color="orange">{t('待入库')}</Tag>
                    )}
                  </Space>
                  <div style={{ marginTop: 6, fontWeight: 500 }}>{i + 1}. {q.question}</div>
                  {q.options && (
                    <ul style={{ margin: '4px 0' }}>
                      {q.options.map((o: string, idx: number) => (
                        <li key={idx}>{o}</li>
                      ))}
                    </ul>
                  )}
                  {showAnswer ? (
                    <>
                      <Typography.Paragraph style={{ marginBottom: 2 }}>
                        <b>{t('答案：')}</b>
                        {q.answer}
                      </Typography.Paragraph>
                      <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                        <b>{t('解析：')}</b>
                        {q.analysis}
                      </Typography.Paragraph>
                    </>
                  ) : (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {t('（答案与解析已隐藏，导出试卷也不含答案）')}
                    </Typography.Text>
                  )}
                </div>
              </List.Item>
            )}
          />
        </Card>
      )}

      <Modal
        title={editing ? t('编辑题目') : t('新增题目')}
        open={editOpen}
        onOk={saveEdit}
        onCancel={() => setEditOpen(false)}
        width={byDevice(device, '100%', 578, 680)}
        destroyOnClose
      >
        {!editing && (
          <div style={{ marginBottom: 12 }}>
            <Checkbox checked={saveToBank} onChange={(e) => setSaveToBank(e.target.checked)}>
              {t('同时存入题库')}
            </Checkbox>
            <Typography.Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>
              {t('不勾选则只作为候选题，可稍后点「入库」')}
            </Typography.Text>
          </div>
        )}
        <Form form={form} layout="vertical">
          <Space wrap>
            <Form.Item name="type" label={t('题型')} rules={[{ required: true }]} style={{ width: 160 }}>
              <Select
                onChange={(v) => {
                  setEditType(v)
                  if (v === 'judge' && !optList.filter(Boolean).length) setOptList(['A. 正确', 'B. 错误'])
                  form.setFieldsValue({ score: DEFAULT_SCORE[v as QuestionType] })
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
            <Form.Item name="score" label={t('分值')} rules={[{ required: true }]} style={{ width: 100 }}>
              <InputNumber min={1} />
            </Form.Item>
          </Space>
          <Form.Item name="question" label={t('题干')} rules={[{ required: true }]}>
            <Input.TextArea rows={3} />
          </Form.Item>

          {OBJECTIVE.includes(editType) && (
            <div style={{ marginBottom: 12 }}>
              <Typography.Text>{t('选项')}</Typography.Text>
              {optList.map((opt, i) => (
                <Space key={i} style={{ display: 'flex', margin: '6px 0' }}>
                  <Input
                    style={{ width: isMobile ? 260 : 460 }}
                    placeholder={`${t('选项')} ${i + 1}`}
                    value={opt}
                    onChange={(e) => {
                      const next = [...optList]
                      next[i] = e.target.value
                      setOptList(next)
                    }}
                  />
                  <Button danger size="small" onClick={() => setOptList(optList.filter((_, idx) => idx !== i))}>
                    {t('删')}
                  </Button>
                </Space>
              ))}
              <Button size="small" onClick={() => setOptList([...optList, ''])}>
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
        title={t('导出试卷')}
        open={exportOpen}
        onCancel={() => setExportOpen(false)}
        footer={null}
        width={byDevice(device, '100%', 391, 460)}
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <div>
            <Typography.Text>{t('试卷名称（可修改，即导出文件名）')}</Typography.Text>
            <Input
              id="exportNameInput"
              style={{ marginTop: 6 }}
              value={exportName}
              onChange={(e) => setExportName(e.target.value)}
              placeholder={t('如：软件自动化测试-试题4')}
            />
          </div>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('导出内容不含答案与解析，排版按标准试卷（宋体五号、固定行距、页眉页脚）')}
          </Typography.Text>
          <Space>
            <Button type="primary" icon={<FileWordOutlined />} onClick={() => doExport('word')}>
              {t('导出 Word')}
            </Button>
            <Button icon={<FilePdfOutlined />} onClick={() => doExport('pdf')}>
              {t('导出 PDF')}
            </Button>
          </Space>
        </Space>
      </Modal>
    </div>
  )
}
