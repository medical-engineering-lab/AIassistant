import { useEffect, useState } from 'react'
import {
  Card,
  Table,
  Button,
  Input,
  Select,
  Space,
  Tag,
  Modal,
  Form,
  Popconfirm,
  message,
  Typography,
  Row,
  Col,
  Statistic,
  Grid,
} from 'antd'
import {
  SearchOutlined,
  TeamOutlined,
  UserOutlined,
  EditOutlined,
  DeleteOutlined,
  LockOutlined,
  DownloadOutlined,
  DatabaseOutlined,
  BookOutlined,
} from '@ant-design/icons'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import { useI18n } from '../i18n'
import { useResponsive, byDevice } from '../lib/useResponsive'
import { LOCALES } from '../i18n/messages'

interface AdminUser {
  id: number
  email: string
  username?: string
  name?: string
  phone?: string
  role: 'admin' | 'user'
  status: number
  language: string
  created_at?: string
  last_login_at?: string
  courseCount: number
  questionCount: number
}

export default function UserAdmin() {
  const { t } = useI18n()
  const { user: me } = useAuth()
  const { isMobile, isTablet, device } = useResponsive()

  const [rows, setRows] = useState<AdminUser[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [keyword, setKeyword] = useState('')
  const [role, setRole] = useState<string>('')
  const [status, setStatus] = useState<number | ''>('')
  const [loading, setLoading] = useState(false)
  const [stats, setStats] = useState<any>(null)

  const [editOpen, setEditOpen] = useState(false)
  const [editing, setEditing] = useState<AdminUser | null>(null)
  const [form] = Form.useForm()

  const [pwdOpen, setPwdOpen] = useState(false)
  const [pwdUser, setPwdUser] = useState<AdminUser | null>(null)
  const [pwdForm] = Form.useForm()

  const load = (p = page, size = pageSize) => {
    setLoading(true)
    const qs = new URLSearchParams({ page: String(p), pageSize: String(size) })
    if (keyword) qs.set('keyword', keyword)
    if (role) qs.set('role', role)
    if (status !== '') qs.set('status', String(status))
    api
      .get(`/admin/users?${qs}`)
      .then((r) => {
        setRows(r.data.users)
        setTotal(r.data.total)
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyword, role, status, pageSize])

  // 防止页码越界（例如筛选后总条数变少，仍停留在第 8 页）
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages)
      load(totalPages)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total, pageSize, page])

  useEffect(() => {
    api.get('/admin/stats').then((r) => setStats(r.data))
  }, [])

  const openEdit = (u: AdminUser) => {
    setEditing(u)
    form.setFieldsValue(u)
    setEditOpen(true)
  }

  const saveEdit = async () => {
    const v = await form.validateFields()
    try {
      await api.put(`/admin/users/${editing!.id}`, v)
      message.success(t('已更新'))
      setEditOpen(false)
      load()
    } catch (e: any) {
      message.error(e.response?.data?.error || t('保存失败'))
    }
  }

  const toggleStatus = async (u: AdminUser) => {
    await api.patch(`/admin/users/${u.id}/status`, { status: u.status === 1 ? 0 : 1 })
    message.success(t('已更新'))
    load()
  }

  const savePwd = async () => {
    const v = await pwdForm.validateFields()
    try {
      await api.post(`/admin/users/${pwdUser!.id}/reset-password`, { password: v.password })
      message.success(t('已更新'))
      setPwdOpen(false)
      pwdForm.resetFields()
    } catch (e: any) {
      message.error(e.response?.data?.error || t('保存失败'))
    }
  }

  const del = async (u: AdminUser) => {
    await api.delete(`/admin/users/${u.id}`)
    message.success(t('已删除'))
    load()
  }

  const exportCsv = async () => {
    const res = await api.get('/admin/users/export', { responseType: 'blob' })
    const url = URL.createObjectURL(new Blob([res.data], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'users.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  const columns = [
    {
      title: t('编号'),
      key: 'no',
      width: 60,
      align: 'center' as const,
      render: (_: any, __: AdminUser, i: number) => (safePage - 1) * pageSize + i + 1,
    },
    { title: t('邮箱'), dataIndex: 'email', width: 200, ellipsis: true },
    { title: t('用户名'), dataIndex: 'username', width: 120, render: (v: string) => v || '—' },
    { title: t('昵称'), dataIndex: 'name', width: 120, render: (v: string) => v || '—' },
    {
      title: t('角色'),
      dataIndex: 'role',
      width: 90,
      render: (v: string) => (
        <Tag color={v === 'admin' ? 'red' : 'blue'}>{v === 'admin' ? t('管理员') : t('普通用户')}</Tag>
      ),
    },
    {
      title: t('状态'),
      dataIndex: 'status',
      width: 90,
      render: (v: number) => <Tag color={v === 1 ? 'green' : 'default'}>{v === 1 ? t('正常') : t('已禁用')}</Tag>,
    },
    {
      title: t('语言'),
      dataIndex: 'language',
      width: 90,
      render: (v: string) => LOCALES.find((l) => l.value === v)?.label || v,
    },
    { title: t('课程'), dataIndex: 'courseCount', width: 70 },
    { title: t('题量'), dataIndex: 'questionCount', width: 80 },
    {
      title: t('最后登录'),
      dataIndex: 'last_login_at',
      width: 160,
      render: (v: string) => (v || '—').slice(0, 16),
    },
    {
      title: t('操作'),
      key: 'actions',
      width: 240,
      fixed: 'right' as const,
      render: (_: any, r: AdminUser) => (
        <Space size={4} wrap>
          <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)}>
            {t('编辑')}
          </Button>
          <Button size="small" onClick={() => toggleStatus(r)} disabled={r.id === me?.id}>
            {r.status === 1 ? t('禁用') : t('启用')}
          </Button>
          <Button
            size="small"
            icon={<LockOutlined />}
            onClick={() => {
              setPwdUser(r)
              setPwdOpen(true)
            }}
          />
          <Popconfirm title={t('确认删除？')} onConfirm={() => del(r)} disabled={r.id === me?.id}>
            <Button size="small" danger icon={<DeleteOutlined />} disabled={r.id === me?.id} />
          </Popconfirm>
        </Space>
      ),
    },
  ]

  return (
    <div>
      {stats && (
        <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
          <Col xs={12} md={6}>
            <Card className="stat-card">
              <Statistic title={t('用户总数')} value={stats.userCount} prefix={<TeamOutlined />} />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card className="stat-card">
              <Statistic title={t('活跃用户')} value={stats.activeCount} prefix={<UserOutlined />} />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card className="stat-card">
              <Statistic title={t('课程总数')} value={stats.courseCount} prefix={<BookOutlined />} />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card className="stat-card">
              <Statistic title={t('题目总数')} value={stats.questionCount} prefix={<DatabaseOutlined />} />
            </Card>
          </Col>
        </Row>
      )}

      <Card className="stat-card">
        <Space wrap style={{ marginBottom: 12 }}>
          <Input
            style={{ width: 200 }}
            allowClear
            placeholder={t('搜索邮箱 / 用户名 / 昵称')}
            prefix={<SearchOutlined />}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onPressEnter={() => load(1)}
          />
          <Select
            style={{ width: 130 }}
            allowClear
            placeholder={t('角色')}
            value={role || undefined}
            onChange={(v) => setRole(v || '')}
            options={[
              { value: 'admin', label: '管理员' },
              { value: 'user', label: '普通用户' },
            ]}
          />
          <Select
            style={{ width: 120 }}
            allowClear
            placeholder={t('状态')}
            value={status === '' ? undefined : status}
            onChange={(v) => setStatus(v === undefined ? '' : v)}
            options={[
              { value: 1, label: '正常' },
              { value: 0, label: '已禁用' },
            ]}
          />
          <Button onClick={() => load(1)}>{t('查询')}</Button>
          <Button icon={<DownloadOutlined />} onClick={exportCsv}>
            {t('导出 CSV')}
          </Button>
        </Space>

        <Table
          rowKey="id"
          loading={loading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 1400 }}
          pagination={{
            current: safePage,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            showTotal: (n) =>
              `${t('共')} ${n} ${t('条')}${n > 0 ? `，${t('第 {n} / {m} 页', { n: safePage, m: totalPages })}` : ''}`,
            onChange: (p, s) => {
              if (s !== pageSize) {
                setPageSize(s)
                setPage(1)
                load(1, s)
              } else {
                setPage(p)
                load(p, s)
              }
            },
          }}
        />
        {isMobile && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('左右滑动查看完整表格')}
          </Typography.Text>
        )}
      </Card>

      <Modal
        title={t('编辑用户')}
        open={editOpen}
        onOk={saveEdit}
        onCancel={() => setEditOpen(false)}
        width={byDevice(device, '100%', 442, 520)}
      >
        <Form form={form} layout="vertical">
          <Form.Item name="email" label={t('邮箱')} rules={[{ required: true, type: 'email' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="name" label={t('昵称')}>
            <Input />
          </Form.Item>
          <Form.Item name="phone" label={t('手机号')}>
            <Input />
          </Form.Item>
          <Space wrap>
            <Form.Item name="role" label={t('角色')}>
              <Select
                style={{ width: 140 }}
                options={[
                  { value: 'admin', label: t('管理员') },
                  { value: 'user', label: t('普通用户') },
                ]}
              />
            </Form.Item>
            <Form.Item name="status" label={t('状态')}>
              <Select
                style={{ width: 120 }}
                options={[
                  { value: 1, label: t('正常') },
                  { value: 0, label: t('已禁用') },
                ]}
              />
            </Form.Item>
            <Form.Item name="language" label={t('语言')}>
              <Select
                style={{ width: 150 }}
                options={LOCALES.map((l) => ({ value: l.value, label: l.label }))}
              />
            </Form.Item>
          </Space>
        </Form>
      </Modal>

      <Modal
        title={t('重置密码')}
        open={pwdOpen}
        onOk={savePwd}
        onCancel={() => setPwdOpen(false)}
        destroyOnClose
      >
        <Typography.Paragraph type="secondary">
          {pwdUser?.email}
        </Typography.Paragraph>
        <Form form={pwdForm} layout="vertical">
          <Form.Item
            name="password"
            label={t('新密码')}
            rules={[
              { required: true },
              {
                pattern: /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/,
                message: t('密码至少 8 位，且包含大小写字母与数字'),
              },
            ]}
            hasFeedback
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            name="confirm"
            label={t('确认密码')}
            dependencies={['password']}
            hasFeedback
            rules={[
              { required: true },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('password') === value) return Promise.resolve()
                  return Promise.reject(new Error(t('两次输入的密码不一致')))
                },
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
