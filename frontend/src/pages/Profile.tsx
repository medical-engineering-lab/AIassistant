import { useEffect, useState } from 'react'
import { Card, Form, Input, Button, Select, message, Typography, Divider, Tag, Space } from 'antd'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import { useI18n, LOCALES } from '../i18n'

export default function Profile() {
  const { user, updateUser } = useAuth()
  const { t, locale, setLocale } = useI18n()
  const [form] = Form.useForm()
  const [pwdForm] = Form.useForm()
  const [saving, setSaving] = useState(false)
  const [me, setMe] = useState<any>(null)

  useEffect(() => {
    api.get('/auth/me').then((r) => {
      setMe(r.data.user)
      form.setFieldsValue({
        name: r.data.user.name,
        phone: r.data.user.phone,
        language: r.data.user.language || locale,
      })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const save = async () => {
    const v = await form.validateFields()
    setSaving(true)
    try {
      await api.patch('/auth/profile', v)
      updateUser({ name: v.name, phone: v.phone, language: v.language })
      if (v.language && v.language !== locale) setLocale(v.language)
      message.success(t('已保存'))
    } catch (e: any) {
      message.error(e.response?.data?.error || t('保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const changePwd = async () => {
    const v = await pwdForm.validateFields()
    try {
      await api.patch('/auth/profile', { password: v.password })
      message.success(t('已保存'))
      pwdForm.resetFields()
    } catch (e: any) {
      message.error(e.response?.data?.error || t('保存失败'))
    }
  }

  const onLocaleChange = (v: string) => {
    setLocale(v as typeof locale)
    form.setFieldsValue({ language: v })
  }

  return (
    <div>
      <Card className="stat-card" title={t('个人设置')}>
        <Space wrap style={{ marginBottom: 16 }}>
          <Tag color="blue">{me?.role === 'admin' ? '管理员' : '普通用户'}</Tag>
          <Typography.Text type="secondary">{me?.email}</Typography.Text>
        </Space>
        <Form form={form} layout="vertical" style={{ maxWidth: 480 }}>
          <Form.Item label={t('邮箱')}>
            <Input value={me?.email || user?.email} disabled />
          </Form.Item>
          <Form.Item label={t('用户名')}>
            <Input value={me?.username || '—'} disabled />
          </Form.Item>
          <Form.Item name="name" label={t('昵称')}>
            <Input />
          </Form.Item>
          <Form.Item name="phone" label={t('手机号')}>
            <Input />
          </Form.Item>
          <Form.Item name="language" label={t('界面语言')}>
            <Select
              onChange={onLocaleChange}
              options={LOCALES.map((l) => ({ value: l.value, label: l.label }))}
            />
          </Form.Item>
          <Button type="primary" loading={saving} onClick={save}>
            {t('保存')}
          </Button>
        </Form>

        <Divider />

        <Typography.Title level={5}>{t('修改密码')}</Typography.Title>
        <Form form={pwdForm} layout="vertical" style={{ maxWidth: 480 }}>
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
          <Button onClick={changePwd}>{t('修改密码')}</Button>
        </Form>
      </Card>
    </div>
  )
}
