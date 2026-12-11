/** 统一空状态、加载状态、错误状态组件（全站复用，禁止页面各自实现） */
import { AlertCircle, Inbox, Loader2, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'

interface StateProps {
  title: string
  description?: string
  action?: ReactNode
}

export function EmptyState({ title, description, action }: StateProps) {
  return (
    <div className="state state--empty" role="status">
      <div className="state__icon"><Inbox size={22} strokeWidth={1.6} /></div>
      <h3 className="state__title">{title}</h3>
      {description && <p className="state__desc">{description}</p>}
      {action && <div className="state__action">{action}</div>}
    </div>
  )
}

export function LoadingState({ title = '正在加载', description }: StateProps) {
  return (
    <div className="state state--loading" role="status" aria-live="polite">
      <Loader2 size={22} className="spin" strokeWidth={1.8} />
      <h3 className="state__title">{title}</h3>
      {description && <p className="state__desc">{description}</p>}
    </div>
  )
}

interface ErrorStateProps extends StateProps {
  onRetry?: () => void
}

export function ErrorState({ title, description, onRetry, action }: ErrorStateProps) {
  return (
    <div className="state state--error" role="alert">
      <div className="state__icon state__icon--error"><AlertCircle size={22} strokeWidth={1.6} /></div>
      <h3 className="state__title">{title}</h3>
      {description && <p className="state__desc">{description}</p>}
      {onRetry && (
        <button type="button" className="btn btn--secondary" onClick={onRetry}>
          <RefreshCw size={14} /> 重试
        </button>
      )}
      {action}
    </div>
  )
}

/** 区块级占位：明确标注为示意/待接入，绝不当作真实结果 */
export function Placeholder({ label }: { label: string }) {
  return (
    <div className="placeholder">
      <span className="placeholder__tag">待接入</span>
      <span>{label}</span>
    </div>
  )
}
