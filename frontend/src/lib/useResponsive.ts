import { Grid } from 'antd'

export type Device = 'mobile' | 'tablet' | 'desktop'

/**
 * 三档多端适配断点：
 * - mobile  手机：< 768px（!md）→ 抽屉导航、卡片纵向排布、控件占满宽度
 * - tablet  平板：768 ~ 1199px（md && !xl）→ 侧边栏收成图标条、双列布局
 * - desktop 桌面：>= 1200px（xl）→ 完整侧边栏与表格
 */
export function useResponsive() {
  const screens = Grid.useBreakpoint()
  const isMobile = !screens.md
  const isTablet = !!screens.md && !screens.xl
  const isDesktop = !!screens.xl
  const device: Device = isMobile ? 'mobile' : isTablet ? 'tablet' : 'desktop'
  return { isMobile, isTablet, isDesktop, device, screens }
}

/** 按设备返回三档取值，避免各页面重复写三元表达式（各档类型可不同，如 '100%' | number） */
export function byDevice<A, B = A, C = A>(device: Device, mobile: A, tablet: B, desktop: C): A | B | C {
  return (device === 'mobile' ? mobile : device === 'tablet' ? tablet : desktop) as A | B | C
}
