/**
 * 固定侧边栏 + 自适应内容区布局（桌面端商业 SaaS 形态）。
 * 八个导航项与路由一一对应，选中态由 NavLink 自动维护。
 */
import { NavLink, Outlet } from 'react-router-dom'
import {
  Activity, BarChart3, BellRing, ClipboardList, Database,
  FileBarChart, LayoutDashboard, MessageSquareText,
} from 'lucide-react'
import { useApp } from '../../state/AppContext'
import type { LucideIcon } from 'lucide-react'

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  group: '分析' | '运营' | '系统'
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '经营概览', icon: LayoutDashboard, group: '分析' },
  { to: '/aspects', label: '方面分析', icon: BarChart3, group: '分析' },
  { to: '/reviews', label: '评论明细', icon: MessageSquareText, group: '分析' },
  { to: '/customers', label: '顾客洞察', icon: Activity, group: '运营' },
  { to: '/alerts', label: '问题预警', icon: BellRing, group: '运营' },
  { to: '/actions', label: '改进任务', icon: ClipboardList, group: '运营' },
  { to: '/reports', label: '分析报告', icon: FileBarChart, group: '系统' },
  { to: '/data', label: '数据管理', icon: Database, group: '系统' },
]

const GROUP_ORDER: NavItem['group'][] = ['分析', '运营', '系统']

function StatusDot() {
  const { health, healthLoading, healthError } = useApp()
  const state = healthLoading
    ? 'loading'
    : health?.status === 'ok' && health.model_loaded
      ? 'ok'
      : 'degraded'
  const label = state === 'ok' ? '服务正常' : state === 'loading' ? '检测中' : '服务未连接'
  const title = healthError || (health?.device ? `模型设备：${health.device}` : '后端服务状态未知')
  return (
    <div className={`status-dot status-dot--${state}`} title={title}>
      <span className="status-dot__indicator" />
      <span>{label}</span>
    </div>
  )
}

export function AppLayout() {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar__brand">
          <div className="brand-mark">RI</div>
          <div>
            <div className="brand-name">Restaurant Insight</div>
            <div className="brand-sub">餐厅评论智能分析平台</div>
          </div>
        </div>

        <nav className="sidebar__nav" aria-label="主导航">
          {GROUP_ORDER.map((group) => (
            <div className="nav-group" key={group}>
              <div className="nav-group__label">{group}</div>
              {NAV_ITEMS.filter((item) => item.group === group).map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === '/'}
                  className={({ isActive }) => `nav-item${isActive ? ' nav-item--active' : ''}`}
                >
                  <Icon size={17} strokeWidth={1.8} />
                  <span>{label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar__footer">
          <StatusDot />
          <div className="sidebar__version">v0.3 · Phase 3A</div>
        </div>
      </aside>

      <main className="main-area">
        <div className="main-topbar">
          <span className="topbar-crumb">工作台 / <b>Restaurant Insight</b></span>
          <span className="topbar-hint">本地离线运行 · 数据不上传</span>
        </div>
        <div className="main-content">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
