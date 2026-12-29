import { useEffect, useMemo, useState } from 'react'
import { Card, Row, Col, Empty, Spin, Table, Tag, Select, Space, InputNumber, Typography, Descriptions, Divider, message } from 'antd'

interface CourseInfo {
  id: number | null
  name: string
  hasSchedule: boolean
  theoryHours: number
  experimentHours: number
  totalHours: number
  lessons: number
  theoryLessons: number
  experimentLessons: number
  matchedName: string | null
  chapterCount?: number
  kpCount?: number
  questionCount?: number
}

interface HoursRow {
  course: string
  theoryHours: number
  experimentHours: number
  totalHours: number
  lessons: number
  theoryLessons: number
  experimentLessons: number
}
import { api } from '../lib/api'
import { useI18n } from '../i18n'

/** 试题统计里的难度类别：容易 / 中等 / 难 */
const DIFF_STAT_LABEL: Record<string, string> = { easy: '容易', medium: '中等', hard: '难' }

interface PaperBrief {
  id: number
  name: string
  courseId: number | null
  questionCount?: number
  totalScore?: number
}

interface Stats {
  paper: PaperBrief
  course: CourseInfo
  hoursByCourse: HoursRow[]
  hoursTotal: { theoryHours: number; experimentHours: number; totalHours: number; lessons: number }
  questionCount: number
  totalScore: number
  byType: { type: string; typeLabel: string; count: number; score: number; scoreText: string; total: number }[]
  byMastery: { level: string; count: number; score: number; ratio: number }[]
  byDifficulty: { difficulty: string; count: number; score: number; ratio: number }[]
  byChapter: {
    chapterId: number | null
    chapter: string
    hours: number
    masterScore: number
    understandScore: number
    count: number
  }[]
}

export default function Statistics() {
  const { t } = useI18n()
  const [papers, setPapers] = useState<PaperBrief[]>([])
  const [paperId, setPaperId] = useState<number | null>(null)
  const [stats, setStats] = useState<Stats | null>(null)
  const [loading, setLoading] = useState(false)
  const [savingHours, setSavingHours] = useState<number | null>(null)

  useEffect(() => {
    api.get('/exam').then((r) => {
      const list: PaperBrief[] = r.data.papers || []
      setPapers(list)
      if (list.length) setPaperId(list[0].id)
    })
  }, [])

  useEffect(() => {
    if (!paperId) {
      setStats(null)
      return
    }
    setLoading(true)
    api
      .get(`/exam/${paperId}/stats`)
      .then((r) => setStats(r.data))
      .catch(() => setStats(null))
      .finally(() => setLoading(false))
  }, [paperId])

  /** 修改章节学时（考核内容表内直接编辑） */
  const saveHours = async (chapterId: number, hours: number) => {
    setSavingHours(chapterId)
    try {
      await api.put(`/courses/chapters/${chapterId}`, { hours })
      setStats((s) =>
        s
          ? { ...s, byChapter: s.byChapter.map((c) => (c.chapterId === chapterId ? { ...c, hours } : c)) }
          : s,
      )
      message.success(t('学时已保存'))
    } catch (e: any) {
      message.error(e.response?.data?.detail || t('保存失败'))
    } finally {
      setSavingHours(null)
    }
  }

  /** 该课程是否在课表里有学时数据 */
  const hasHours = !!stats?.course?.matchedName

  const typeSummary = useMemo(() => {
    if (!stats) return null
    return {
      count: stats.byType.reduce((a, b) => a + b.count, 0),
      total: stats.byType.reduce((a, b) => a + b.total, 0),
    }
  }, [stats])

  return (
    <div>
      <Card className="stat-card" style={{ marginBottom: 16 }}>
        <Space wrap>
          <span>{t('选择试卷')}</span>
          <Select
            id="statsPaperSelect"
            style={{ width: 320 }}
            placeholder={t('选择试卷')}
            value={paperId ?? undefined}
            onChange={(v) => setPaperId(v ?? null)}
            showSearch
            optionFilterProp="label"
            options={papers.map((p) => ({ value: p.id, label: p.name }))}
          />
          {stats && (
            <Typography.Text type="secondary">
              {t('共')} {stats.questionCount} {t('题')} · {t('满分')} {stats.totalScore} {t('分')}
            </Typography.Text>
          )}
        </Space>
      </Card>

      {!papers.length && !loading ? (
        <Empty description={t('暂无试卷，先在智能组卷中生成试卷')} />
      ) : loading ? (
        <Spin />
      ) : !stats ? (
        <Empty />
      ) : (
        <>
          <Card className="stat-card" style={{ marginBottom: 16 }}>
            {stats.hoursByCourse.length ? (
              <Table
                rowKey="course"
                size="small"
                pagination={false}
                dataSource={stats.hoursByCourse}
                columns={[
                  {
                    title: t('课程名称'),
                    dataIndex: 'course',
                    render: (v: string) => (
                      <Tag color={v === stats.course.name ? 'blue' : 'default'}>{v}</Tag>
                    ),
                  },
                  {
                    title: t('理论学时'),
                    dataIndex: 'theoryHours',
                    width: 110,
                    render: (v: number) => <Tag color="green">{v}</Tag>,
                  },
                  {
                    title: t('实验学时'),
                    dataIndex: 'experimentHours',
                    width: 110,
                    render: (v: number) => <Tag color="orange">{v}</Tag>,
                  },
                  {
                    title: t('总学时'),
                    dataIndex: 'totalHours',
                    width: 110,
                    render: (v: number) => <Tag color="purple">{v}</Tag>,
                  },
                  { title: t('课次'), dataIndex: 'lessons', width: 90 },
                  {
                    title: t('理论课次'),
                    dataIndex: 'theoryLessons',
                    width: 110,
                  },
                  {
                    title: t('实验课次'),
                    dataIndex: 'experimentLessons',
                    width: 110,
                  },
                ]}
                summary={() => (
                  <Table.Summary.Row>
                    <Table.Summary.Cell index={0}>
                      <strong>{t('合计')}</strong>
                    </Table.Summary.Cell>
                    <Table.Summary.Cell index={1}>
                      <strong>{stats.hoursTotal.theoryHours || 0}</strong>
                    </Table.Summary.Cell>
                    <Table.Summary.Cell index={2}>
                      <strong>{stats.hoursTotal.experimentHours || 0}</strong>
                    </Table.Summary.Cell>
                    <Table.Summary.Cell index={3}>
                      <strong>{stats.hoursTotal.totalHours || 0}</strong>
                    </Table.Summary.Cell>
                    <Table.Summary.Cell index={4}>
                      <strong>{stats.hoursTotal.lessons || 0}</strong>
                    </Table.Summary.Cell>
                    <Table.Summary.Cell index={5}>—</Table.Summary.Cell>
                    <Table.Summary.Cell index={6}>—</Table.Summary.Cell>
                  </Table.Summary.Row>
                )}
              />
            ) : (
              <Empty description={t('暂无课表数据，学时信息请先到课程表页上传课表')} />
            )}
          </Card>

          <Card className="stat-card" title={t('课程信息')} style={{ marginBottom: 16 }}>
            <Descriptions
              size="small"
              bordered
              column={{ xs: 1, sm: 2, lg: 4 }}
              items={[
                {
                  key: 'name',
                  label: t('课程名称'),
                  children: stats.course.name ? (
                    <Tag color="blue">{stats.course.name}</Tag>
                  ) : (
                    '—'
                  ),
                },
                {
                  key: 'theory',
                  label: t('理论学时'),
                  children: hasHours ? <Tag color="green">{stats.course.theoryHours}</Tag> : '—',
                },
                {
                  key: 'exp',
                  label: t('实验学时'),
                  children: hasHours ? <Tag color="orange">{stats.course.experimentHours}</Tag> : '—',
                },
                {
                  key: 'total',
                  label: t('总学时'),
                  children: hasHours ? <Tag color="purple">{stats.course.totalHours}</Tag> : '—',
                },
                {
                  key: 'lessons',
                  label: t('课次'),
                  children: hasHours
                    ? `${stats.course.lessons}（${t('理论')} ${stats.course.theoryLessons} · ${t('实验')} ${stats.course.experimentLessons}）`
                    : '—',
                },
                {
                  key: 'chapters',
                  label: t('章节数'),
                  children: stats.course.chapterCount ?? '—',
                },
                {
                  key: 'kps',
                  label: t('知识点数'),
                  children: stats.course.kpCount ?? '—',
                },
                {
                  key: 'bank',
                  label: t('题库题量'),
                  children: stats.course.questionCount ?? '—',
                },
              ]}
            />
            {!hasHours && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('暂无课表数据，学时信息请先到课程表页上传课表')}
              </Typography.Text>
            )}
          </Card>

          <Row gutter={16}>
            <Col xs={24} lg={12}>
              <Card className="stat-card" title={t('按题型统计')} style={{ marginBottom: 16 }}>
                <Table
                  rowKey="type"
                  size="small"
                  pagination={false}
                  dataSource={stats.byType}
                  columns={[
                    { title: t('题型'), dataIndex: 'typeLabel' },
                    { title: t('题量'), dataIndex: 'count', width: 80 },
                    {
                      title: t('每题分数'),
                      dataIndex: 'scoreText',
                      width: 100,
                      render: (v: string) => `${v} ${t('分')}`,
                    },
                    {
                      title: t('满分'),
                      dataIndex: 'total',
                      width: 90,
                      render: (v: number) => <Tag color="blue">{v} {t('分')}</Tag>,
                    },
                  ]}
                  summary={() =>
                    typeSummary ? (
                      <Table.Summary.Row>
                        <Table.Summary.Cell index={0}>
                          <strong>{t('合计')}</strong>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={1}>
                          <strong>{typeSummary.count}</strong>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={2}>—</Table.Summary.Cell>
                        <Table.Summary.Cell index={3}>
                          <strong>{typeSummary.total} {t('分')}</strong>
                        </Table.Summary.Cell>
                      </Table.Summary.Row>
                    ) : null
                  }
                />
              </Card>
            </Col>
            <Col xs={24} lg={12}>
              <Card className="stat-card" title={t('按教学程度统计')} style={{ marginBottom: 16 }}>
                <Table
                  rowKey="level"
                  size="small"
                  pagination={false}
                  dataSource={stats.byMastery}
                  columns={[
                    {
                      title: t('教学程度'),
                      dataIndex: 'level',
                      render: (v: string) => <Tag color={v === '掌握' ? 'volcano' : 'geekblue'}>{v}</Tag>,
                    },
                    { title: t('题量'), dataIndex: 'count', width: 80 },
                    {
                      title: t('试卷比重'),
                      dataIndex: 'ratio',
                      width: 120,
                      render: (v: number, r: any) => (
                        <span>
                          {v}% <Typography.Text type="secondary">({r.score} {t('分')})</Typography.Text>
                        </span>
                      ),
                    },
                  ]}
                />
              </Card>
            </Col>
          </Row>

          <Row gutter={16}>
            <Col xs={24} lg={12}>
              <Card className="stat-card" title={t('按难度类别统计')} style={{ marginBottom: 16 }}>
                <Table
                  rowKey="difficulty"
                  size="small"
                  pagination={false}
                  dataSource={stats.byDifficulty}
                  columns={[
                    {
                      title: t('难度类别'),
                      dataIndex: 'difficulty',
                      render: (v: string) => (
                        <Tag color={v === 'easy' ? 'green' : v === 'medium' ? 'gold' : 'red'}>
                          {t(DIFF_STAT_LABEL[v] || v)}
                        </Tag>
                      ),
                    },
                    { title: t('题量'), dataIndex: 'count', width: 80 },
                    {
                      title: t('试卷比重'),
                      dataIndex: 'ratio',
                      width: 120,
                      render: (v: number, r: any) => (
                        <span>
                          {v}% <Typography.Text type="secondary">({r.score} {t('分')})</Typography.Text>
                        </span>
                      ),
                    },
                  ]}
                />
              </Card>
            </Col>
            <Col xs={24} lg={12}>
              <Card className="stat-card" title={t('按考核内容统计')} style={{ marginBottom: 16 }}>
                <Table
                  rowKey={(r: any) => String(r.chapterId ?? 'none')}
                  size="small"
                  pagination={false}
                  dataSource={stats.byChapter}
                  columns={[
                    { title: t('考核内容'), dataIndex: 'chapter' },
                    {
                      title: t('学时'),
                      dataIndex: 'hours',
                      width: 110,
                      render: (v: number, r: any) =>
                        r.chapterId == null ? (
                          '—'
                        ) : (
                          <InputNumber
                            size="small"
                            min={0}
                            max={200}
                            value={v}
                            style={{ width: 80 }}
                            disabled={savingHours === r.chapterId}
                            onChange={(val) => saveHours(r.chapterId, Number(val) || 0)}
                          />
                        ),
                    },
                    {
                      title: t('掌握内容(分)'),
                      dataIndex: 'masterScore',
                      width: 120,
                      render: (v: number) => (v ? <Tag color="volcano">{v}</Tag> : '—'),
                    },
                    {
                      title: t('了解内容(分)'),
                      dataIndex: 'understandScore',
                      width: 120,
                      render: (v: number) => (v ? <Tag color="geekblue">{v}</Tag> : '—'),
                    },
                  ]}
                  summary={() => {
                    const h = stats.byChapter.reduce((a, b) => a + (b.hours || 0), 0)
                    const m = stats.byChapter.reduce((a, b) => a + b.masterScore, 0)
                    const u = stats.byChapter.reduce((a, b) => a + b.understandScore, 0)
                    return (
                      <Table.Summary.Row>
                        <Table.Summary.Cell index={0}>
                          <strong>{t('合计')}</strong>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={1}>
                          <strong>{h}</strong>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={2}>
                          <strong>{m}</strong>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={3}>
                          <strong>{u}</strong>
                        </Table.Summary.Cell>
                      </Table.Summary.Row>
                    )
                  }}
                />
              </Card>
            </Col>
          </Row>
        </>
      )}
    </div>
  )
}
