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
