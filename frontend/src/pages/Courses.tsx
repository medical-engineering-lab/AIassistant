import { useEffect, useMemo, useState, Suspense, lazy } from 'react'
import {
  Card,
  Select,
  Button,
  Table,
  Tag,
  Modal,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  message,
  Space,
  Typography,
  Empty,
  Drawer,
  Collapse,
  Pagination,
  Spin,
} from 'antd'
import { PlusOutlined, AppstoreOutlined, EyeOutlined } from '@ant-design/icons'
import { api } from '../lib/api'
import { Course, Chapter, KnowledgePoint, MasterLevel, Question, QuestionType, Difficulty, QUESTION_TYPE_LABEL, DIFFICULTY_LABEL } from '../types'
import { useI18n } from '../i18n'
import type { GraphKp } from '../components/KnowledgeGraph3D'

/** three.js 体积较大，按需加载，避免拖慢首屏 */
const KnowledgeGraph3D = lazy(() => import('../components/KnowledgeGraph3D'))

const { Panel } = Collapse

export default function Courses() {
  const { t } = useI18n()
  const [courses, setCourses] = useState<Course[]>([])
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [kps, setKps] = useState<KnowledgePoint[]>([])
  const [courseId, setCourseId] = useState<number | null>(null)
  const [chapterFilter, setChapterFilter] = useState<number | 'all'>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const [courseModal, setCourseModal] = useState(false)
  const [chapterModal, setChapterModal] = useState(false)
  const [kpModal, setKpModal] = useState(false)
  const [batchModal, setBatchModal] = useState(false)
  /** 知识图谱（3D）面板：是否展开、是否全屏 */
  const [graphOpen, setGraphOpen] = useState(true)
  const [graphFull, setGraphFull] = useState(false)
  const [editingKp, setEditingKp] = useState<KnowledgePoint | null>(null)
  const [courseForm] = Form.useForm()
  const [chapterForm] = Form.useForm()
  const [kpForm] = Form.useForm()
  const [batchForm] = Form.useForm()

  const [preview, setPreview] = useState<{
    open: boolean
    kp: KnowledgePoint | null
    questions: Question[]
    total: number
    loading: boolean
  }>({ open: false, kp: null, questions: [], total: 0, loading: false })

  const showPreview = async (kp: KnowledgePoint) => {
    setPreview((p) => ({ ...p, open: true, kp, loading: true }))
    try {
      const { data } = await api.get(`/questions?knowledgePointId=${kp.id}&pageSize=200`)
      setPreview((p) => ({ ...p, questions: data.questions, total: data.total, loading: false }))
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('加载题目失败'))
      setPreview((p) => ({ ...p, loading: false }))
    }
  }

  const loadCourses = () => {
    api.get('/courses').then((r) => {
      setCourses(r.data.courses)
      if (!courseId && r.data.courses.length) {
        selectCourse(r.data.courses[0].id)
      } else if (courseId) {
        selectCourse(courseId)
      }
    })
  }

  const selectCourse = (id: number) => {
    setCourseId(id)
    setChapterFilter('all')
    api.get(`/courses/${id}/chapters`).then((r) => setChapters(r.data.chapters))
    api.get(`/knowledge?courseId=${id}`).then((r) => setKps(r.data.knowledgePoints))
  }

  useEffect(loadCourses, [])

  const filteredKps = useMemo(
    () => (chapterFilter === 'all' ? kps : kps.filter((k) => k.chapter_id === chapterFilter)),
    [kps, chapterFilter],
  )

  // 分页由本页自管理：每页条数控件固定在左下角，翻页控件固定在右下角。
  // 数据条数变化（新增/删除/筛选）后当前页可能超出总页数，这里统一收敛，避免出现空白页
  const totalPages = Math.max(1, Math.ceil(filteredKps.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const pagedKps = useMemo(
    () => filteredKps.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredKps, safePage, pageSize],
  )

  useEffect(() => {
    setPage(1)
  }, [chapterFilter, courseId, pageSize])

  useEffect(() => {
    if (page !== safePage) setPage(safePage)
  }, [page, safePage])

  const saveCourse = async () => {
    const v = await courseForm.validateFields()
    await api.post('/courses', v)
    message.success(t('课程已创建'))
    setCourseModal(false)
    courseForm.resetFields()
    loadCourses()
  }
  const saveChapter = async () => {
    const v = await chapterForm.validateFields()
    await api.post(`/courses/${courseId}/chapters`, v)
    message.success(t('章节已创建'))
    setChapterModal(false)
    chapterForm.resetFields()
    selectCourse(courseId!)
  }
  const saveKp = async () => {
    const v = await kpForm.validateFields()
    if (editingKp) {
      await api.put(`/knowledge/${editingKp.id}`, v)
      message.success(t('已更新'))
    } else {
      await api.post('/knowledge', { courseId, ...v })
      message.success(t('知识点已添加'))
    }
    setKpModal(false)
    setEditingKp(null)
    kpForm.resetFields()
    selectCourse(courseId!)
  }
  const saveBatch = async () => {
    const v = await batchForm.validateFields()
    const lines = v.text.split('\n').map((s: string) => s.trim()).filter(Boolean)
    if (!lines.length) return message.warning(t('请输入知识点'))
    await api.post('/knowledge/batch', {
      items: lines.map((name: string) => ({ courseId, chapterId: v.chapterId || null, name, master_level: v.master_level })),
    })
    message.success(`${t('已批量导入')} ${lines.length} ${t('个知识点')}`)
    setBatchModal(false)
    batchForm.resetFields()
    selectCourse(courseId!)
  }
  const delKp = async (id: number) => {
    await api.delete(`/knowledge/${id}`)
    message.success(t('已删除'))
    selectCourse(courseId!)
  }

  /** 图谱用的知识点（字段精简，避免 three 场景被无关字段触发重建） */
  const graphKps = useMemo<GraphKp[]>(
    () =>
      kps.map((k) => ({
        id: k.id,
        name: k.name,
        chapter_id: k.chapter_id,
        questionCount: k.questionCount,
        master_level: k.master_level,
      })),
    [kps],
  )
  const currentCourseName = courses.find((c) => c.id === courseId)?.name || ''
  const pickFromGraph = (gkp: GraphKp) => {
    const full = kps.find((k) => k.id === gkp.id)
    if (full) showPreview(full)
  }
  const graphBody = (h: number) => (
    <Suspense
      fallback={
        <div style={{ height: h, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Spin tip={t('正在加载三维图谱…')} />
        </div>
      }
    >
      <KnowledgeGraph3D
        courseName={currentCourseName}
        chapters={chapters}
        kps={graphKps}
        height={h}
        onPick={pickFromGraph}
      />
    </Suspense>
  )

  return (
    <div>
      <Card
        className="stat-card"
        title={t('知识图谱（3D）')}
        style={{ marginBottom: 16 }}
        extra={
          <Space size={4}>
            <Button id="kgFullBtn" size="small" disabled={!courseId} onClick={() => setGraphFull(true)}>
              {t('全屏查看')}
            </Button>
            <Button size="small" type="text" onClick={() => setGraphOpen((v) => !v)}>
              {graphOpen ? t('收起') : t('展开')}
            </Button>
          </Space>
        }
      >
        {graphOpen && courseId ? (
          graphBody(380)
        ) : (
          <Typography.Text type="secondary">{t('请先选择课程')}</Typography.Text>
        )}
      </Card>
      <Modal
        title={`${t('知识图谱（3D）')} — ${currentCourseName}`}
        open={graphFull}
        footer={null}
        width="88%"
        style={{ top: 24 }}
        onCancel={() => setGraphFull(false)}
      >
        {courseId ? graphBody(560) : null}
      </Modal>

      <Card className="stat-card">
        <Space wrap className="qb-toolbar" style={{ marginBottom: 12 }}>
          <Select
            style={{ width: 240 }}
            placeholder={t('选择课程')}
            value={courseId || undefined}
            onChange={selectCourse}
            options={courses.map((c) => ({ value: c.id, label: `${c.name}（${c.kpCount}${t('知识点')}）` }))}
          />
          <Button icon={<PlusOutlined />} onClick={() => setCourseModal(true)}>
            {t('新建课程')}
          </Button>
          <Button icon={<PlusOutlined />} disabled={!courseId} onClick={() => setChapterModal(true)}>
            {t('新建章节')}
          </Button>
          <Button type="primary" icon={<PlusOutlined />} disabled={!courseId} onClick={() => { setEditingKp(null); setKpModal(true) }}>
            {t('新增知识点')}
          </Button>
          <Button icon={<AppstoreOutlined />} disabled={!courseId} onClick={() => setBatchModal(true)}>
            {t('批量导入')}
          </Button>
        </Space>

        <Space wrap style={{ marginBottom: 12 }}>
          <Tag.CheckableTag checked={chapterFilter === 'all'} onChange={() => setChapterFilter('all')}>
            {t('全部知识点')} ({kps.length})
          </Tag.CheckableTag>
          {chapters.map((ch) => (
            <Tag.CheckableTag
              key={ch.id}
              checked={chapterFilter === ch.id}
              onChange={() => setChapterFilter(ch.id)}
            >
              {ch.title} ({ch.kpCount})
            </Tag.CheckableTag>
          ))}
        </Space>

        <Table
          rowKey="id"
          dataSource={pagedKps}
          pagination={false}
          scroll={{ x: 900 }}
          locale={{ emptyText: <Empty description={t('请先添加知识点')} /> }}
          columns={[
            {
              title: t('编号'),
              key: 'no',
              width: 70,
              align: 'center' as const,
              render: (_: any, __: KnowledgePoint, index: number) => (safePage - 1) * pageSize + index + 1,
            },
            { title: t('所属章节'), dataIndex: 'chapter_title', width: 220, render: (val: string) => val || <span style={{ color: '#bbb' }}>{t('未分配')}</span> },
            { title: t('知识点'), dataIndex: 'name', width: 220 },
            {
              title: t('掌握程度'),
              dataIndex: 'master_level',
              width: 90,
              render: (val: MasterLevel) => <Tag color={val === '掌握' ? 'green' : 'default'}>{t(val)}</Tag>,
            },
            { title: t('已出题'), dataIndex: 'questionCount', width: 80 },
            {
              title: t('操作'),
              width: 200,
              fixed: 'right' as const,
              render: (_: any, r: KnowledgePoint) => (
                <Space size={4}>
                  <Button size="small" icon={<EyeOutlined />} onClick={() => showPreview(r)}>
                    {t('预览题目')}
                  </Button>
                  <Button
                    size="small"
                    onClick={() => {
                      setEditingKp(r)
                      kpForm.setFieldsValue(r)
                      setKpModal(true)
                    }}
                  >
                    {t('编辑')}
                  </Button>
                  <Popconfirm title={t('确认删除该知识点？')} onConfirm={() => delKp(r.id)}>
                    <Button size="small" danger>
                      {t('删除')}
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />

        <div
          className="qb-table-footer"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            marginTop: 12,
          }}
        >
          <Space size={6} wrap>
            <span>{t('每页')}</span>
            <Select
              size="small"
              style={{ width: 88 }}
              value={pageSize}
              onChange={(v) => setPageSize(v)}
              options={[8, 10, 20, 50, 100].map((n) => ({ value: n, label: `${n} ${t('条')}` }))}
            />
            <Typography.Text type="secondary">
              {t('共')} {filteredKps.length} {t('个知识点')}
              {filteredKps.length > 0 ? `，${t('第 {n} / {m} 页', { n: safePage, m: totalPages })}` : ''}
            </Typography.Text>
          </Space>
          <Pagination
            current={safePage}
            pageSize={pageSize}
            total={filteredKps.length}
            showSizeChanger={false}
            onChange={(p) => setPage(p)}
          />
        </div>
      </Card>

      <Modal title={t('新建课程')} open={courseModal} onOk={saveCourse} onCancel={() => setCourseModal(false)}>
        <Form form={courseForm} layout="vertical">
          <Form.Item name="name" label={t('课程名称')} rules={[{ required: true }]}>
            <Input placeholder={t('如：数据库系统概论')} />
          </Form.Item>
          <Form.Item name="description" label={t('课程描述')}>
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal title={t('新建章节')} open={chapterModal} onOk={saveChapter} onCancel={() => setChapterModal(false)}>
        <Form form={chapterForm} layout="vertical">
          <Form.Item name="title" label={t('章节标题')} rules={[{ required: true }]}>
            <Input placeholder={t('如：第3章 事务与并发')} />
          </Form.Item>
          <Form.Item name="order_no" label={t('排序')} initialValue={chapters.length + 1}>
            <InputNumber min={1} />
          </Form.Item>
          <Form.Item name="hours" label={t('学时')} initialValue={0}>
            <InputNumber min={0} max={200} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={editingKp ? t('编辑知识点') : t('新增知识点')}
        open={kpModal}
        onOk={saveKp}
        onCancel={() => { setKpModal(false); setEditingKp(null) }}
      >
        <Form form={kpForm} layout="vertical">
          <Form.Item name="name" label={t('知识点名称')} rules={[{ required: true }]}>
            <Input placeholder={t('如：事务ACID')} />
          </Form.Item>
          <Form.Item name="chapter_id" label={t('所属章节')}>
            <Select allowClear placeholder={t('可选')} options={chapters.map((c) => ({ value: c.id, label: c.title }))} />
          </Form.Item>
          <Form.Item name="master_level" label={t('掌握程度')} initialValue="掌握">
            <Select options={[{ value: '掌握', label: t('掌握') }, { value: '了解', label: t('了解') }]} />
          </Form.Item>
          <Form.Item name="learning_objective" label={t('学习目标')}>
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="description" label={t('描述')}>
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal title={t('批量导入知识点')} open={batchModal} onOk={saveBatch} onCancel={() => setBatchModal(false)}>
        <Form form={batchForm} layout="vertical">
          <Form.Item name="chapter_id" label={t('分配到章节')}>
            <Select allowClear placeholder={t('可选')} options={chapters.map((c) => ({ value: c.id, label: c.title }))} />
          </Form.Item>
          <Form.Item name="master_level" label={t('默认掌握程度')} initialValue="了解">
            <Select options={[{ value: '掌握', label: t('掌握') }, { value: '了解', label: t('了解') }]} />
          </Form.Item>
          <Form.Item name="text" label={t('知识点（每行一个）')} rules={[{ required: true }]}>
            <Input.TextArea rows={8} placeholder={'事务ACID\n隔离级别\n并发控制'} />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title={preview.kp ? `${preview.kp.name} · ${t('相关题目')} (${preview.total})` : t('知识点题目预览')}
        width={680}
        open={preview.open}
        onClose={() => setPreview((p) => ({ ...p, open: false }))}
      >
        {preview.loading ? (
          <Typography.Text type="secondary">{t('正在加载题目...')}</Typography.Text>
        ) : preview.questions.length === 0 ? (
          <Empty description={t('该知识点下暂无题目')} />
        ) : (
          <>
            {preview.total > preview.questions.length && (
              <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
                {t('当前仅展示前 {n} 道，共 {m} 道。', { n: preview.questions.length, m: preview.total })}
              </Typography.Paragraph>
            )}
            <Collapse defaultActiveKey={preview.questions[0]?.id}>
              {preview.questions.map((q) => (
                <Panel
                  key={q.id}
                  header={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <Tag>{t(QUESTION_TYPE_LABEL[q.type as QuestionType])}</Tag>
                      <Tag color={q.difficulty === 'easy' ? 'green' : q.difficulty === 'medium' ? 'gold' : 'red'}>
                        {t(DIFFICULTY_LABEL[q.difficulty as Difficulty])}
                      </Tag>
                      <span>{q.question}</span>
                    </div>
                  }
                >
                  <div style={{ fontSize: 13, color: '#555' }}>
                    {q.options?.map((opt: string, i: number) => (
                      <div key={i} style={{ marginBottom: 4 }}>{opt}</div>
                    ))}
                    <div style={{ marginTop: 8 }}>
                      <Typography.Text type="secondary">{t('答案：')}</Typography.Text>
                      <span className="qb-question-text">{q.answer || '—'}</span>
                    </div>
                    <div style={{ marginTop: 4 }}>
                      <Typography.Text type="secondary">{t('解析 / 采分点：')}</Typography.Text>
                      <div className="qb-question-text">{q.analysis || '—'}</div>
                    </div>
                    <div style={{ marginTop: 4 }}>
                      <Typography.Text type="secondary">{t('分值')}：{q.score} {t('分')}</Typography.Text>
                    </div>
                  </div>
                </Panel>
              ))}
            </Collapse>
          </>
        )}
      </Drawer>
    </div>
  )
}
