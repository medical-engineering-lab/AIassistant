import { useEffect, useState } from 'react'
import {
  Card,
  Select,
  Input,
  Button,
  Table,
  Tag,
  Modal,
  Form,
  InputNumber,
  Popconfirm,
  message,
  Space,
  Typography,
  Drawer,
  Grid,
  Dropdown,
} from 'antd'
import {
  PlusOutlined,
  DeleteOutlined,
  SearchOutlined,
  EyeOutlined,
  DownloadOutlined,
  PlusSquareOutlined,
  MinusSquareOutlined,
} from '@ant-design/icons'
import { api } from '../lib/api'
import { exportExcel, exportWord, exportPdf } from '../utils/export'
import {
  Course,
  Chapter,
  KnowledgePoint,
  Question,
  QuestionType,
  Difficulty,
  DIFFICULTY_LABEL,
  QUESTION_TYPE_LABEL,
  DEFAULT_SCORE,
} from '../types'
import { useI18n } from '../i18n'
import { useResponsive, byDevice } from '../lib/useResponsive'

const OBJECTIVE: QuestionType[] = ['single', 'multiple', 'judge']

export default function QuestionBank() {
  const { t } = useI18n()
  const { isMobile, isTablet, device } = useResponsive()
  const SOURCE_LABEL: Record<string, string> = {
    import: t('导入'),
    manual: t('手动'),
    ai: t('AI 生成'),
  }
  const [courses, setCourses] = useState<Course[]>([])
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [kps, setKps] = useState<KnowledgePoint[]>([])
  const [filterCourse, setFilterCourse] = useState<number | null>(null)
  const [filterChapter, setFilterChapter] = useState<number | null>(null)
  const [filterKp, setFilterKp] = useState<number | null>(null)
  const [filterType, setFilterType] = useState<QuestionType | ''>('')
  const [filterDiff, setFilterDiff] = useState<Difficulty | ''>('')
  const [filterSource, setFilterSource] = useState<string>('')
  const [keyword, setKeyword] = useState('')
  const [data, setData] = useState<Question[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [selected, setSelected] = useState<number[]>([])
  // 题目是否全部展开（显示选项 / 答案 / 解析），默认展开
  const [expandAll, setExpandAll] = useState(true)

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Question | null>(null)
  const [form] = Form.useForm()
  const [mCourse, setMCourse] = useState<number | null>(null)
  const [mChapters, setMChapters] = useState<Chapter[]>([])
  const [mKps, setMKps] = useState<KnowledgePoint[]>([])
  const [type, setType] = useState<QuestionType>('single')
  const [optList, setOptList] = useState<string[]>(['', ''])

  const [detail, setDetail] = useState<Question | null>(null)

  const loadCourses = async () => {
    const { data } = await api.get('/courses')
    const list: Course[] = data.courses || []
    setCourses(list)
    if (!list.length) return
    // 默认进入：第一门课程的第一章
    const firstCourse = list[0]
    setFilterCourse(firstCourse.id)
    const [{ data: chData }, { data: kpData }] = await Promise.all([
      api.get(`/courses/${firstCourse.id}/chapters`),
      api.get(`/knowledge?courseId=${firstCourse.id}`),
    ])
    const chList: Chapter[] = chData.chapters || []
    setChapters(chList)
    setKps(kpData.knowledgePoints || [])
    if (chList.length) setFilterChapter(chList[0].id)
  }

  const buildParams = (p: number, size: number) => {
    const qs = new URLSearchParams()
    if (filterCourse) qs.set('courseId', String(filterCourse))
    if (filterChapter) qs.set('chapterId', String(filterChapter))
    if (filterKp) qs.set('knowledgePointId', String(filterKp))
    if (filterType) qs.set('type', filterType)
    if (filterDiff) qs.set('difficulty', filterDiff)
    if (filterSource) qs.set('source', filterSource)
    if (keyword) qs.set('keyword', keyword)
    qs.set('page', String(p))
    qs.set('pageSize', String(size))
    return qs
  }

  const loadData = (p = page, size = pageSize) => {
    api.get(`/questions?${buildParams(p, size).toString()}`).then((r) => {
      setData(r.data.questions)
      setTotal(r.data.total)
    })
  }

  useEffect(() => {
    loadCourses()
  }, [])
  useEffect(() => {
    loadData(1)
    setPage(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterCourse, filterChapter, filterKp, filterType, filterDiff, filterSource])

  // 删除题目等导致总数减少时，当前页可能越界（后端返回空、分页停在无效页），自动退回最后一页
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  useEffect(() => {
    if (total > 0 && page > totalPages) {
      setPage(totalPages)
      loadData(totalPages)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total, pageSize, page])

  const loadChapters = (courseId: number, setFn: (c: Chapter[]) => void) =>
    api.get(`/courses/${courseId}/chapters`).then((r) => setFn(r.data.chapters))
  const loadKps = (courseId: number, setFn: (k: KnowledgePoint[]) => void) =>
    api.get(`/knowledge?courseId=${courseId}`).then((r) => setFn(r.data.knowledgePoints))

  const openAdd = () => {
    setEditing(null)
    setMCourse(filterCourse)
    setMChapters(chapters)
    setMKps(kps)
    setType('single')
    setOptList(['', ''])
    form.resetFields()
    form.setFieldsValue({
      type: 'single',
      difficulty: 'medium',
      score: DEFAULT_SCORE.single,
      course_id: filterCourse || undefined,
      chapter_id: filterChapter || undefined,
      knowledge_point_id: filterKp || undefined,
    })
    setModalOpen(true)
  }

  const openEdit = (q: Question) => {
    setEditing(q)
    setMCourse(q.course_id)
    if (q.course_id) {
      loadChapters(q.course_id, setMChapters)
      loadKps(q.course_id, setMKps)
    }
    setType(q.type)
    setOptList(q.options && q.options.length ? q.options : ['', ''])
    form.setFieldsValue({ ...q, options: undefined })
    setModalOpen(true)
  }

  const save = async () => {
    const v = await form.validateFields()
    if (OBJECTIVE.includes(v.type) && !optList.filter(Boolean).length) {
      return message.warning(t('请填写选项'))
    }
    const payload = {
      ...v,
      courseId: v.course_id || mCourse,
      chapterId: v.chapter_id || null,
      knowledgePointId: v.knowledge_point_id || null,
      options: OBJECTIVE.includes(v.type) ? optList.map((s) => s.trim()).filter(Boolean) : null,
    }
    delete (payload as any).course_id
    delete (payload as any).chapter_id
    delete (payload as any).knowledge_point_id
    try {
      if (editing) {
        await api.put(`/questions/${editing.id}`, payload)
        message.success(t('已更新'))
      } else {
        await api.post('/questions', payload)
        message.success(t('已添加'))
      }
      setModalOpen(false)
      loadData()
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('保存失败'))
    }
  }

  const del = async (id: number) => {
    await api.delete(`/questions/${id}`)
    message.success(t('已删除'))
    loadData()
  }
  const bulkDel = async () => {
    await api.post('/questions/bulk-delete', { ids: selected })
    message.success(`${t('已删除')} ${selected.length} ${t('题')}`)
    setSelected([])
    loadData()
  }

  /** 拉取当前筛选条件下的全部题目（用于导出），上限 3000 条 */
  const fetchAllFiltered = async (): Promise<Question[]> => {
    const out: Question[] = []
    let p = 1
    const size = 200
    while (out.length < 3000) {
      const { data } = await api.get(`/questions?${buildParams(p, size).toString()}`)
      out.push(...(data.questions || []))
      if (!data.questions?.length || out.length >= data.total) break
      p += 1
    }
    return out
  }

  const [exporting, setExporting] = useState(false)
  const doExport = async (kind: 'excel' | 'word' | 'pdf') => {
    if (exporting) return
    setExporting(true)
    try {
      const all = await fetchAllFiltered()
      const list = selected.length ? all.filter((q) => selected.includes(q.id)) : all
      if (!list.length) {
        message.warning(t('没有可导出的题目'))
        return
      }
      const courseName = courses.find((c) => c.id === filterCourse)?.name || '题库'
      const chapterName = chapters.find((c) => c.id === filterChapter)?.title || ''
      const fileBase = `${courseName}${chapterName ? '-' + chapterName : ''}-${list.length}${t('题')}`
      if (kind === 'excel') exportExcel(list, fileBase)
      else if (kind === 'word') await exportWord(list, fileBase)
      else await exportPdf(list, fileBase)
      message.success(`${t('已导出')} ${list.length} ${t('题')}`)
    } catch (e: any) {
      message.error(e?.message || t('导出失败'))
    } finally {
      setExporting(false)
    }
  }

  const columns = [
    {
      title: t('编号'),
      key: 'no',
      width: 70,
      align: 'center' as const,
      render: (_: any, __: Question, index: number) => (safePage - 1) * pageSize + index + 1,
    },
    {
      title: t('题干'),
      dataIndex: 'question',
      render: (val: string, r: Question) => (
        <div>
          <div className="qb-question-text">{val}</div>
          {expandAll && (
            <div style={{ marginTop: 6 }}>
              {r.options && r.options.length ? (
                r.options.map((o, i) => (
                  <div key={i} style={{ fontSize: 12, color: '#444' }}>
                    {o}
                  </div>
                ))
              ) : (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {t('（主观题）')}
                </Typography.Text>
              )}
              <div style={{ marginTop: 4 }}>
                <Typography.Text type="secondary">{t('答案：')}</Typography.Text>
                <span className="qb-question-text">{r.answer || '—'}</span>
              </div>
              <div>
                <Typography.Text type="secondary">{t('解析 / 采分点：')}</Typography.Text>
                <span className="qb-question-text">{r.analysis || '—'}</span>
              </div>
            </div>
          )}
        </div>
      ),
    },
    {
      title: t('课程 / 知识点'),
      key: 'course',
      width: 180,
      render: (_: any, r: Question) => (
        <span style={{ fontSize: 12 }}>
          <div>{r.course_name || '-'}</div>
          <div style={{ color: '#999' }}>{r.kp_name || t('未绑定')}</div>
        </span>
      ),
    },
    {
      title: t('题型'),
      dataIndex: 'type',
      width: 90,
      render: (val: QuestionType) => t(QUESTION_TYPE_LABEL[val]),
    },
    {
      title: t('难度'),
      dataIndex: 'difficulty',
      width: 80,
      render: (val: Difficulty) => (
        <Tag color={val === 'easy' ? 'green' : val === 'medium' ? 'gold' : 'red'}>
          {t(DIFFICULTY_LABEL[val])}
        </Tag>
      ),
    },
    {
      title: t('操作'),
      width: 170,
      fixed: 'right' as const,
      render: (_: any, r: Question) => (
        <Space size={4}>
          <Button size="small" icon={<EyeOutlined />} onClick={() => setDetail(r)}>
            {t('查看')}
          </Button>
          <Button size="small" onClick={() => openEdit(r)}>
            {t('编辑')}
          </Button>
          <Popconfirm title={t('确认删除？')} onConfirm={() => del(r.id)}>
            <Button size="small" danger>
              {t('删除')}
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ]

  return (
    <div>
      <Card className="stat-card">
        <Space wrap className="qb-toolbar" style={{ marginBottom: 12 }}>
          <Select
            style={{ width: 170 }}
            placeholder={t('课程')}
            allowClear
            value={filterCourse || undefined}
            onChange={(v) => {
              setFilterCourse(v ?? null)
              setFilterChapter(null)
              setFilterKp(null)
              setChapters([])
              setKps([])
              if (v) {
                loadChapters(v, setChapters)
                loadKps(v, setKps)
              }
            }}
            options={courses.map((c) => ({ value: c.id, label: c.name }))}
          />
          <Select
            style={{ width: 150 }}
            placeholder={t('章节')}
            allowClear
            value={filterChapter || undefined}
            onChange={(v) => setFilterChapter(v ?? null)}
            options={chapters.map((c) => ({ value: c.id, label: c.title }))}
          />
          <Select
            style={{ width: 150 }}
            placeholder={t('知识点')}
            allowClear
            showSearch
            optionFilterProp="label"
            value={filterKp || undefined}
            onChange={(v) => setFilterKp(v ?? null)}
            options={kps.map((k) => ({ value: k.id, label: k.name }))}
          />
          <Select
            style={{ width: 120 }}
            placeholder={t('题型')}
            allowClear
            value={filterType || undefined}
            onChange={(v) => setFilterType(v ?? '')}
            options={(Object.keys(QUESTION_TYPE_LABEL) as QuestionType[]).map((k) => ({
              value: k,
              label: t(QUESTION_TYPE_LABEL[k]),
            }))}
          />
          <Select
            style={{ width: 110 }}
            placeholder={t('难度')}
            allowClear
            value={filterDiff || undefined}
            onChange={(v) => setFilterDiff(v ?? '')}
            options={(Object.keys(DIFFICULTY_LABEL) as Difficulty[]).map((d) => ({
              value: d,
              label: t(DIFFICULTY_LABEL[d]),
            }))}
          />
          <Select
            style={{ width: 120 }}
            placeholder={t('来源')}
            allowClear
            value={filterSource || undefined}
            onChange={(v) => setFilterSource(v ?? '')}
            options={[
              { value: 'import', label: t('导入') },
              { value: 'manual', label: t('手动') },
              { value: 'ai', label: t('AI 生成') },
            ]}
          />
          <Input
            style={{ width: 170 }}
            placeholder={t('关键词')}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onPressEnter={() => loadData(1)}
          />
          <Button icon={<SearchOutlined />} onClick={() => loadData(1)}>
            {t('查询')}
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={openAdd}>
            {t('新增题目')}
          </Button>
          <Popconfirm
            title={`${t('确认删除选中的 {n} 题？', { n: selected.length })}`}
            onConfirm={bulkDel}
            disabled={!selected.length}
          >
            <Button icon={<DeleteOutlined />} danger disabled={!selected.length}>
              {t('批量删除')}
            </Button>
          </Popconfirm>
          <Dropdown
            menu={{
              onClick: ({ key }) => doExport(key as 'excel' | 'word' | 'pdf'),
              items: [
                { key: 'excel', label: t('导出 Excel（.xlsx）') },
                { key: 'word', label: t('导出 Word（.docx）') },
                { key: 'pdf', label: t('导出 PDF（.pdf）') },
              ],
            }}
          >
            <Button icon={<DownloadOutlined />} loading={exporting}>
              {t('批量导出')}
              {selected.length
                ? `（${t('选中')} ${selected.length} ${t('题')}）`
                : `（${t('当前筛选')}）`}
            </Button>
          </Dropdown>
          <Space>
            <Button
              id="expandAllBtn"
              size="small"
              type={expandAll ? 'primary' : 'default'}
              icon={<PlusSquareOutlined />}
              onClick={() => setExpandAll(true)}
            >
              {t('全部展开')}
            </Button>
            <Button
              id="collapseAllBtn"
              size="small"
              type={expandAll ? 'default' : 'primary'}
              icon={<MinusSquareOutlined />}
              onClick={() => setExpandAll(false)}
            >
              {t('全部隐藏')}
            </Button>
          </Space>
        </Space>

        <Table
          rowKey="id"
          dataSource={data}
          columns={columns}
          scroll={{ x: 1080 }}
          rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys as number[]) }}
          pagination={{
            current: safePage,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50, 100],
            showTotal: (n) =>
              `${t('共')} ${n} ${t('题')}${n > 0 ? `，${t('第 {n} / {m} 页', { n: safePage, m: totalPages })}` : ''}`,
            onChange: (p, s) => {
              // 改每页条数时回到第 1 页，避免与新页长不匹配；只翻页时按页码加载
              if (s !== pageSize) {
                setPageSize(s)
                setPage(1)
                loadData(1, s)
              } else {
                setPage(p)
                loadData(p, s)
              }
            },
          }}
        />
      </Card>

      <Modal
        title={editing ? t('编辑题目') : t('新增题目')}
        open={modalOpen}
        onOk={save}
        width={byDevice(device, '100%', 578, 680)}
        onCancel={() => setModalOpen(false)}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Space wrap>
            <Form.Item name="course_id" label={t('课程')} rules={[{ required: true }]} style={{ width: 200 }}>
              <Select
                placeholder={t('选择课程')}
                onChange={(v) => {
                  setMCourse(v)
                  loadChapters(v, setMChapters)
                  loadKps(v, setMKps)
                }}
                options={courses.map((c) => ({ value: c.id, label: c.name }))}
              />
            </Form.Item>
            <Form.Item name="chapter_id" label={t('章节')} style={{ width: 180 }}>
              <Select allowClear options={mChapters.map((c) => ({ value: c.id, label: c.title }))} />
            </Form.Item>
            <Form.Item name="knowledge_point_id" label={t('知识点')} style={{ width: 180 }}>
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                options={mKps.map((k) => ({ value: k.id, label: k.name }))}
              />
            </Form.Item>
          </Space>
          <Space wrap>
            <Form.Item name="type" label={t('题型')} rules={[{ required: true }]} style={{ width: 160 }}>
              <Select
                onChange={(v) => {
                  setType(v)
                  if (v === 'judge') setOptList(['A. 正确', 'B. 错误'])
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
            <Form.Item name="ability" label={t('考查能力')} style={{ width: 140 }}>
              <Select
                allowClear
                options={['记忆', '分析', '应用'].map((a) => ({ value: a, label: t(a) }))}
              />
            </Form.Item>
          </Space>
          <Form.Item name="question" label={t('题干')} rules={[{ required: true }]}>
            <Input.TextArea rows={3} />
          </Form.Item>

          {OBJECTIVE.includes(type) && (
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

      <Drawer
        title={t('题目详情')}
        width={byDevice(device, '100%', 442, 520)}
        open={!!detail}
        onClose={() => setDetail(null)}
      >
        {detail && (
          <div>
            <Space style={{ marginBottom: 12 }}>
              <Tag color="blue">{t(QUESTION_TYPE_LABEL[detail.type])}</Tag>
              <Tag color={detail.difficulty === 'easy' ? 'green' : detail.difficulty === 'medium' ? 'gold' : 'red'}>
                {t(DIFFICULTY_LABEL[detail.difficulty])}
              </Tag>
              <Tag>{detail.score} {t('分')}</Tag>
              <Tag>{SOURCE_LABEL[detail.source || 'manual']}</Tag>
            </Space>
            <Typography.Paragraph className="qb-question-text" strong>
              {detail.question}
            </Typography.Paragraph>
            {detail.options?.map((o, i) => (
              <div key={i} style={{ marginBottom: 4 }}>
                {o}
              </div>
            ))}
            <Typography.Paragraph style={{ marginTop: 16 }}>
              <Typography.Text type="secondary">{t('答案：')}</Typography.Text>
              <span className="qb-question-text">{detail.answer}</span>
            </Typography.Paragraph>
            <Typography.Paragraph>
              <Typography.Text type="secondary">{t('解析 / 采分点：')}</Typography.Text>
              <div className="qb-question-text">{detail.analysis || '—'}</div>
            </Typography.Paragraph>
            <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
              {detail.course_name || '-'} / {detail.chapter_title || t('未分章节')} /{' '}
              {detail.kp_name || t('未绑定知识点')}
            </Typography.Paragraph>
          </div>
        )}
      </Drawer>
    </div>
  )
}
