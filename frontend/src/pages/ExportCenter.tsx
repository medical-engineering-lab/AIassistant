import { useEffect, useState } from 'react'
import { Card, Select, Button, Space, Table, message, Typography, Tag, Checkbox, Input, Divider, Alert } from 'antd'
import { api } from '../lib/api'
import { Course, Chapter, Question, QuestionType, Difficulty, DIFFICULTY_LABEL, QUESTION_TYPE_LABEL } from '../types'
import { exportExcel, exportWord, exportPdf, ExportOptions } from '../utils/export'
import { useI18n } from '../i18n'
import { usePaged } from '../lib/usePaged'

export default function ExportCenter() {
  const { t } = useI18n()
  const [courses, setCourses] = useState<Course[]>([])
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [papers, setPapers] = useState<any[]>([])
  const [courseId, setCourseId] = useState<number | null>(null)
  const [chapterId, setChapterId] = useState<number | null>(null)
  const [type, setType] = useState<QuestionType | ''>('')
  const [diff, setDiff] = useState<Difficulty | ''>('')
  const [paperId, setPaperId] = useState<number | null>(null)
  const [questions, setQuestions] = useState<Question[]>([])
  // 试卷名称：可直接修改，决定页眉标题与导出文件名
  const [title, setTitle] = useState('试题')
  // 导出选项：默认不带答案和解析（试卷形态）
  const [withAnswer, setWithAnswer] = useState(false)
  const [withAnalysis, setWithAnalysis] = useState(false)
  // 文末附「参考答案」（另起一页，选择题用表格），默认开启
  const [answerSheet, setAnswerSheet] = useState(true)
  const [school, setSchool] = useState('')
  const [examTime, setExamTime] = useState('')
  const [headerInfo, setHeaderInfo] = useState(true)
  const [footer, setFooter] = useState(true)
  // 预览结果的分页（换预览条件后条数变化，页码会自动收敛，不会停在越界页）
  const expPaged = usePaged(questions.length, 10)

  useEffect(() => {
    api.get('/courses').then((r) => setCourses(r.data.courses))
    api.get('/exam').then((r) => setPapers(r.data.papers))
  }, [])

  const onCourse = (id: number | null) => {
    setCourseId(id)
    setChapterId(null)
    if (id) api.get(`/courses/${id}/chapters`).then((r) => setChapters(r.data.chapters))
    else setChapters([])
  }

  const preview = async () => {
    if (paperId) {
      const { data } = await api.get(`/exam/${paperId}`)
      setQuestions(data.questions)
      setTitle(data.paper.name || '试题')
      return
    }
    const qs = new URLSearchParams()
    if (courseId) qs.set('courseId', String(courseId))
    if (chapterId) qs.set('chapterId', String(chapterId))
    if (type) qs.set('type', type)
    if (diff) qs.set('difficulty', diff)
    qs.set('pageSize', '1000')
    const { data } = await api.get(`/questions?${qs}`)
    setQuestions(data.questions)
    setTitle(courseId ? `${courses.find((c) => c.id === courseId)?.name || ''}试题` : '试题')
  }

  const opts: ExportOptions = {
    withAnswer,
    withAnalysis,
    answerSheet,
    school,
    examTime,
    headerInfo,
    footer,
    paperName: title.trim() || '试题',
  }

  const exp = (fn: (q: Question[], tt: string, o: ExportOptions) => void) => {
    if (!questions.length) return message.warning(t('请先点击预览获取题目'))
    fn(questions, title, opts)
  }

  return (
    <div>
      <Card className="stat-card" title={t('导出设置')}>
        <Space wrap size="middle">
          <Select
            style={{ width: 220 }}
            placeholder={t('导出已有试卷')}
            allowClear
            value={paperId || undefined}
            onChange={(v) => setPaperId(v ?? null)}
            options={papers.map((p) => ({ value: p.id, label: `${p.name}（${p.questionCount}${t('题')}）` }))}
          />
          <span>{t('— 或筛选题目 —')}</span>
          <Select
            style={{ width: 180 }}
            placeholder={t('课程')}
            allowClear
            value={courseId || undefined}
            onChange={onCourse}
            options={courses.map((c) => ({ value: c.id, label: c.name }))}
          />
          <Select
            style={{ width: 160 }}
            placeholder={t('章节')}
            allowClear
            value={chapterId || undefined}
            onChange={(v) => setChapterId(v ?? null)}
            options={chapters.map((c) => ({ value: c.id, label: c.title }))}
          />
          <Select
            style={{ width: 130 }}
            placeholder={t('题型')}
            allowClear
            value={type || undefined}
            onChange={(v) => setType(v ?? '')}
            options={(Object.keys(QUESTION_TYPE_LABEL) as QuestionType[]).map((k) => ({ value: k, label: t(QUESTION_TYPE_LABEL[k]) }))}
          />
          <Select
            style={{ width: 120 }}
            placeholder={t('难度')}
            allowClear
            value={diff || undefined}
            onChange={(v) => setDiff(v ?? '')}
            options={(Object.keys(DIFFICULTY_LABEL) as Difficulty[]).map((d) => ({ value: d, label: t(DIFFICULTY_LABEL[d]) }))}
          />
          <Button type="primary" onClick={preview}>
            {t('预览题目')}
          </Button>
        </Space>

        <Divider style={{ margin: '14px 0 10px' }} />
        <Space wrap size="middle" align="start">
          <Space direction="vertical" size={0}>
            <span style={{ fontSize: 12, color: '#999' }}>{t('试卷名称（可修改，即导出文件名）')}</span>
            <Input
              id="paperNameInput"
              style={{ width: 260 }}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('如：软件自动化测试-试题4')}
              allowClear
            />
          </Space>
          <Space direction="vertical" size={0}>
            <span style={{ fontSize: 12, color: '#999' }}>{t('页眉单位（可选）')}</span>
            <Input
              style={{ width: 220 }}
              value={school}
              onChange={(e) => setSchool(e.target.value)}
              placeholder={t('如：哈尔滨医科大学大庆校区')}
              allowClear
            />
          </Space>
          <Space direction="vertical" size={0}>
            <span style={{ fontSize: 12, color: '#999' }}>{t('考试时间（可选）')}</span>
            <Input
              style={{ width: 220 }}
              value={examTime}
              onChange={(e) => setExamTime(e.target.value)}
              placeholder={t('如：2024-2025学年第二学期')}
              allowClear
            />
          </Space>
          <Space size={4} style={{ marginTop: 18 }}>
            <Checkbox checked={headerInfo} onChange={(e) => setHeaderInfo(e.target.checked)}>
              {t('页眉含年级/专业/层次')}
            </Checkbox>
            <Checkbox checked={footer} onChange={(e) => setFooter(e.target.checked)}>
              {t('页脚含页码')}
            </Checkbox>
            <Checkbox checked={withAnswer} onChange={(e) => setWithAnswer(e.target.checked)}>
              {t('包含答案')}
            </Checkbox>
            <Checkbox checked={withAnalysis} onChange={(e) => setWithAnalysis(e.target.checked)}>
              {t('包含解析')}
            </Checkbox>
            <Checkbox
              id="answerSheetCheckbox"
              checked={answerSheet}
              onChange={(e) => setAnswerSheet(e.target.checked)}
            >
              {t('文末附答案（另起一页）')}
            </Checkbox>
          </Space>
        </Space>
        {!answerSheet && !withAnswer && !withAnalysis && (
          <Alert
            style={{ marginTop: 10 }}
            type="info"
            showIcon
            message={t('当前导出不含答案（纯试卷模式）；如需答案卷，请勾选「文末附答案」或「包含答案」')}
          />
        )}
      </Card>

      {questions.length > 0 && (
        <Card
          className="stat-card"
          style={{ marginTop: 16 }}
          title={`${t('共')} ${questions.length} ${t('题')} · ${title}`}
          extra={
            <Space wrap>
              <Button onClick={() => exp((q, tt, o) => exportExcel(q, tt, o))}>{t('导出 Excel')}</Button>
              <Button onClick={() => exp((q, tt, o) => exportWord(q, tt, o))}>{t('导出 Word')}</Button>
              <Button onClick={() => exp((q, tt, o) => exportPdf(q, tt, o))}>{t('导出 PDF')}</Button>
            </Space>
          }
        >
          <Table
            rowKey="id"
            pagination={{
              ...expPaged.pagination,
              showTotal: (n) =>
                `${t('共')} ${n} ${t('题')}${n > 0 ? `，${t('第 {n} / {m} 页', { n: expPaged.page, m: expPaged.totalPages })}` : ''}`,
            }}
            dataSource={questions.slice(...expPaged.slice)}
            columns={[
              {
                title: t('题干'),
                dataIndex: 'question',
                render: (val: string) => <Typography.Text ellipsis style={{ maxWidth: 520 }}>{val}</Typography.Text>,
              },
              { title: t('题型'), dataIndex: 'type', width: 110, render: (val: QuestionType) => t(QUESTION_TYPE_LABEL[val]) },
              {
                title: t('难度'),
                dataIndex: 'difficulty',
                width: 100,
                render: (val: Difficulty) => <Tag color={val === 'easy' ? 'green' : val === 'medium' ? 'gold' : 'red'}>{t(DIFFICULTY_LABEL[val])}</Tag>,
              },
              ...(withAnswer
                ? [{ title: t('答案'), dataIndex: 'answer', width: 140, ellipsis: true }]
                : []),
              ...(withAnalysis
                ? [{ title: t('解析'), dataIndex: 'analysis', width: 180, ellipsis: true }]
                : []),
            ]}
          />
        </Card>
      )}
    </div>
  )
}
