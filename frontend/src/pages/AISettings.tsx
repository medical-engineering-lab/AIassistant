import { useEffect, useState } from 'react'
import {
  Card,
  Button,
  Table,
  Tag,
  Modal,
  Form,
  Input,
  InputNumber,
  Select,
  Slider,
  Space,
  Popconfirm,
  message,
  Typography,
  Alert,
  Empty,
  Grid,
} from 'antd'
import {
  PlusOutlined,
  RobotOutlined,
  ApiOutlined,
  CheckCircleOutlined,
  StarOutlined,
  StarFilled,
  DeleteOutlined,
  EditOutlined,
} from '@ant-design/icons'
import { api } from '../lib/api'
import { useI18n } from '../i18n'
import { useResponsive, byDevice } from '../lib/useResponsive'

interface Provider {
  provider: string
  label: string
  base_url: string
  models: string[]
}

interface AIConfig {
  id: number
  provider: string
  model_name: string
  base_url: string
  temperature: number
  max_tokens: number
  top_p: number
  is_default: number
  hasKey: boolean
  api_key_masked: string
  updated_at?: string
}

export default function AISettings() {
  const { t } = useI18n()
  const { isMobile, isTablet, device } = useResponsive()

  const [providers, setProviders] = useState<Provider[]>([])
  const [configs, setConfigs] = useState<AIConfig[]>([])
  const [effective, setEffective] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<AIConfig | null>(null)
  const [form] = Form.useForm()
  const [provider, setProvider] = useState<string>('deepseek')
  const [testing, setTesting] = useState<number | null>(null)
  const [testMsg, setTestMsg] = useState<{ id: number; ok: boolean; text: string } | null>(null)

  const load = () => {
    setLoading(true)
    Promise.all([api.get('/ai/providers'), api.get('/ai/configs'), api.get('/ai/effective')])
      .then(([p, c, e]) => {
        setProviders(p.data.providers)
        setConfigs(c.data.configs)
        setEffective(e.data)
      })
      .finally(() => setLoading(false))
  }

  useEffect(load, [])

  const preset = (key: string) => providers.find((p) => p.provider === key)

  const openAdd = () => {
    setEditing(null)
    setProvider('deepseek')
    form.resetFields()
    form.setFieldsValue({
      provider: 'deepseek',
      model_name: preset('deepseek')?.models[0] || '',
      base_url: preset('deepseek')?.base_url || '',
      temperature: 0.7,
      max_tokens: 2048,
      top_p: 1,
      is_default: configs.length === 0,
    })
    setOpen(true)
  }

  const openEdit = (c: AIConfig) => {
    setEditing(c)
    setProvider(c.provider)
    form.setFieldsValue({
      provider: c.provider,
      model_name: c.model_name,
      base_url: c.base_url,
      temperature: c.temperature,
      max_tokens: c.max_tokens,
      top_p: c.top_p,
      is_default: !!c.is_default,
      api_key: '',
    })
    setOpen(true)
  }

  const save = async () => {
    const v = await form.validateFields()
    const payload = {
      provider: v.provider,
      model_name: v.model_name,
      base_url: v.base_url || '',
      api_key: v.api_key || '',
      temperature: v.temperature,
      max_tokens: v.max_tokens,
      top_p: v.top_p,
      is_default: !!v.is_default,
    }
    try {
      if (editing) await api.put(`/ai/configs/${editing.id}`, payload)
      else await api.post('/ai/configs', payload)
      message.success(t('已保存'))
      setOpen(false)
      load()
    } catch (e: any) {
      message.error(e.response?.data?.error || t('保存失败'))
    }
  }

  const test = async (c: AIConfig) => {
    setTesting(c.id)
    setTestMsg(null)
    try {
      const { data } = await api.post(`/ai/configs/${c.id}/test`, {})
      setTestMsg({ id: c.id, ok: data.ok, text: data.message })
    } catch (e: any) {
      setTestMsg({ id: c.id, ok: false, text: e.response?.data?.error || t('连接失败') })
    } finally {
      setTesting(null)
    }
  }

  const setDefault = async (c: AIConfig) => {
    await api.patch(`/ai/configs/${c.id}/default`)
    message.success(t('已设为默认'))
    load()
  }

  const del = async (c: AIConfig) => {
    await api.delete(`/ai/configs/${c.id}`)
    message.success(t('已删除'))
    load()
  }

  const models = preset(provider)?.models || []

  const columns = [
    {
      title: t('服务商'),
      dataIndex: 'provider',
      width: 130,
      render: (v: string) => preset(v)?.label || v,
    },
    { title: t('模型'), dataIndex: 'model_name', width: 180, ellipsis: true },
    {
      title: t('API Key'),
      key: 'key',
      width: 160,
      render: (_: any, r: AIConfig) =>
        r.hasKey ? <Tag color="green">{r.api_key_masked}</Tag> : <Tag color="red">{t('未配置')}</Tag>,
    },
    {
      title: t('状态'),
      key: 'default',
      width: 90,
      render: (_: any, r: AIConfig) =>
        r.is_default ? <Tag color="blue">{t('默认')}</Tag> : <Tag>{t('备用')}</Tag>,
    },
    {
      title: t('参数'),
      key: 'params',
      width: 200,
      render: (_: any, r: AIConfig) => (
        <span style={{ fontSize: 12, color: '#666' }}>
          temp {r.temperature} · max {r.max_tokens} · top_p {r.top_p}
        </span>
      ),
    },
    {
      title: t('操作'),
      key: 'actions',
      width: 260,
      render: (_: any, r: AIConfig) => (
        <Space size={4} wrap>
          <Button size="small" icon={<ApiOutlined />} loading={testing === r.id} onClick={() => test(r)}>
            {t('测试连接')}
          </Button>
          <Button
            size="small"
            icon={r.is_default ? <StarFilled /> : <StarOutlined />}
            onClick={() => setDefault(r)}
            disabled={!!r.is_default}
          />
          <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)} />
          <Popconfirm title={t('确认删除？')} onConfirm={() => del(r)}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ]

  return (
    <div>
      <Card className="stat-card" title={t('AI 模型设置')} extra={
        <Button type="primary" icon={<PlusOutlined />} onClick={openAdd}>
          {t('新增模型')}
        </Button>
      }>
        <Alert
          type="info"
          showIcon
          icon={<RobotOutlined />}
          style={{ marginBottom: 16 }}
          message={t('当前生效模型')}
          description={
            effective ? (
              <span>
                <Tag color={effective.configured ? 'green' : 'orange'}>
                  {effective.source === 'user' ? t('个人配置') : t('服务端默认')}
                </Tag>
                {effective.provider} / <b>{effective.model}</b>
                {!effective.configured && ' · ' + t('未配置 API Key')}
              </span>
            ) : (
              t('加载中')
            )
          }
        />

        {testMsg && (
          <Alert
            style={{ marginBottom: 12 }}
            type={testMsg.ok ? 'success' : 'error'}
            showIcon
            icon={testMsg.ok ? <CheckCircleOutlined /> : undefined}
            message={testMsg.text}
            closable
            onClose={() => setTestMsg(null)}
          />
        )}

        {configs.length === 0 && !loading ? (
          <Empty description={t('尚未配置模型')} />
        ) : (
          <Table
            rowKey="id"
            loading={loading}
            dataSource={configs}
            columns={columns}
            pagination={false}
            scroll={{ x: 1100 }}
          />
        )}

        <Typography.Paragraph type="secondary" style={{ marginTop: 16, fontSize: 12 }}>
          {t('API Key 加密存储')}
        </Typography.Paragraph>
      </Card>

      <Modal
        title={editing ? t('编辑模型') : t('新增模型')}
        open={open}
        onOk={save}
        onCancel={() => setOpen(false)}
        width={byDevice(device, '100%', 510, 600)}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item name="provider" label={t('服务商')} rules={[{ required: true }]}>
            <Select
              onChange={(v) => {
                setProvider(v)
                const p = providers.find((x) => x.provider === v)
                if (p) {
                  form.setFieldsValue({ base_url: p.base_url, model_name: p.models[0] || '' })
                }
              }}
              options={providers.map((p) => ({ value: p.provider, label: p.label }))}
            />
          </Form.Item>
          <Form.Item name="model_name" label={t('模型名称')} rules={[{ required: true }]}>
            {models.length ? (
              <Select
                mode="tags"
                maxCount={1}
                options={models.map((m) => ({ value: m, label: m }))}
                placeholder={t('选择或输入模型名')}
              />
            ) : (
              <Input placeholder="deepseek-chat" />
            )}
          </Form.Item>
          <Form.Item name="base_url" label="Base URL">
            <Input placeholder="https://api.deepseek.com/v1" />
          </Form.Item>
          <Form.Item
            name="api_key"
            label="API Key"
            extra={editing?.hasKey ? t('已保存') + `：${editing.api_key_masked}` : undefined}
          >
            <Input.Password placeholder={editing?.hasKey ? t('留空则不修改') : 'sk-...'} autoComplete="off" />
          </Form.Item>
          <Space wrap size="large">
            <Form.Item name="temperature" label="Temperature" style={{ width: 200 }}>
              <Slider min={0} max={2} step={0.1} />
            </Form.Item>
            <Form.Item name="max_tokens" label="Max Tokens">
              <InputNumber min={256} max={32768} step={256} />
            </Form.Item>
            <Form.Item name="top_p" label="Top P" style={{ width: 160 }}>
              <Slider min={0} max={1} step={0.05} />
            </Form.Item>
          </Space>
          <Form.Item name="is_default" label={t('设为默认')} valuePropName="checked">
            <Select
              options={[
                { value: true, label: t('是') },
                { value: false, label: t('否') },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
