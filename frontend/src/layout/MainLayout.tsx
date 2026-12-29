import { useEffect, useState } from 'react'
import { Layout, Menu, Avatar, Dropdown, Drawer, Button, Grid } from 'antd'
import {
  DashboardOutlined,
  BookOutlined,
  ThunderboltOutlined,
  DatabaseOutlined,
  FileTextOutlined,
  BarChartOutlined,
  DownloadOutlined,
  ImportOutlined,
  LogoutOutlined,
  MenuOutlined,
  TeamOutlined,
  RobotOutlined,
  UserOutlined,
  GlobalOutlined,
  DownOutlined,
  CalendarOutlined,
} from '@ant-design/icons'
import { Outlet, useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useI18n, LOCALES } from '../i18n'
import { useResponsive } from '../lib/useResponsive'

const { Sider, Header, Content } = Layout

export default function MainLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, isAdmin, logout } = useAuth()
  const { t, locale, setLocale } = useI18n()
  const { isMobile, isTablet, device } = useResponsive()
  const [drawer, setDrawer] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [tabletCollapsed, setTabletCollapsed] = useState(true)
  // 平板上侧边栏默认收成图标条，避免挤压内容区
  const siderCollapsed = isTablet ? tabletCollapsed : collapsed
  const onCollapse = (v: boolean) => (isTablet ? setTabletCollapsed(v) : setCollapsed(v))
  const contentMargin = device === 'mobile' ? 12 : device === 'tablet' ? 16 : 24
  const selectedKey = '/' + (location.pathname.split('/')[1] || '')

  useEffect(() => {
    setDrawer(false)
  }, [location.pathname])

  const items = [
    { key: '/', icon: <DashboardOutlined />, label: t('数据看板') },
    // 「课程表」紧跟数据看板：课表 → 周历 → 教案是一条主线流程，放在前面更好找
    { key: '/schedule', icon: <CalendarOutlined />, label: t('课程表') },
    { key: '/courses', icon: <BookOutlined />, label: t('课程与知识点') },
    { key: '/questions', icon: <DatabaseOutlined />, label: t('题库管理') },
    { key: '/import', icon: <ImportOutlined />, label: t('题库导入') },
    { key: '/generate', icon: <ThunderboltOutlined />, label: t('AI 智能出题') },
    { key: '/exam', icon: <FileTextOutlined />, label: t('智能组卷') },
    { key: '/stats', icon: <BarChartOutlined />, label: t('试题统计') },
    { key: '/export', icon: <DownloadOutlined />, label: t('导出中心') },
    { key: '/ai-settings', icon: <RobotOutlined />, label: t('AI 模型设置') },
    { key: '/profile', icon: <UserOutlined />, label: t('个人设置') },
    ...(isAdmin ? [{ key: '/users', icon: <TeamOutlined />, label: t('用户管理') }] : []),
  ]

  const menu = (
    <Menu
      theme={isMobile ? 'light' : 'dark'}
      mode="inline"
      selectedKeys={[selectedKey]}
      items={items}
      onClick={({ key }) => navigate(key)}
      style={{ borderInlineEnd: 'none' }}
    />
  )

  const langMenu = {
    items: LOCALES.map((l) => ({ key: l.value, label: `${l.label}` })),
    selectedKeys: [locale],
    onClick: ({ key }: { key: string }) => setLocale(key as typeof locale),
  }

  const userMenu = {
    items: [
      { key: 'profile', icon: <UserOutlined />, label: t('个人设置') },
      { key: 'ai', icon: <RobotOutlined />, label: t('AI 模型设置') },
      { type: 'divider' as const },
      { key: 'logout', icon: <LogoutOutlined />, label: t('退出登录') },
    ],
    onClick: ({ key }: { key: string }) => {
      if (key === 'logout') {
        logout()
        navigate('/login')
      } else if (key === 'profile') {
        navigate('/profile')
      } else if (key === 'ai') {
        navigate('/ai-settings')
      }
    },
  }

  const currentLang = LOCALES.find((l) => l.value === locale)

  return (
    <Layout style={{ minHeight: '100vh' }}>
      {!isMobile && (
        <Sider
          theme="dark"
          collapsible
          collapsed={siderCollapsed}
          onCollapse={onCollapse}
          breakpoint="lg"
          collapsedWidth={isTablet ? 72 : 80}
          width={210}
        >
          <div style={{ color: '#fff', textAlign: 'center', padding: '18px 8px', fontWeight: 700, fontSize: 16 }}>
            {collapsed ? t('题库管理') : t('AI助教（个人版）')}
          </div>
          {menu}
        </Sider>
      )}
      {isMobile && (
        <Drawer
          placement="left"
          open={drawer}
          onClose={() => setDrawer(false)}
          width={220}
          bodyStyle={{ padding: 0 }}
          title={t('AI助教（个人版）')}
        >
          {menu}
          <div style={{ padding: 12 }}>
            <Button
              id="drawerLogoutBtn"
              block
              danger
              icon={<LogoutOutlined />}
              onClick={() => {
                logout()
                navigate('/login')
              }}
            >
              {t('退出登录')}
            </Button>
          </div>
        </Drawer>
      )}
      <Layout>
        <Header
          className="qb-header"
          style={{
            background: '#fff',
            padding: device === 'mobile' ? '0 12px' : device === 'tablet' ? '0 16px' : '0 24px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            {isMobile && <Button type="text" icon={<MenuOutlined />} onClick={() => setDrawer(true)} />}
            <span className="qb-title" style={{ fontWeight: 600, fontSize: device === 'mobile' ? 14 : device === 'tablet' ? 15 : 16 }}>
              {t('AI助教（个人版）')}
            </span>
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 8 : 16, minWidth: 0 }}>
            {/* 手机/平板：给出可见的登录（账号）与退出登录入口，不再只藏在头像下拉里 */}
            {isMobile ? (
              <Button
                id="logoutBtn"
                size="small"
                danger
                type="text"
                icon={<LogoutOutlined />}
                onClick={() => {
                  logout()
                  navigate('/login')
                }}
              >
                {t('退出登录')}
              </Button>
            ) : (
              <>
                <Button
                  id="accountBtn"
                  size="small"
                  type="text"
                  icon={<UserOutlined />}
                  onClick={() => navigate('/profile')}
                >
                  {device === 'tablet' ? user?.name || user?.email || t('个人设置') : t('个人设置')}
                </Button>
                {isTablet && (
                  <Button
                    id="logoutBtn"
                    size="small"
                    danger
                    type="text"
                    icon={<LogoutOutlined />}
                    onClick={() => {
                      logout()
                      navigate('/login')
                    }}
                  />
                )}
              </>
            )}
            <Dropdown menu={langMenu}>
              <Button size="small" type="text" icon={<GlobalOutlined />}>
                {isMobile ? currentLang?.short : currentLang?.label}
                <DownOutlined style={{ fontSize: 10, marginLeft: 4 }} />
              </Button>
            </Dropdown>
            <Dropdown menu={userMenu}>
              <span style={{ cursor: 'pointer', whiteSpace: 'nowrap' }}>
                <Avatar style={{ background: '#4f46e5', marginRight: 8 }}>
                  {user?.name?.[0] || user?.email?.[0]?.toUpperCase() || 'U'}
                </Avatar>
                {!isMobile && (user?.name || user?.email)}
              </span>
            </Dropdown>
          </span>
        </Header>
        <Content className="qb-content" style={{ margin: contentMargin }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  )
}
