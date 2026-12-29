import { useEffect, useMemo, useState } from 'react'
import {
  Card,
  Upload,
  Button,
  Input,
  Select,
  Space,
  Typography,
  Table,
  Tag,
  Alert,
  message,
  Row,
  Col,
  Empty,
  Tabs,
  AutoComplete,
  InputNumber,
  Modal,
  Popconfirm,
  Grid,
} from 'antd'
import {
  InboxOutlined,
  CloudUploadOutlined,
  DownloadOutlined,
  PlusOutlined,
  DeleteOutlined,
  SnippetsOutlined,
} from '@ant-design/icons'
import { api } from '../lib/api'
import { useI18n } from '../i18n'
import { useResponsive, byDevice } from '../lib/useResponsive'
import { QuestionType, Difficulty, QUESTION_TYPE_LABEL, DIFFICULTY_LABEL, DEFAULT_SCORE } from '../types'

interface ImportResult {
  courseName: string
  questionCount: number
  chapterCount: number
  kpCount: number
}

interface ManualRow {
  key: number
  type: QuestionType
  difficulty: Difficulty
  question: string
  optA: string
  optB: string
  optC: string
  optD: string
  answer: string
  analysis: string
  score: number
}

const OBJECTIVE: QuestionType[] = ['single', 'multiple', 'judge']

let seq = 0
const emptyRow = (type: QuestionType = 'single'): ManualRow => ({
  key: ++seq,
  type,
  difficulty: 'medium',
  question: '',
  optA: '',
  optB: '',
  optC: '',
  optD: '',
  answer: '',
  analysis: '',
  score: DEFAULT_SCORE[type],
})

export default function ImportPage() {
  const { t } = useI18n()
  const { isMobile, isTablet, device } = useResponsive()
  const [courseName, setCourseName] = useState('')
  const [mode, setMode] = useState<'append' | 'replace'>('append')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [logs, setLogs] = useState<any[]>([])
  const [tab, setTab] = useState('excel')

  // 手动录入
  const [mCourse, setMCourse] = useState('')
  const [mChapter, setMChapter] = useState('')
  const [mKp, setMKp] = useState('')
  const [rows, setRows] = useState<ManualRow[]>([emptyRow()])
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [saving, setSaving] = useState(false)
  const [courseNames, setCourseNames] = useState<string[]>([])
  const [chapterTitles, setChapterTitles] = useState<string[]>([])

  const loadLogs = () => {
    api.get('/import/logs').then((r) => setLogs(r.data.logs || []))
  }
  useEffect(loadLogs, [])
  useEffect(() => {
    api.get('/courses').then((r) => setCourseNames((r.data.courses || []).map((c: any) => c.name)))
  }, [])

  useEffect(() => {
    if (!mCourse) {
      setChapterTitles([])
      return
    }
    api.get('/courses').then((r) => {
      const hit = (r.data.courses || []).find((c: any) => c.name === mCourse)
      if (!hit) return setChapterTitles([])
      api.get(`/courses/${hit.id}/chapters`).then((cr) =>
        setChapterTitles((cr.data.chapters || []).map((c: any) => c.title)),
      )
    })
  }, [mCourse])

  const upload = async (file: File) => {
    setLoading(true)
    setResult(null)
    const fd = new FormData()
    fd.append('file', file)
    if (courseName.trim()) fd.append('courseName', courseName.trim())
    fd.append('mode', mode)
    try {
      const { data } = await api.post('/import/xlsx', fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      setResult(data)
      message.success(`${t('导入成功：')}${data.courseName} ${data.questionCount} ${t('题')}`)
      loadLogs()
    } catch (e: any) {
      message.error(e.response?.data?.detail || e.response?.data?.error || t('导入失败'))
    } finally {
      setLoading(false)
    }
    return false // 阻止 antd 默认上传行为
  }

  const importLocal = async () => {
    setLoading(true)
    try {
      const { data } = await api.post('/import/local')
      const ok = (data.results || []).filter((r: any) => !r.error)
      message.success(`${t('已从服务端目录导入')} ${ok.length} ${t('个题库文件')}`)
      setResult(ok[ok.length - 1] || null)
      loadLogs()
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('导入失败'))
    } finally {
      setLoading(false)
    }
  }

  const downloadTemplate = async () => {
    try {
      const res = await api.get('/import/template', { responseType: 'blob' })
      const mime = String(
        res.headers['content-type'] ||
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      const url = URL.createObjectURL(new Blob([res.data], { type: mime }))
      const a = document.createElement('a')
      a.href = url
      a.download = '题库导入模板.xlsx'
      a.click()
      URL.revokeObjectURL(url)
      message.success(t('模板已下载'))
    } catch (e: any) {
      message.error(e?.message || t('下载失败'))
    }
  }

  // ---------- 手动录入 ----------
  const updateRow = (key: number, patch: Partial<ManualRow>) =>
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  const parsePaste = () => {
    const lines = pasteText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    if (!lines.length) return message.warning(t('请粘贴题目内容'))
    const parsed: ManualRow[] = []
    for (const line of lines) {
      // 支持 Tab 或 | 分隔：题干 | 题型 | 难度 | A | B | C | D | 答案 | 解析
      const parts = line.split(/\t|\|/).map((s) => s.trim())
      const question = parts[0]
      if (!question) continue
      const typeKey = (Object.keys(QUESTION_TYPE_LABEL) as QuestionType[]).find(
        (k) => QUESTION_TYPE_LABEL[k] === parts[1],
      )
      const type = typeKey || 'single'
      const diffKey = (Object.keys(DIFFICULTY_LABEL) as Difficulty[]).find(
        (d) => DIFFICULTY_LABEL[d] === parts[2] || d === parts[2],
      )
      parsed.push({
        key: ++seq,
        type,
        difficulty: diffKey || 'medium',
        question,
        optA: parts[3] || '',
        optB: parts[4] || '',
        optC: parts[5] || '',
        optD: parts[6] || '',
        answer: parts[7] || '',
        analysis: parts[8] || '',
        score: Number(parts[9]) || DEFAULT_SCORE[type],
      })
    }
    if (!parsed.length) return message.warning(t('未识别到题目'))
    setRows((list) => [...list.filter((r) => r.question), ...parsed])
    setPasteText('')
    setPasteOpen(false)
    message.success(`${t('已解析')} ${parsed.length} ${t('题')}`)
  }

  const submitManual = async () => {
    const valid = rows.filter((r) => r.question.trim())
    if (!mCourse.trim()) return message.warning(t('请填写课程名称'))
    if (!valid.length) return message.warning(t('请至少填写一道题的题干'))
    setSaving(true)
    try {
      const { data } = await api.post('/import/manual', {
        courseName: mCourse.trim(),
        items: valid.map((r) => ({
          chapter: mChapter.trim() || '未分章节',
          kp: mKp.trim() || '未分类知识点',
          type: r.type,
          difficulty: r.difficulty,
          question: r.question.trim(),
          options: OBJECTIVE.includes(r.type)
            ? [r.optA, r.optB, r.optC, r.optD].filter((s) => s.trim())
            : null,
          answer: r.answer.trim(),
          analysis: r.analysis.trim(),
          score: r.score,
        })),
      })
      message.success(`${t('导入成功：')}${data.courseName} ${data.questionCount} ${t('题')}`)
      setRows([emptyRow()])
      setResult(data)
      loadLogs()
    } catch (e: any) {
      message.error(e.response?.data?.detail || e.response?.data?.error || t('导入失败'))
    } finally {
      setSaving(false)
    }
  }

  const manualColumns = [
    {
      title: t('题型'),
      dataIndex: 'type',
      width: 130,
      render: (v: QuestionType, r: ManualRow) => (
        <Select
          size="small"
          value={v}
          style={{ width: 118 }}
          onChange={(val) => updateRow(r.key, { type: val, score: DEFAULT_SCORE[val] })}
          options={(Object.keys(QUESTION_TYPE_LABEL) as QuestionType[]).map((k) => ({
            value: k,
            label: t(QUESTION_TYPE_LABEL[k]),
          }))}
        />
      ),
    },
    {
      title: t('难度'),
      dataIndex: 'difficulty',
      width: 110,
      render: (v: Difficulty, r: ManualRow) => (
        <Select
          size="small"
          value={v}
          style={{ width: 98 }}
          onChange={(val) => updateRow(r.key, { difficulty: val })}
          options={(Object.keys(DIFFICULTY_LABEL) as Difficulty[]).map((d) => ({
            value: d,
            label: t(DIFFICULTY_LABEL[d]),
          }))}
        />
      ),
    },
    {
      title: t('题干'),
      dataIndex: 'question',
      width: 260,
      render: (v: string, r: ManualRow) => (
        <Input.TextArea
          size="small"
          rows={2}
          value={v}
          placeholder={t('必填')}
          onChange={(e) => updateRow(r.key, { question: e.target.value })}
        />
      ),
    },
    {
      title: t('选项A'),
      dataIndex: 'optA',
      width: 150,
      render: (v: string, r: ManualRow) =>
        OBJECTIVE.includes(r.type) ? (
          <Input size="small" value={v} onChange={(e) => updateRow(r.key, { optA: e.target.value })} />
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: t('选项B'),
      dataIndex: 'optB',
      width: 150,
      render: (v: string, r: ManualRow) =>
        OBJECTIVE.includes(r.type) ? (
          <Input size="small" value={v} onChange={(e) => updateRow(r.key, { optB: e.target.value })} />
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: t('选项C'),
      dataIndex: 'optC',
      width: 150,
      render: (v: string, r: ManualRow) =>
        OBJECTIVE.includes(r.type) ? (
          <Input size="small" value={v} onChange={(e) => updateRow(r.key, { optC: e.target.value })} />
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: t('选项D'),
      dataIndex: 'optD',
      width: 150,
      render: (v: string, r: ManualRow) =>
        OBJECTIVE.includes(r.type) ? (
          <Input size="small" value={v} onChange={(e) => updateRow(r.key, { optD: e.target.value })} />
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: t('答案'),
      dataIndex: 'answer',
      width: 140,
      render: (v: string, r: ManualRow) => (
        <Input
          size="small"
          value={v}
          placeholder={t('客观题如 A 或 A,B；主观题填写要点')}
          onChange={(e) => updateRow(r.key, { answer: e.target.value })}
        />
      ),
    },
    {
      title: t('解析 / 采分点：'),
      dataIndex: 'analysis',
      width: 180,
      render: (v: string, r: ManualRow) => (
        <Input size="small" value={v} onChange={(e) => updateRow(r.key, { analysis: e.target.value })} />
      ),
    },
    {
      title: t('分值'),
      dataIndex: 'score',
      width: 80,
      render: (v: number, r: ManualRow) => (
        <InputNumber size="small" min={1} value={v} onChange={(val) => updateRow(r.key, { score: val || 1 })} />
      ),
    },
    {
      title: t('操作'),
      key: 'op',
      width: 70,
      fixed: 'right' as const,
      render: (_: any, r: ManualRow) => (
        <Popconfirm title={t('确认删除？')} onConfirm={() => setRows((list) => list.filter((x) => x.key !== r.key))}>
          <Button size="small" danger icon={<DeleteOutlined />} />
        </Popconfirm>
      ),
    },
  ]

  const validCount = useMemo(() => rows.filter((r) => r.question.trim()).length, [rows])

  const excelTab = (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <Space wrap>
        <Input
          style={{ width: 220 }}
          placeholder={t('课程名（留空按文件名识别）')}
          value={courseName}
          onChange={(e) => setCourseName(e.target.value)}
        />
        <Select
          style={{ width: 160 }}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'append', label: t('追加到同名课程') },
            { value: 'replace', label: t('覆盖同名课程') },
          ]}
        />
        <Button icon={<DownloadOutlined />} onClick={downloadTemplate}>
          {t('下载标准模板')}
        </Button>
        <Button icon={<CloudUploadOutlined />} loading={loading} onClick={importLocal}>
          {t('导入服务端目录题库')}
        </Button>
      </Space>

      <Upload.Dragger
        accept=".xlsx,.xlsm"
        showUploadList={false}
        beforeUpload={(file) => upload(file as unknown as File)}
      >
        <p className="ant-upload-drag-icon">
          <InboxOutlined />
        </p>
        <p className="ant-upload-text">{t('点击或拖拽 Excel 文件到此处导入')}</p>
        <p className="ant-upload-hint">
          {t('支持入库版题库（表头含：所属章节 / 对应知识点 / 试题类型 / 难度等级 / 题干 / 选项A~D / 标准答案 / 答案解析）')}
        </p>
      </Upload.Dragger>

      {result && (
        <Alert
          type="success"
          showIcon
          message={`${t('导入完成：')}${result.courseName}`}
          description={`+${result.questionCount} ${t('题')} · ${result.chapterCount} ${t('章节')} · ${result.kpCount} ${t('知识点')}`}
        />
      )}
    </Space>
  )

  const manualTab = (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <Space wrap>
        <AutoComplete
          style={{ width: 200 }}
          placeholder={t('课程名称')}
          value={mCourse}
          onChange={setMCourse}
          options={courseNames.map((n) => ({ value: n }))}
          filterOption={(input, option) => String(option?.value ?? '').includes(input)}
        />
        <AutoComplete
          style={{ width: 180 }}
          placeholder={t('章节名称')}
          value={mChapter}
          onChange={setMChapter}
          options={chapterTitles.map((n) => ({ value: n }))}
          filterOption={(input, option) => String(option?.value ?? '').includes(input)}
        />
        <Input
          style={{ width: 180 }}
          placeholder={t('知识点名称')}
          value={mKp}
          onChange={(e) => setMKp(e.target.value)}
        />
      </Space>

      <Space wrap>
        <Button icon={<PlusOutlined />} onClick={() => setRows((list) => [...list, emptyRow()])}>
          {t('添加一行')}
        </Button>
        <Button icon={<SnippetsOutlined />} onClick={() => setPasteOpen(true)}>
          {t('粘贴批量录入')}
        </Button>
        <Button type="primary" loading={saving} onClick={submitManual}>
          {t('保存全部')}
        </Button>
        <Typography.Text type="secondary">
          {t('共 {n} 道待录入', { n: validCount })}
        </Typography.Text>
      </Space>

      <Table
        rowKey="key"
        size="small"
        dataSource={rows}
        columns={manualColumns}
        pagination={false}
        scroll={{ x: 1600 }}
      />

      {result && (
        <Alert
          type="success"
          showIcon
          message={`${t('导入完成：')}${result.courseName}`}
          description={`+${result.questionCount} ${t('题')} · ${result.chapterCount} ${t('章节')} · ${result.kpCount} ${t('知识点')}`}
        />
      )}
    </Space>
  )

  return (
    <div>
      <Row gutter={16}>
        <Col xs={24} lg={14}>
          <Card className="stat-card">
            <Tabs
              activeKey={tab}
              onChange={setTab}
              items={[
                { key: 'excel', label: t('Excel 导入'), children: excelTab },
                { key: 'manual', label: t('手动录入'), children: manualTab },
              ]}
            />
          </Card>
        </Col>

        <Col xs={24} lg={10}>
          <Card className="stat-card" title={t('导入记录')}>
            {logs.length === 0 ? (
              <Empty description={t('暂无导入记录')} />
            ) : (
              <Table
                rowKey="id"
                size="small"
                pagination={false}
                scroll={{ x: 320 }}
                dataSource={logs}
                columns={[
                  {
                    title: t('课程'),
                    dataIndex: 'course_name',
                    render: (val: string) => <Tag color="blue">{val}</Tag>,
                  },
                  { title: t('题量'), dataIndex: 'question_count', width: 70 },
                  {
                    title: t('知识点'),
                    dataIndex: 'kp_count',
                    width: 90,
                    render: (n: number) => `${n}`,
                  },
                  {
                    title: t('时间'),
                    dataIndex: 'created_at',
                    width: 150,
                    render: (val: string) => (val || '').slice(0, 16),
                  },
                ]}
              />
            )}
            <Typography.Paragraph type="secondary" style={{ marginTop: 12, fontSize: 12 }}>
              {t('也可以在服务端执行：')}<code>python scripts/import_xlsx.py</code>
              <code> backend/data/import </code>
            </Typography.Paragraph>
          </Card>
        </Col>
      </Row>

      <Modal
        title={t('粘贴批量录入')}
        open={pasteOpen}
        onOk={parsePaste}
        onCancel={() => setPasteOpen(false)}
        width={byDevice(device, '100%', 612, 720)}
        okText={t('解析并追加')}
        cancelText={t('取消')}
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          {t('每行一题，字段用 Tab 或竖线 | 分隔：')}
          <br />
          {t('粘贴格式示例')}
        </Typography.Paragraph>
        <Input.TextArea
          rows={10}
          value={pasteText}
          onChange={(e) => setPasteText(e.target.value)}
          placeholder={'事务的四大特性是？|单选题|简单|原子性|一致性|隔离性|持久性|D|ACID 中的 D 指 Durability\n简述事务隔离级别|简答题|中等|||||读未提交、读已提交、可重复读、串行化|每个级别 1 分'}
        />
      </Modal>
    </div>
  )
}
