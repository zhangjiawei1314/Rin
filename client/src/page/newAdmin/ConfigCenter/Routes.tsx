import { useCallback, useEffect, useState } from 'react'
import { Helmet } from 'react-helmet'
import {
  App as AntApp,
  Button,
  Card,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd'
import {
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  SettingOutlined,
  LinkOutlined,
  LockOutlined,
  UnlockOutlined,
} from '@ant-design/icons'
import { client } from '../../../app/runtime'
import { AntdAdminLayout } from '../../../components/ui/admin-layout'
import { AVAILABLE_COMPONENTS } from '../../../components/custom-routes/helpers'
import type { CustomRoute } from '@rin/api'

const { Text } = Typography

function formatDateTime(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return ''
  const date = typeof value === 'number' ? new Date(value * 1000) : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function ConfigCenterRoutesPage() {
  const { message } = AntApp.useApp()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [items, setItems] = useState<CustomRoute[]>([])
  const [editingItem, setEditingItem] = useState<CustomRoute | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [form] = Form.useForm<CustomRoute>()

  const fetchConfig = useCallback(async () => {
    setLoading(true)
    try {
      const { data, error } = await client.customRoutes.list()
      if (error) {
        message.error(error.value || '加载路由失败')
        return
      }
      setItems(data ?? [])
    } catch {
      message.error('加载路由失败')
    } finally {
      setLoading(false)
    }
  }, [message])

  useEffect(() => {
    fetchConfig()
  }, [fetchConfig])

  const handleSave = async () => {
    setSaving(true)
    try {
      const values = await form.validateFields()
      const { error } = await client.customRoutes.upsert({
        ...values,
        id: editingItem?.id,
        path: values.path.trim(),
        requireLogin: Boolean(values.requireLogin),
        enabled: values.enabled !== false,
      })
      if (error) {
        message.error(error.value || '保存失败')
        return
      }
      message.success('保存成功')
      setModalOpen(false)
      fetchConfig()
    } catch {
    } finally {
      setSaving(false)
    }
  }

  const openCreate = () => {
    form.resetFields()
    form.setFieldsValue({ component: 'ComponentA', requireLogin: false, enabled: true })
    setEditingItem(null)
    setModalOpen(true)
  }

  const openEdit = (item: CustomRoute) => {
    form.setFieldsValue(item)
    setEditingItem(item)
    setModalOpen(true)
  }

  const pathExists = useCallback(
    (raw: string) => {
      const normalized = raw.trim()
      if (!normalized) return false
      const full = normalized.startsWith('/') ? normalized : `/${normalized}`
      return items.some((item) => item.path === full && item.id !== editingItem?.id)
    },
    [items, editingItem],
  )

  const handleDelete = async (id: number) => {
    const { error } = await client.customRoutes.remove(id)
    if (error) {
      message.error(error.value || '删除失败')
      return
    }
    message.success('删除成功')
    fetchConfig()
  }

  const columns = [
    {
      title: '访问路径',
      dataIndex: 'path',
      key: 'path',
      render: (path: string) => (
        <a href={path} target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <LinkOutlined style={{ color: '#1677ff' }} />
          <code style={{ fontSize: 13, fontWeight: 600 }}>{path}</code>
        </a>
      ),
    },
    {
      title: '绑定组件',
      dataIndex: 'component',
      key: 'component',
      render: (comp: string) => {
        const found = AVAILABLE_COMPONENTS.find(c => c.value === comp)
        return <Tag color="blue">{found ? found.label : comp}</Tag>
      },
    },
    {
      title: '页面标题',
      dataIndex: 'title',
      key: 'title',
      render: (title: string) => <Text strong>{title}</Text>,
    },
    {
      title: '登录要求',
      dataIndex: 'requireLogin',
      key: 'requireLogin',
      width: 120,
      render: (requireLogin: boolean) => (
        requireLogin ? (
          <Tag color="volcano" icon={<LockOutlined />}>需要登录</Tag>
        ) : (
          <Tag color="green" icon={<UnlockOutlined />}>公开访问</Tag>
        )
      ),
    },
    {
      title: '更新人',
      dataIndex: 'updatedBy',
      key: 'updatedBy',
      width: 120,
      render: (updatedBy: string) => updatedBy ? <Text>{updatedBy}</Text> : <Text type="secondary">—</Text>,
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 160,
      render: (updatedAt: string) => formatDateTime(updatedAt) ? <Text>{formatDateTime(updatedAt)}</Text> : <Text type="secondary">—</Text>,
    },
    {
      title: '操作',
      key: 'action',
      width: 140,
      render: (_: unknown, record: CustomRoute) => (
        <Space>
          <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(record)} />
          <Popconfirm
            title="确认删除此自定义路由？"
            onConfirm={() => handleDelete(record.id)}
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
          >
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ]

  return (
    <AntdAdminLayout>
      <Helmet>
        <title>页面路由配置 - 配置中心 - 管理后台</title>
      </Helmet>
      <Card
        title={
          <Space>
            <SettingOutlined />
            <span>页面路由与组件配置</span>
          </Space>
        }
        style={{ marginBottom: 24 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <Text type="secondary">
            在此配置自定义访问路径、绑定的预设组件以及是否强制要求用户登录。配置持久化存储至数据库。
          </Text>
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            添加自定义路由
          </Button>
        </div>

        <Table
          dataSource={items}
          columns={columns}
          loading={loading}
          rowKey="id"
          pagination={false}
          locale={{
            emptyText: (
              <Empty
                description="暂无自定义路由配置，点击右上角添加"
                imageStyle={{ height: 60 }}
              />
            ),
          }}
        />
      </Card>

      <Modal
        title={editingItem ? '编辑自定义路由' : '添加自定义路由'}
        open={modalOpen}
        onOk={handleSave}
        onCancel={() => setModalOpen(false)}
        okText={editingItem ? '保存' : '添加'}
        cancelText="取消"
        confirmLoading={saving}
        destroyOnClose
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="path"
            label="访问路径"
            rules={[
              { required: true, message: '请输入访问路径' },
              {
                validator: (_rule, value: string) => {
                  if (pathExists(value ?? '')) {
                    return Promise.reject(new Error('该访问路径已存在，请更换'))
                  }
                  return Promise.resolve()
                },
              },
            ]}
            extra="例如 /custom/a"
          >
            <Input placeholder="/custom/a" />
          </Form.Item>
          <Form.Item
            name="component"
            label="绑定组件"
            rules={[{ required: true, message: '请选择要渲染的组件' }]}
          >
            <Select options={AVAILABLE_COMPONENTS} placeholder="请选择组件" />
          </Form.Item>
          <Form.Item
            name="title"
            label="页面标题"
            extra="浏览器标签栏显示的标题（可选）"
          >
            <Input placeholder="例如：A组件动态展示页" />
          </Form.Item>
          <Form.Item
            name="requireLogin"
            label="是否需要用户登录"
            valuePropName="checked"
          >
            <Switch checkedChildren="需要登录" unCheckedChildren="公开访问" />
          </Form.Item>
          <Form.Item
            name="enabled"
            label="是否启用"
            valuePropName="checked"
          >
            <Switch checkedChildren="启用" unCheckedChildren="禁用" />
          </Form.Item>
        </Form>
      </Modal>
    </AntdAdminLayout>
  )
}
