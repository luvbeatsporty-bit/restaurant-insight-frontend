/**
 * Issue Alerts（Phase 3B-4）：真实 Negative aspect 问题提醒与人工处理状态。
 *
 * 数据来源：GET /api/jobs/{batch_id}/result（完整 results[].aspects，前端全量计算提醒）。
 * 不使用 /api/stats 的 top_negative_aspects 作为唯一数据源（其有 20 项上限）。
 *
 * 三层语义严格区分：
 * 1. 模型分析结果：sentiment === 'negative' 的 aspect 实例（真实模型输出）。
 * 2. 系统规则：同一原始 aspect 达到 MIN_NEGATIVE_REVIEWS 条不同评论后生成「待关注」提醒。
 * 3. 人工处理状态：待处理 / 处理中 / 已解决，仅存当前浏览器 localStorage，不是模型判断。
 *
 * Conflict 完全不参与提醒触发；不生成 confidence、顾客画像、严重/紧急等等级。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ChevronDown, ChevronRight, ExternalLink, FileSpreadsheet, MessageSquareText, RefreshCw,
} from 'lucide-react'
import { PageHeader } from '../components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '../components/common/States'
import {
  ALERT_STATUS_LABEL, ALERT_STATUS_VALUES, getAlertStatus, loadAlertStatusMap, saveAlertStatusMap,
  setAlertStatus,
} from '../state/alertStatusStore'
import type { AlertStatus, AlertStatusMap } from '../state/alertStatusStore'
import {
  computeIssueAlerts, EVIDENCE_PREVIEW_LIMIT, previewEvidence,
} from '../state/issueAlertRules'
import type { IssueAlert } from '../state/issueAlertRules'
import { formatPercent } from '../state/overviewStats'
import { buildActionCreateUrl } from '../state/actionTaskRules'
import {
  formatCreatedAt, loadSelectedBatchId, saveSelectedBatchId, STATUS_LABEL,
} from '../state/batchStore'
import { useBatches } from '../state/useBatches'
import { useReviewData } from '../state/useReviewData'

interface MetricCardProps {
  label: string
  value: string | number
  accent?: boolean
}

function MetricCard({ label, value, accent = false }: MetricCardProps) {
  return (
    <div className={`metric-card card${accent ? ' metric-card--accent' : ''}`}>
      <div className="metric-card__label">{label}</div>
      <div className="metric-card__value">{value}</div>
    </div>
  )
}

function reviewsLink(batchId: string, aspect: string): string {
  const params = new URLSearchParams()
  params.set('batch_id', batchId)
  params.set('aspect', aspect)
  params.set('sentiment', 'negative')
  return `/reviews?${params.toString()}`
}

export default function IssueAlerts() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const routeBatchId = searchParams.get('batch_id')?.trim() || null
  const { batches, refreshing } = useBatches()

  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(
    () => routeBatchId ?? loadSelectedBatchId(),
  )
  const [statusMap, setStatusMap] = useState<AlertStatusMap>(() => loadAlertStatusMap())
  const [expandedAspect, setExpandedAspect] = useState<string | null>(null)

  const data = useReviewData(selectedBatchId)
  const currentBatch = batches.find((batch) => batch.batch_id === selectedBatchId) ?? null

  // 路由 batch_id 优先；本地记录经后端复核后若失效，则落到已保存批次。
  useEffect(() => {
    if (routeBatchId && batches.some((batch) => batch.batch_id === routeBatchId)) {
      setSelectedBatchId(routeBatchId)
    }
  }, [routeBatchId, batches])

  useEffect(() => {
    if (batches.length === 0) {
      setSelectedBatchId(null)
      return
    }
    if (selectedBatchId && !batches.some((batch) => batch.batch_id === selectedBatchId)) {
      setSelectedBatchId(batches[0].batch_id)
    }
  }, [batches, selectedBatchId])

  useEffect(() => {
    if (selectedBatchId) saveSelectedBatchId(selectedBatchId)
  }, [selectedBatchId])

  // 切换批次后收起详情，避免展示上一批次的证据。
  useEffect(() => { setExpandedAspect(null) }, [selectedBatchId])

  const summary = useMemo(
    () => (data.result ? computeIssueAlerts(data.result.results) : null),
    [data.result],
  )

  const handleBatchChange = useCallback((batchId: string) => {
    setSelectedBatchId(batchId)
    setExpandedAspect(null)
    const next = new URLSearchParams()
    next.set('batch_id', batchId)
    setSearchParams(next, { replace: true })
  }, [setSearchParams])

  const handleStatusChange = useCallback((aspect: string, status: AlertStatus) => {
    if (!selectedBatchId) return
    setStatusMap((current) => {
      const next = setAlertStatus(current, selectedBatchId, aspect, status)
      saveAlertStatusMap(next)
      return next
    })
  }, [selectedBatchId])

  const reviewCount = data.result?.results.length ?? data.job?.total ?? currentBatch?.review_count ?? null
  const currentStatus = data.job?.status ?? currentBatch?.status ?? 'unknown'
  const failure = Boolean(data.error) || data.job?.status === 'failed'
  const failureText = data.error || data.job?.error || '未知错误'
  const hasData = Boolean(data.result)
  const warnings: string[] = []
  if (routeBatchId && batches.length > 0 &&
      !batches.some((batch) => batch.batch_id === routeBatchId)) {
    warnings.push(
      `路由 batch_id「${routeBatchId}」不在本地批次记录中，已使用当前保存的批次。请从 Overview 或 Review Explorer 重新点击进入。`,
    )
  }

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="ALERTS"
        title="问题提醒"
        description="依据当前批次真实 Negative aspect，按不同评论数门槛生成可追溯的待关注问题，并记录人工处理状态。"
      />

      {batches.length === 0 ? (
        <section className="card section-card">
          <EmptyState
            title="还没有可提醒的批次"
            description="上传评论 CSV 并完成真实 E3-A 分析后，这里会展示达到提醒条件的负面反馈。"
            action={<Link to="/" className="btn btn--primary">前往经营概览上传</Link>}
          />
        </section>
      ) : (
        <>
          <section className="card batch-focus">
            <div className="batch-focus__head">
              <div>
                <div className="batch-focus__eyebrow">CURRENT BATCH</div>
                <h2 className="batch-focus__title">当前提醒批次</h2>
              </div>
              <div className="batch-focus__actions">
                <label className="batch-select-wrap">
                  <span>切换批次</span>
                  <select
                    className="batch-select"
                    value={selectedBatchId ?? ''}
                    onChange={(event) => handleBatchChange(event.target.value)}
                  >
                    {batches.map((batch) => (
                      <option key={batch.batch_id} value={batch.batch_id}>
                        {batch.file_name} · {batch.batch_id}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" className="btn btn--secondary" onClick={data.reload}>
                  <RefreshCw size={14} /> 重新加载
                </button>
                {refreshing && <span className="chip">后端复核中…</span>}
              </div>
            </div>

            <div className="batch-meta-grid">
              <div className="batch-meta-item">
                <span><FileSpreadsheet size={13} /> 文件名</span>
                <b title={currentBatch?.file_name}>{currentBatch?.file_name ?? '—'}</b>
              </div>
              <div className="batch-meta-item">
                <span><MessageSquareText size={13} /> batch_id</span>
                <b><code className="batch-code">{selectedBatchId ?? '—'}</code></b>
              </div>
              <div className="batch-meta-item">
                <span>创建时间</span>
                <b>{formatCreatedAt(currentBatch?.created_at ?? null)}</b>
              </div>
              <div className="batch-meta-item">
                <span>分析状态</span>
                <b>
                  <span className={`status-chip status-chip--${currentStatus}`}>
                    {STATUS_LABEL[currentStatus] ?? currentStatus}
                  </span>
                </b>
              </div>
              <div className="batch-meta-item">
                <span>评论总数</span>
                <b>{reviewCount === null ? '—' : reviewCount}</b>
              </div>
            </div>
          </section>

          {warnings.length > 0 && (
            <div className="notice notice--warn card" role="status">
              {warnings.map((warning) => <div key={warning}>{warning}</div>)}
            </div>
          )}


          {data.loading ? (
            <section className="card section-card">
              <LoadingState
                title="正在读取真实分析结果"
                description="从后端获取任务状态与完整评论结果，不使用本地缓存正文，也不展示上一批次数据。"
              />
            </section>
          ) : failure ? (
            <section className="card section-card">
              <ErrorState
                title="当前批次结果读取失败"
                description={failureText}
                onRetry={data.reload}
              />
            </section>
          ) : data.notice ? (
            <section className="card section-card">
              <LoadingState title="批次尚未完成" description={data.notice} />
            </section>
          ) : !hasData || !summary ? (
            <section className="card section-card">
              <EmptyState title="暂无可提醒的真实结果" description="该批次没有可用的完整结果，请重新分析或切换批次。" />
            </section>
          ) : (
            <>
              <section className="metric-grid" aria-label="提醒概览">
                <MetricCard
                  label="达到提醒条件的问题"
                  value={summary.alerts.length}
                  accent
                />
                <MetricCard
                  label="涉及 Negative 的不同评论"
                  value={summary.negativeReviewCount}
                />
                <MetricCard
                  label="Negative aspect 实例总数"
                  value={summary.negativeInstances}
                />
                <MetricCard
                  label="当前批次评论总数"
                  value={summary.totalReviews}
                />
              </section>

              <section className="card section-card">
                <div className="section-card__head">
                  <div>
                    <h2 className="section-card__title">待关注问题</h2>
                  </div>
                  <span className="chip">共 {summary.alerts.length} 项</span>
                </div>

                {summary.alerts.length === 0 ? (
                  <EmptyState
                    title="当前批次暂无达到提醒条件的负面反馈"
                    description="本批次没有 Negative aspect，或所有 aspect 都未达到至少 2 条不同评论的门槛。这不表示顾客完全满意，也不表示餐厅经营没有任何需要关注的反馈。"
                  />
                ) : (
                  <div className="alert-list">
                    {summary.alerts.map((alert) => (
                      <AlertCard
                        key={alert.aspect}
                        alert={alert}
                        status={getAlertStatus(statusMap, selectedBatchId ?? '', alert.aspect)}
                        expanded={expandedAspect === alert.aspect}
                        onToggleExpand={() => setExpandedAspect((value) => value === alert.aspect ? null : alert.aspect)}
                        onStatusChange={(status) => handleStatusChange(alert.aspect, status)}
                        onOpenReviews={() => navigate(reviewsLink(selectedBatchId ?? '', alert.aspect))}
                        onCreateAction={() => navigate(buildActionCreateUrl({
                          sourceType: 'issue_alert',
                          batchId: selectedBatchId ?? '',
                          sourceAspect: alert.aspect,
                          reviewIds: alert.evidence.map((item) => item.review_id),
                        }))}
                      />
                    ))}
                  </div>
                )}
              </section>

            </>
          )}
        </>
      )}
    </div>
  )
}

interface AlertCardProps {
  alert: IssueAlert
  status: AlertStatus
  expanded: boolean
  onToggleExpand: () => void
  onStatusChange: (status: AlertStatus) => void
  onOpenReviews: () => void
  onCreateAction: () => void
}

function AlertCard({
  alert, status, expanded, onToggleExpand, onStatusChange, onOpenReviews, onCreateAction,
}: AlertCardProps) {
  const preview = previewEvidence(alert, EVIDENCE_PREVIEW_LIMIT)
  const moreCount = alert.evidence.length - preview.length

  return (
    <article className="alert-card">
      <div className="alert-card__head">
        <div className="alert-card__title">
          <b>{alert.aspect}</b>
          <span className="chip alert-chip--attention">待关注</span>
        </div>
        <label className="alert-status-field">
          <span>处理状态</span>
          <select value={status} onChange={(event) => onStatusChange(event.target.value as AlertStatus)}>
            {ALERT_STATUS_VALUES.map((value) => (
              <option key={value} value={value}>{ALERT_STATUS_LABEL[value]}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="alert-stats">
        <div><span>涉及 Negative 评论</span><b>{alert.negativeReviewCount}</b></div>
        <div><span>Negative 实例</span><b>{alert.negativeInstances}</b></div>
        <div><span>全部实例</span><b>{alert.allInstances}</b></div>
        <div><span>Negative 占比</span><b>{formatPercent(alert.negativeRatio)}</b></div>
      </div>

      <div className="sentiment-counts alert-sentiments">
        <span className="sentiment-positive">Positive {alert.sentimentCounts.positive}</span>
        <span className="sentiment-negative">Negative {alert.sentimentCounts.negative}</span>
        <span>Neutral {alert.sentimentCounts.neutral}</span>
        <span className="sentiment-conflict">Conflict {alert.sentimentCounts.conflict}</span>
      </div>

      <div className="alert-card__actions">
        <button type="button" className="btn btn--secondary" onClick={onToggleExpand}>
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          {expanded ? '收起评论证据' : `查看评论证据（${alert.evidence.length} 条）`}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onOpenReviews}>
          查看相关评论 <ExternalLink size={13} />
        </button>
        <button type="button" className="btn btn--secondary" onClick={onCreateAction}>
          Create Action
        </button>
      </div>

      {expanded && (
        <div className="alert-evidence">
          {preview.map((item) => (
            <div key={item.review_id} className="alert-evidence__item">
              <div className="alert-evidence__head">
                <code>{item.review_id}</code>
                {item.negativeTags.map((tag, index) => (
                  <span key={`${tag.aspect}-${index}`} className="aspect-tag aspect-tag--negative">
                    {tag.aspect} · Negative 负面
                  </span>
                ))}
              </div>
              <p className="alert-evidence__text">{item.text}</p>
            </div>
          ))}
          {moreCount > 0 && (
            <button type="button" className="text-link" onClick={onOpenReviews}>
              另有 {moreCount} 条相关评论，前往 Review Explorer 查看全部 <ChevronRight size={13} />
            </button>
          )}
        </div>
      )}
    </article>
  )
}
