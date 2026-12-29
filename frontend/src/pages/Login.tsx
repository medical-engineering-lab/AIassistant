import { useEffect, useState } from 'react'
import { Card, Form, Input, Button, Tabs, message, Typography, Select, Alert } from 'antd'
import { UserOutlined, LockOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useI18n, LOCALES } from '../i18n'
import { useResponsive } from '../lib/useResponsive'

/** 登录支持「用户名」或「邮箱」：含 @ 走邮箱格式，否则按用户名校验 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const USERNAME_RE = /^[A-Za-z0-9_.-]{2,30}$/

export default function Login() {
  const { login, register } = useAuth()
  const navigate = useNavigate()
  const { t, locale, setLocale } = useI18n()
  const [loginForm] = Form.useForm()
  const [regForm] = Form.useForm()
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState('login')
  const { isMobile, isTablet } = useResponsive()

  // 已登录直接进首页（多端共用入口）
  useEffect(() => {
    if (localStorage.getItem('qb_token')) navigate('/', { replace: true })
  }, [navigate])

  /** 登录支持「用户名」或「邮箱」：含 @ 走邮箱格式，否则按用户名校验 */
  const validateAccount = (_: any, value: string) => {
    const v = (value || '').trim()
    if (!v) return Promise.resolve()
    if (v.includes('@')) {
      return EMAIL_RE.test(v) ? Promise.resolve() : Promise.reject(new Error(t('邮箱格式不正确')))
    }
    return USERNAME_RE.test(v)
      ? Promise.resolve()
      : Promise.reject(new Error(t('用户名只能包含字母、数字、下划线、点或短横线（2-30 位）')))
  }

  /** 管理员账号一键填入（手机端尤其方便） */
  const fillAdmin = () => {
    loginForm.setFieldsValue({ email: 'admin', password: 'admin123' })
    setTab('login')
  }

  const doLogin = async (v: any) => {
    setLoading(true)
    try {
      await login(v.email, v.password)
      message.success(t('登录成功'))
      navigate('/')
    } catch (e: any) {
      message.error(e.response?.data?.error || t('登录失败'))
    } finally {
      setLoading(false)
    }
  }

  const doRegister = async (v: any) => {
    setLoading(true)
    try {
      await register({
        email: v.email,
        password: v.password,
        username: v.username || undefined,
        name: v.name || undefined,
        phone: v.phone || undefined,
        language: locale,
      })
      message.success(t('注册成功'))
      navigate('/')
    } catch (e: any) {
      message.error(e.response?.data?.error || t('注册失败'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-wrap" style={{ padding: 16 }}>
      <Card className="qb-card" style={{ width: isMobile ? '100%' : isTablet ? 520 : 420, maxWidth: 560 }}>
        <Typography.Title
          level={isMobile ? 4 : 3}
          style={{ textAlign: 'center', marginBottom: 4 }}
        >
          {t('AI助教（个人版）')}
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ textAlign: 'center', marginBottom: 4 }}>
          {t('教学出题 · 题库管理 · 智能组卷')}
        </Typography.Paragraph>
        <Typography.Paragraph type="secondary" style={{ textAlign: 'center', fontSize: 12, marginBottom: 12 }}>
          {t('支持按知识点 / 章节设置题量，一键生成试卷并导出')}
        </Typography.Paragraph>

        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}>
          <Select
            size="small"
            value={locale}
            onChange={setLocale}
            style={{ width: 150 }}
            options={LOCALES.map((l) => ({ value: l.value, label: l.label }))}
          />
        </div>

        <Tabs
          activeKey={tab}
          onChange={setTab}
          centered
          items={[
            {
              key: 'login',
              label: t('登录'),
              children: (
                <Form form={loginForm} onFinish={doLogin} layout="vertical">
                  <Form.Item
                    name="email"
                    label={t('账号（用户名或邮箱）')}
                    rules={[
                      { required: true, message: t('请输入账号') },
                      { validator: validateAccount },
                    ]}
                  >
                    <Input
                      prefix={<UserOutlined />}
                      size={isMobile ? 'large' : 'middle'}
                      placeholder="admin"
                      autoComplete="username"
                    />
                  </Form.Item>
                  <Form.Item
                    name="password"
                    label={t('密码')}
                    rules={[{ required: true, message: t('请输入密码') }]}
                  >
                    <Input.Password
                      prefix={<LockOutlined />}
                      size={isMobile ? 'large' : 'middle'}
                      placeholder="admin123"
                      autoComplete="current-password"
                    />
                  </Form.Item>
                  <Button type="primary" htmlType="submit" block size={isMobile ? 'large' : 'middle'} loading={loading}>
                    {t('登录')}
                  </Button>
                  <Alert
                    style={{ marginTop: 12 }}
                    type="info"
                    showIcon
                    message={t('管理员账号：admin / admin123')}
                    action={
                      <Button id="fillDemoBtn" size="small" type="link" onClick={fillAdmin}>
                        {t('填入管理员账号')}
                      </Button>
                    }
                  />
                </Form>
              ),
            },
            {
              key: 'register',
              label: t('注册'),
              children: (
                <Form form={regForm} onFinish={doRegister} layout="vertical">
                  <Form.Item
                    name="email"
                    label={t('邮箱')}
                    rules={[
                      { required: true, message: t('请输入邮箱') },
                      { type: 'email', message: t('邮箱格式不正确') },
                    ]}
                  >
                    <Input autoComplete="username" />
                  </Form.Item>
                  <Form.Item name="username" label={t('用户名')}>
                    <Input placeholder={t('可选')} />
                  </Form.Item>
                  <Form.Item name="name" label={t('昵称')}>
                    <Input placeholder={t('可选')} />
                  </Form.Item>
                  <Form.Item name="phone" label={t('手机号')}>
                    <Input placeholder={t('可选')} />
                  </Form.Item>
                  <Form.Item
                    name="password"
                    label={t('密码')}
                    rules={[
                      { required: true, message: t('请输入密码') },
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
                      { required: true, message: t('请输入密码') },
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
                  <Button type="primary" htmlType="submit" block size={isMobile ? 'large' : 'middle'} loading={loading}>
                    {t('注册并登录')}
                  </Button>
                </Form>
              ),
            },
          ]}
        />
      </Card>
    </div>
  )
}
