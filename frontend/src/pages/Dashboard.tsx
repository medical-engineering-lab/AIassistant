import { useEffect, useState } from 'react'
import { Card, Row, Col, Statistic, Progress, Button, List, Empty, Spin, Tag, Space, Table, Typography } from 'antd'
import {
  ThunderboltOutlined,
  BookOutlined,
  DatabaseOutlined,
  PlusOutlined,
  AppstoreOutlined,
  ClockCircleOutlined,
  ExperimentOutlined,
  ReadOutlined,
  CalendarOutlined,
} from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import ReactECharts from 'echarts-for-react'
import { api } from '../lib/api'
import { DIFFICULTY_LABEL, QUESTION_TYPE_LABEL } from '../types'
import { useI18n } from '../i18n'

export default function Dashboard() {
  const navigate = useNavigate()
  const { t } = useI18n()
  const [stats, setStats] = useState<any>(null)
  const [courses, setCourses] = useState<any[]>([])
  const [hours, setHours] = useState<any>(null)
  const [courseHours, setCourseHours] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api.get('/stats'),
      api.get('/courses'),
      api.get('/schedule/stats'),
      api.get('/stats/course-hours'),
    ])
      .then(([s, c, h, ch]) => {
        setStats(s.data)
        setCourses(c.data.courses)
        setHours(h.data)
        setCourseHours(ch.data)
      })
      .catch(() => setHours(null))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <Spin />
  if (!stats) return <Empty description={t('暂无数据')} />

  const diffData = (stats.diffDist || []).map((d: any) => ({
    name: t(DIFFICULTY_LABEL[d.difficulty as keyof typeof DIFFICULTY_LABEL] || d.difficulty),
    value: d.n,
  }))
  const typeData = (stats.typeDist || []).map((t2: any) => ({
    name: t(QUESTION_TYPE_LABEL[t2.type as keyof typeof QUESTION_TYPE_LABEL] || t2.type),
    value: t2.n,
  }))
  const abilityData = (stats.abilityDist || []).map((a: any) => ({ name: a.ability, value: a.n }))
  const courseData = stats.byCourse || []

  const diffPie = {
    tooltip: { trigger: 'item' },
    legend: { bottom: 0 },
    color: ['#52c41a', '#faad14', '#f5222d'],
    series: [{ type: 'pie', radius: ['40%', '68%'], data: diffData, label: { formatter: '{b}\n{c}' } }],
  }
  const typeBar = {
    tooltip: { trigger: 'axis' },
    grid: { left: 8, right: 16, bottom: 8, top: 24, containLabel: true },
    xAxis: { type: 'category', data: typeData.map((x: any) => x.name), axisLabel: { interval: 0, rotate: 20 } },
    yAxis: { type: 'value' },
    series: [{ type: 'bar', data: typeData.map((x: any) => x.value), itemStyle: { color: '#4f46e5', borderRadius: [4, 4, 0, 0] } }],
  }
  const courseBar = {
    tooltip: { trigger: 'axis' },
    grid: { left: 8, right: 16, bottom: 8, top: 24, containLabel: true },
    xAxis: { type: 'category', data: courseData.map((c: any) => c.name), axisLabel: { interval: 0, rotate: 18 } },
    yAxis: { type: 'value' },
    series: [
      {
        type: 'bar',
        data: courseData.map((c: any) => c.n),
        itemStyle: { color: '#0ea5e9', borderRadius: [4, 4, 0, 0] },
      },
    ],
  }
  const abilityPie = {
    tooltip: { trigger: 'item' },
    legend: { bottom: 0 },
    series: [{ type: 'pie', radius: '62%', data: abilityData }],
  }

  // ---- 学时统计（来自课表） ----
  const hourTotal = hours?.total || { theoryHours: 0, experimentHours: 0, totalHours: 0, lessons: 0 }
  const hourCourses = hours?.byCourse || []
  const hasHours = hourTotal.totalHours > 0
  const hoursBar = {
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: { bottom: 0 },
    grid: { left: 8, right: 16, bottom: 32, top: 24, containLabel: true },
    xAxis: {
      type: 'category',
      data: hourCourses.map((c: any) => c.course),
      axisLabel: { interval: 0, rotate: 18 },
    },
    yAxis: { type: 'value', name: t('学时') },
    series: [
      {
        name: t('理论学时'),
        type: 'bar',
        stack: 'hours',
        data: hourCourses.map((c: any) => c.theoryHours),
        itemStyle: { color: '#1677ff' },
      },
      {
        name: t('实验学时'),
        type: 'bar',
        stack: 'hours',
        data: hourCourses.map((c: any) => c.experimentHours),
        itemStyle: { color: '#52c41a', borderRadius: [4, 4, 0, 0] },
      },
    ],
  }

  return (
    <div>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}>
          <Card className="stat-card">
            <Statistic title={t('题库题目总数')} value={stats.totalQuestions} prefix={<DatabaseOutlined />} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card className="stat-card">
            <Statistic title={t('课程数')} value={stats.courseCount} prefix={<AppstoreOutlined />} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card className="stat-card">
            <Statistic title={t('知识点总数')} value={stats.totalKp} prefix={<BookOutlined />} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card className="stat-card">
            <Statistic
              title={t('知识点覆盖率')}
              value={stats.coverage}
              suffix="%"
              prefix={<ThunderboltOutlined />}
            />
            <Progress percent={stats.coverage} showInfo={false} />
          </Card>
        </Col>
      </Row>

      <Card className="stat-card" style={{ marginTop: 16 }} title={t('教学学时统计')}
        extra={<Button size="small" type="link" icon={<CalendarOutlined />} onClick={() => navigate('/schedule')}>{t('课程表')}</Button>}
      >
        {!hasHours ? (
          <Empty
            description={t('暂无课表数据，先在课程表页上传课表 Excel 即可自动统计学时')}
            image={Empty.PRESENTED_IMAGE_SIMPLE}
          />
        ) : (
          <>
            <Row gutter={[16, 16]}>
              <Col xs={12} md={6}>
                <Statistic
                  title={t('总学时')}
                  value={hourTotal.totalHours}
                  suffix={t('学时')}
                  prefix={<ClockCircleOutlined />}
                  valueStyle={{ color: '#1677ff' }}
                />
                <div style={{ fontSize: 12, color: '#999' }}>
                  {t('共')} {hourTotal.lessons} {t('次课')}
                </div>
              </Col>
              <Col xs={12} md={6}>
                <Statistic
                  title={t('理论学时')}
                  value={hourTotal.theoryHours}
                  suffix={t('学时')}
                  prefix={<ReadOutlined />}
                />
                <Progress
                  percent={Math.round((hourTotal.theoryHours / hourTotal.totalHours) * 100)}
                  size="small"
                  strokeColor="#1677ff"
                />
              </Col>
              <Col xs={12} md={6}>
                <Statistic
                  title={t('实验学时')}
                  value={hourTotal.experimentHours}
                  suffix={t('学时')}
                  prefix={<ExperimentOutlined />}
                />
                <Progress
                  percent={Math.round((hourTotal.experimentHours / hourTotal.totalHours) * 100)}
                  size="small"
                  strokeColor="#52c41a"
                />
              </Col>
              <Col xs={12} md={6}>
                <Statistic
                  title={t('实验占比')}
                  value={Math.round((hourTotal.experimentHours / hourTotal.totalHours) * 100)}
                  suffix="%"
                  prefix={<ThunderboltOutlined />}
                />
                <div style={{ fontSize: 12, color: '#999' }}>
                  {t('理论')} {hourTotal.theoryLessons} {t('次课')} · {t('实验')} {hourTotal.experimentLessons} {t('次课')}
                </div>
              </Col>
            </Row>

            <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
              <Col xs={24} lg={14}>
                <div style={{ fontWeight: 500, marginBottom: 6 }}>{t('各课程学时')}</div>
                <ReactECharts option={hoursBar} style={{ height: 260 }} />
              </Col>
              <Col xs={24} lg={10}>
                <div style={{ fontWeight: 500, marginBottom: 6 }}>{t('学时明细')}</div>
                <Table
                  rowKey="course"
                  size="small"
                  pagination={false}
                  scroll={{ x: 420, y: 220 }}
                  dataSource={hourCourses}
                  columns={[
                    { title: t('课程'), dataIndex: 'course', ellipsis: true },
                    {
                      title: t('理论'),
                      dataIndex: 'theoryHours',
                      width: 70,
                      render: (n: number) => <Tag color="blue">{n}</Tag>,
                    },
                    {
                      title: t('实验'),
                      dataIndex: 'experimentHours',
                      width: 70,
                      render: (n: number) => <Tag color="green">{n}</Tag>,
                    },
                    {
                      title: t('合计'),
                      dataIndex: 'totalHours',
                      width: 80,
                      render: (n: number) => (
                        <span style={{ fontWeight: 600 }}>
                          {n} {t('学时')}
                        </span>
                      ),
                    },
                  ]}
                  summary={() => (
                    <Table.Summary.Row>
                      <Table.Summary.Cell index={0}>
                        <b>{t('合计')}</b>
                      </Table.Summary.Cell>
                      <Table.Summary.Cell index={1}>
                        <b>{hourTotal.theoryHours}</b>
                      </Table.Summary.Cell>
                      <Table.Summary.Cell index={2}>
                        <b>{hourTotal.experimentHours}</b>
                      </Table.Summary.Cell>
                      <Table.Summary.Cell index={3}>
                        <b style={{ color: '#1677ff' }}>{hourTotal.totalHours}</b>
                      </Table.Summary.Cell>
                    </Table.Summary.Row>
                  )}
                />
              </Col>
            </Row>
          </>
        )}
      </Card>

      <Card className="stat-card" style={{ marginTop: 16 }} title={t('课程与学时')}>
        {!courseHours?.courses?.length ? (
          <Empty description={t('暂无课程数据')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            scroll={{ x: 900 }}
            dataSource={courseHours.courses}
            columns={[
              {
                title: t('课程名称'),
                dataIndex: 'name',
                width: 180,
                render: (v: string) => <Tag color="blue">{v}</Tag>,
              },
              {
                title: t('理论学时'),
                dataIndex: 'theoryHours',
                width: 100,
                render: (n: number, r: any) =>
                  r.matchedName ? <Tag color="blue">{n}</Tag> : <span style={{ color: '#bbb' }}>—</span>,
              },
              {
                title: t('实验学时'),
                dataIndex: 'experimentHours',
                width: 100,
                render: (n: number, r: any) =>
                  r.matchedName ? <Tag color="green">{n}</Tag> : <span style={{ color: '#bbb' }}>—</span>,
              },
              {
                title: t('总学时'),
                dataIndex: 'totalHours',
                width: 100,
                render: (n: number, r: any) =>
                  r.matchedName ? (
                    <span style={{ fontWeight: 600 }}>{n}</span>
                  ) : (
                    <span style={{ color: '#bbb' }}>—</span>
                  ),
              },
              { title: t('课次'), dataIndex: 'lessons', width: 80, render: (n: number, r: any) => (r.matchedName ? n : '—') },
              { title: t('章节数'), dataIndex: 'chapterCount', width: 90 },
              { title: t('知识点数'), dataIndex: 'kpCount', width: 100 },
              { title: t('题库题量'), dataIndex: 'questionCount', width: 100 },
            ]}
            summary={() => {
              const sum = (k: string) =>
                (courseHours.courses || []).reduce((a: number, b: any) => a + (b.matchedName ? b[k] || 0 : 0), 0)
              return (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0}>
                    <b>{t('合计')}</b>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1}>
                    <b>{sum('theoryHours')}</b>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={2}>
                    <b>{sum('experimentHours')}</b>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={3}>
                    <b style={{ color: '#1677ff' }}>{sum('totalHours')}</b>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={4}>
                    <b>{sum('lessons')}</b>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={5}>—</Table.Summary.Cell>
                  <Table.Summary.Cell index={6}>—</Table.Summary.Cell>
                  <Table.Summary.Cell index={7}>—</Table.Summary.Cell>
                </Table.Summary.Row>
              )
            }}
          />
        )}
        {courseHours && !courseHours.hasSchedule && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('暂无课表数据，学时信息请先到课程表页上传课表')}
          </Typography.Text>
        )}
      </Card>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} md={8}>
          <Card title={t('难度分布')} className="stat-card">
            <ReactECharts option={diffPie} style={{ height: 260 }} />
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card title={t('题型分布')} className="stat-card">
            <ReactECharts option={typeBar} style={{ height: 260 }} />
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card title={t('考查能力分布')} className="stat-card">
            <ReactECharts option={abilityPie} style={{ height: 260 }} />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} lg={14}>
          <Card
            className="stat-card"
            title={t('各课程题量')}
            extra={
              <Space>
                <Button size="small" type="link" onClick={() => navigate('/import')}>
                  {t('导入题库')}
                </Button>
                <Button size="small" type="link" onClick={() => navigate('/questions')}>
                  {t('题库管理')}
                </Button>
              </Space>
            }
          >
            <ReactECharts option={courseBar} style={{ height: 260 }} />
          </Card>
        </Col>
        <Col xs={24} lg={10}>
          <Card className="stat-card" title={t('课程概览')} extra={<Button size="small" type="link" onClick={() => navigate('/courses')}>{t('管理')}</Button>}>
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              scroll={{ x: 320, y: 220 }}
              dataSource={courses}
              columns={[
                { title: t('课程'), dataIndex: 'name', ellipsis: true },
                { title: t('章节'), dataIndex: 'chapterCount', width: 60 },
                { title: t('知识点'), dataIndex: 'kpCount', width: 70 },
                {
                  title: t('题量'),
                  dataIndex: 'questionCount',
                  width: 80,
                  render: (n: number) => <Tag color="blue">{n}</Tag>,
                },
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} lg={12}>
          <Card
            title={t('待补充题目最多的知识点')}
            className="stat-card"
            extra={
              <Button size="small" type="link" onClick={() => navigate('/generate')}>
                {t('去出题')}
              </Button>
            }
          >
            <List
              size="small"
              dataSource={stats.lowCoverage}
              locale={{ emptyText: t('暂无') }}
              renderItem={(item: any) => (
                <List.Item>
                  <span>{item.name}</span>
                  <span style={{ color: '#999' }}>
                    {item.course} · {t('已出题')} {item.n} {t('道')}
                  </span>
                </List.Item>
              )}
            />
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card className="stat-card" title={t('快捷操作')}>
            <Space wrap>
              <Button type="primary" icon={<ThunderboltOutlined />} onClick={() => navigate('/generate')}>
                {t('AI 智能出题')}
              </Button>
              <Button icon={<PlusOutlined />} onClick={() => navigate('/questions')}>
                {t('新增题目')}
              </Button>
              <Button icon={<AppstoreOutlined />} onClick={() => navigate('/courses')}>
                {t('管理知识点')}
              </Button>
            </Space>
            {stats.recentImports?.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <div style={{ color: '#999', marginBottom: 6, fontSize: 12 }}>{t('最近导入')}</div>
                {stats.recentImports.map((r: any, i: number) => (
                  <div key={i} style={{ fontSize: 12, color: '#666' }}>
                    {r.created_at?.slice(0, 16)} · {r.course_name} · {r.question_count} {t('题')}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </Col>
      </Row>
    </div>
  )
}
