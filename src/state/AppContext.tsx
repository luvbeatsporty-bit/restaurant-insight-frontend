/**
 * 全局应用状态：仅承载服务健康状态与统一提示，不承载业务假数据。
 * 健康检查失败时如实降级，不伪造模型状态。
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { endpoints, toErrorMessage } from '../api'
import type { HealthResponse } from '../types/api'

interface AppState {
  health: HealthResponse | null
  healthLoading: boolean
  healthError: string | null
  refreshHealth: () => Promise<void>
  toast: string | null
  showToast: (message: string) => void
}

const AppContext = createContext<AppState | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [healthLoading, setHealthLoading] = useState(true)
  const [healthError, setHealthError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const refreshHealth = useCallback(async () => {
    setHealthLoading(true)
    setHealthError(null)
    try {
      setHealth(await endpoints.health())
    } catch (error) {
      setHealth(null)
      setHealthError(toErrorMessage(error))
    } finally {
      setHealthLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshHealth()
  }, [refreshHealth])

  // 后端可能在前端之后启动，或模型需要一段时间加载。
  // health 未就绪（请求失败或模型未加载）时定时重试，后端恢复后自动解除上传门禁，
  // 避免"页面已打开、后端随后才就绪"时 Upload 按钮永久禁用且无反馈。
  // 就绪后停止轮询，不制造无意义请求；组件卸载时清理定时器。
  useEffect(() => {
    const modelReady = health?.status === 'ok' && health.model_loaded
    if (modelReady) return
    const timer = window.setInterval(() => { void refreshHealth() }, 3000)
    return () => window.clearInterval(timer)
  }, [health, refreshHealth])

  const showToast = useCallback((message: string) => {
    setToast(message)
    window.setTimeout(() => setToast((current) => (current === message ? null : current)), 3500)
  }, [])

  const value = useMemo<AppState>(
    () => ({ health, healthLoading, healthError, refreshHealth, toast, showToast }),
    [health, healthLoading, healthError, refreshHealth, toast, showToast],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppState {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp 必须在 AppProvider 内使用')
  return context
}
