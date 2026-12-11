/**
 * 经营分析报告（Phase 3B-7）。
 *
 * 报告是已有真实数据（/result + 本地提醒状态 + 本地人工任务）的组织与呈现，
 * 不重新推理、不使用 Test 数据、不使用静态 demo、不编造任何指标。
 * 所有统计口径复用 Phase 3B-2~6 已验收纯函数（见 state/reportStats.ts）。
 *
 * PDF 导出：不引入新依赖；点击 Export PDF 设置包含 batch_id 的 document.title
 * 后调用 window.print()，由专用 @media print 样式只保留报告正文，
 * 提示用户在打印对话框选择 Save as PDF。
 */
import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import {
  ChevronRight, Download, ExternalLink, FileBarChart, FileSpreadsheet, RefreshCw,
} from 'lucide-react'
import { PageHeader } from '../components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '../components/common/States'
import { STATUS_LABEL } from '../state/batchStore'
import { formatPercent } from '../state/overviewStats'
import {
  REPORT_ALERT_LIMIT, REPORT_EVIDENCE_LIMIT, REPORT_RANK_LIMIT,
} from '../state/reportStats'
import type {
  ReportAspectRankRow, ReportIssueAlertRow, ReportTaskRow,
} from '../state/reportStats'
import { useReportData } from '../state/useReportData'
import type { ReportPhase } from '../state/useReportData'
import type { AlertStatus } from '../state/alertStatusStore'
import type { Sentiment } from '../types/api'

const ALERT_STATUS_EN: Record<AlertStatus, string> = {
  pending: 'Pending',
  in_progress: 'In Progress',
  resolved: 'Resolved',
}

const SENTIMENT_LABEL: Record<Sentiment, string> = {
  positive: 'Positive',
  negative: 'Negative',
  neutral: 'Neutral',
  conflict: 'Conflict',
}

const PHASE_LABEL: Record<ReportPhase, string> = {
  no_report: 'No Report',
  loading: 'Loading',
  ready: 'Ready',
  error: 'Error',
  pending: 'Pending',
  empty: 'Empty',
}

function Kpi({
  label, value, hint, accent = false,
}: { label: string; value: string | number; hint?: string; accent?: boolean }) {
  return (
    <div className={`metric-card card${accent ? ' metric-card--accent' : ''}`}>
      <div className="metric-card__label">{label}</div>
      <div className="metric-card__value">{value}</div>
      {hint && <div className="metric-card__hint">{hint}</div>}
    </div>
  )
}

function RankTable({
  rows, sentiment,
}: { rows: ReportAspectRankRow[]; sentiment: 'positive' | 'negative' }) {
  if (rows.length === 0) {
    return (
      <div className="batch-hint">
        No {sentiment === 'positive' ? 'Positive' : 'Negative'} aspects were identified in this batch.
      </div>
    )
  }
  return (
    <div className="report-table-wrap">
      <table className="overview-table">
        <thead>
          <tr>
            <th>Aspect</th>
            <th>{sentiment === 'positive' ? 'Positive Instances' : 'Negative Instances'}</th>
            {sentiment === 'negative' && <th>Negative Reviews</th>}
            <th>Total Instances</th>
            <th>{sentiment === 'positive' ? 'Positive Ratio' : 'Negative Ratio'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.aspect}>
              <td><span className="aspect-tag">{row.aspect}</span></td>
              <td>{row.instances}</td>
              {sentiment === 'negative' && <td>{row.reviewCount}</td>}
              <td>{row.totalInstances}</td>
              <td>{formatPercent(row.ratio)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function AlertTable({ rows }: { rows: ReportIssueAlertRow[] }) {
  if (rows.length === 0) {
    return <div className="batch-hint">No issue alerts were triggered for this batch.</div>
  }
  return (
    <div className="report-table-wrap">
      <table className="overview-table">
        <thead>
          <tr>
            <th>Aspect</th>
            <th>Status</th>
            <th>Negative Reviews</th>
            <th>Negative Instances</th>
            <th>Negative Ratio</th>
            <th>Evidence</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.aspect}>
              <td><span className="aspect-tag">{row.aspect}</span></td>
              <td><span className={`status-chip status-chip--${row.status === 'in_progress' ? 'running' : row.status === 'resolved' ? 'completed' : 'pending'}`}>
                {ALERT_STATUS_EN[row.status]}
              </span></td>
              <td>{row.negativeReviews}</td>
              <td>{row.negativeInstances}</td>
              <td>{formatPercent(row.negativeRatio)}</td>
              <td>
                <div className="report-evidence-mini">
                  {row.evidencePreview.map((item) => (
                    <div key={item.review_id}>
                      <code>{item.review_id}</code> {item.text}
                    </div>
                  ))}
                  {row.evidenceCount > row.evidencePreview.length && (
                    <span className="text-muted">+{row.evidenceCount - row.evidencePreview.length} more</span>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TaskTable({ rows }: { rows: ReportTaskRow[] }) {
  if (rows.length === 0) {
    return <div className="batch-hint">No action tasks are linked to this batch.</div>
  }
  return (
    <div className="report-table-wrap">
      <table className="overview-table">
        <thead>
          <tr>
            <th>Title</th>
            <th>Priority</th>
            <th>Assignee</th>
            <th>Status</th>
            <th>Due Date</th>
            <th>Source Aspect</th>
            <th>Resolution</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.title}</td>
              <td><span className={`task-chip task-chip--priority-${row.priority}`}>{row.priority}</span></td>
              <td>{row.assignee || 'Unassigned'}</td>
              <td><span className={`task-chip task-chip--${row.status}`}>{row.status.replace('_', ' ')}</span></td>
              <td>
                {row.dueDate || 'No due date'}
                {(row.dueState === 'overdue' || row.dueState === 'due_soon') && (
                  <span className={`task-chip task-chip--due-${row.dueState}`}>
                    {row.dueState === 'overdue' ? 'Overdue' : 'Due Soon'}
                  </span>
                )}
              </td>
              <td>{row.sourceAspect ?? '—'}</td>
              <td>{row.resolution || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function Reports() {
  const navigate = useNavigate()
  const {
    batches, selectedBatchId, setSelectedBatchId, reportPhase, report,
    loadError, notice, currentBatch, reviewCount, currentStatus, generate, retry,
  } = useReportData()

  const exportPdf = useCallback(() => {
    if (!report) return
    const originalTitle = document.title
    document.title = `Restaurant_Insight_Report_${report.batchId}`
    const restore = () => {
      document.title = originalTitle
      window.removeEventListener('afterprint', restore)
    }
    window.addEventListener('afterprint', restore)
    window.print()
    // 部分无打印对话框环境不触发 afterprint，兜底恢复标签标题。
    window.setTimeout(restore, 8000)
  }, [report])

  const go = useCallback((path: string) => {
    navigate(path)
  }, [navigate])

  const openBatch = (path: string, extra?: Record<string, string>) => {
    if (!selectedBatchId) return
    const params = new URLSearchParams()
    params.set('batch_id', selectedBatchId)
    for (const [key, value] of Object.entries(extra ?? {})) params.set(key, value)
    go(`${path}?${params.toString()}`)
  }

  return (
    <div className="page-stack">
      <div className="no-print">
        <PageHeader
          eyebrow="REPORTS"
          title="Reports"
          description="Generate and export restaurant insight reports from analyzed restaurant reviews."
        />
      </div>

      <section className="card batch-focus report-toolbar" aria-label="报告批次选择">
        <div className="batch-focus__head">
          <div>
            <div className="batch-focus__eyebrow">REPORT SOURCE</div>
            <h2 className="batch-focus__title">选择分析批次</h2>
          </div>
          <div className="batch-focus__actions">
            <label className="batch-select-wrap">
              <span>批次</span>
              <select
                className="batch-select"
                value={selectedBatchId ?? ''}
                onChange={(event) => setSelectedBatchId(event.target.value)}
              >
                {batches.length === 0 && <option value="">暂无批次</option>}
                {batches.map((batch) => (
                  <option key={batch.batch_id} value={batch.batch_id}>
                    {batch.file_name} · {batch.batch_id}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn--primary"
              onClick={generate}
              disabled={!selectedBatchId || reportPhase === 'loading'}
            >
              <FileBarChart size={14} /> Generate Report
            </button>
            <button type="button" className="btn btn--secondary" onClick={retry} disabled={!selectedBatchId}>
              <RefreshCw size={14} /> Retry
            </button>
          </div>
        </div>
        {batches.length > 0 && (
          <div className="batch-meta-grid">
            <div className="batch-meta-item">
              <span><FileSpreadsheet size={13} /> 文件名</span>
              <b title={currentBatch?.file_name}>{currentBatch?.file_name ?? '—'}</b>
            </div>
            <div className="batch-meta-item">
              <span>batch_id</span>
              <b><code className="batch-code">{selectedBatchId ?? '—'}</code></b>
            </div>
            <div className="batch-meta-item">
              <span>创建时间（后端）</span>
              <b>{report?.metadata.batchCreatedAt ?? '—'}</b>
            </div>
            <div className="batch-meta-item">
              <span>评论数量</span>
              <b>{reviewCount === null ? '—' : reviewCount}</b>
            </div>
            <div className="batch-meta-item">
              <span>批次状态</span>
              <b>
                <span className={`status-chip status-chip--${currentStatus}`}>
                  {STATUS_LABEL[currentStatus] ?? currentStatus}
                </span>
              </b>
            </div>
            <div className="batch-meta-item">
              <span>报告状态</span>
              <b><span className="chip">{PHASE_LABEL[reportPhase]}</span></b>
            </div>
          </div>
        )}
      </section>

      {batches.length === 0 && (
        <section className="card section-card">
          <EmptyState
            title="No analyzed batch available"
            description="上传评论 CSV 并完成分析后，即可在此生成经营分析报告。"
            action={
              <button type="button" className="btn btn--primary" onClick={() => go('/data')}>
                前往 Data Management <ChevronRight size={14} />
              </button>
            }
          />
        </section>
      )}

      {batches.length > 0 && reportPhase === 'no_report' && (
        <section className="card section-card">
          <EmptyState
            title="No Report"
            description="选择一个已完成的批次，点击 Generate Report 以真实数据生成报告。"
          />
        </section>
      )}

      {reportPhase === 'loading' && (
        <section className="card section-card">
          <LoadingState
            title="正在生成报告"
            description="从后端读取批次状态与完整结果，并合并本地提醒状态与人工任务；不显示虚构进度。"
          />
        </section>
      )}

      {reportPhase === 'error' && (
        <section className="card section-card">
          <ErrorState
            title="报告数据读取失败"
            description={loadError ?? '未知错误'}
            onRetry={retry}
          />
        </section>
      )}

      {reportPhase === 'pending' && (
        <section className="card section-card">
          <EmptyState
            title="批次尚未完成"
            description={notice ?? 'pending / running / failed 批次不能生成正式报告。'}
            action={<button type="button" className="btn btn--secondary" onClick={retry}>重新检查</button>}
          />
        </section>
      )}

      {reportPhase === 'empty' && report && (
        <section className="card section-card">
          <EmptyState
            title="本批次没有可分析的方面反馈"
            description={`${report.summary.totalReviews} 条评论仍计入总数，但没有 aspect 实例，情感占比显示为 —。任务与提醒仍按真实状态呈现。`}
          />
        </section>
      )}

      {(reportPhase === 'ready' || reportPhase === 'empty') && report && (
        <>
          <div className="report-actions report-toolbar">
            <button type="button" className="btn btn--primary" onClick={exportPdf}>
              <Download size={14} /> Export PDF
            </button>
            <span className="report-actions__hint">
              在打印对话框中选择 “Save as PDF”；文件名默认为 Restaurant_Insight_Report_{report.batchId}.pdf。
            </span>
          </div>

          <article className="report-print-area">
            <header className="report-cover">
              <div className="report-cover__brand">Restaurant Insight</div>
              <h1 className="report-cover__title">Restaurant Insight Report</h1>
              <div className="report-cover__meta">
                <span>Batch ID: <code>{report.batchId}</code></span>
                <span>Created At: {report.metadata.batchCreatedAt}</span>
                <span>Generated At: {report.metadata.generatedAt}</span>
                <span>Reviews: {report.summary.totalReviews}</span>
              </div>
            </header>

            <section className="card section-card report-section">
              <div className="section-card__head">
                <div>
                  <h2 className="section-card__title">Executive Summary</h2>
                </div>
                <span className="chip">Model: {report.metadata.modelName}</span>
              </div>
              <div className="metric-grid">
                <Kpi label="Total Reviews" value={report.summary.totalReviews} accent />
                <Kpi label="Aspect Instances" value={report.summary.aspectInstances} />
                <Kpi label="Distinct Aspects" value={report.summary.distinctAspects} />
                <Kpi label="Positive Feedback" value={formatPercent(report.summary.sentimentRatios.positive)} hint={`${report.summary.sentimentCounts.positive} 实例`} />
                <Kpi label="Negative Feedback" value={formatPercent(report.summary.sentimentRatios.negative)} hint={`${report.summary.sentimentCounts.negative} 实例`} />
                <Kpi label="Neutral Feedback" value={formatPercent(report.summary.sentimentRatios.neutral)} hint={`${report.summary.sentimentCounts.neutral} 实例`} />
                <Kpi label="Conflict" value={formatPercent(report.summary.sentimentRatios.conflict)} hint={`${report.summary.sentimentCounts.conflict} 实例`} />
              </div>
              <p className="report-summary-text">{report.summary.autoSummary}</p>
            </section>

            <section className="card section-card report-section">
              <div className="section-card__head">
                <div>
                  <h2 className="section-card__title">Sentiment Distribution</h2>
                </div>
              </div>
              {report.summary.aspectInstances === 0 ? (
                <div className="batch-hint">No aspect instances available for sentiment distribution.</div>
              ) : (
                <>
                  <div className="report-chart">
                    <ResponsiveContainer width="100%" height={200}>
                      <BarChart data={report.sentiments} margin={{ top: 4, right: 20, bottom: 4, left: 4 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e9f0" />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#5a6678' }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#8b96a7' }} />
                        <Tooltip formatter={(value: number) => `${value} 个实例`} />
                        <Bar dataKey="count" radius={[4, 4, 0, 0]} barSize={42}>
                          {report.sentiments.map((entry) => (
                            <Cell key={entry.key} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="sentiment-counts">
                    {report.sentiments.map((entry) => (
                      <div key={entry.key} className="sentiment-count">
                        <span style={{ background: entry.color }} />
                        {entry.label} · {entry.count} 实例 · {formatPercent(entry.ratio)}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>

            <section className="card section-card report-section">
              <div className="section-card__head">
                <div>
                  <h2 className="section-card__title">Aspect Performance</h2>
                </div>
                <span className="chip">TOP {REPORT_RANK_LIMIT}</span>
              </div>
              <h3 className="report-subtitle">Positive Feedback TOP</h3>
              <RankTable rows={report.positiveTop} sentiment="positive" />
              <h3 className="report-subtitle">Negative Feedback TOP</h3>
              <RankTable rows={report.negativeTop} sentiment="negative" />
              <button type="button" className="text-link no-print" onClick={() => openBatch('/aspects')}>
                查看完整 Aspect Analysis <ExternalLink size={13} />
              </button>
            </section>

            <section className="card section-card report-section">
              <div className="section-card__head">
                <div>
                  <h2 className="section-card__title">Issue Alerts</h2>
                </div>
                <span className="chip">
                  {report.alerts.total} 触发 · {report.alerts.pending} 待处理 / {report.alerts.inProgress} 处理中 / {report.alerts.resolved} 已解决
                </span>
              </div>
              <AlertTable rows={report.alerts.rows} />
              {report.alerts.total > REPORT_ALERT_LIMIT && (
                <div className="batch-hint">显示前 {REPORT_ALERT_LIMIT} 条，共 {report.alerts.total} 条提醒。</div>
              )}
              <button type="button" className="text-link no-print" onClick={() => openBatch('/alerts')}>
                查看 Issue Alerts <ExternalLink size={13} />
              </button>
            </section>

            <section className="card section-card report-section">
              <div className="section-card__head">
                <div>
                  <h2 className="section-card__title">Action Tracking</h2>
                </div>
                <span className="chip">
                  Total {report.actions.total} · To Do {report.actions.todo} · In Progress {report.actions.inProgress} · Completed {report.actions.completed}
                </span>
              </div>
              <div className="report-action-kpis">
                <span className="task-chip task-chip--due-overdue">Overdue {report.actions.overdue}</span>
                <span className="task-chip task-chip--due-due_soon">Due Soon {report.actions.dueSoon}</span>
              </div>
              <TaskTable rows={report.actions.tasks} />
              <button type="button" className="text-link no-print" onClick={() => openBatch('/actions')}>
                查看 Action Tracking <ExternalLink size={13} />
              </button>
            </section>

            <section className="card section-card report-section">
              <div className="section-card__head">
                <div>
                  <h2 className="section-card__title">Review Evidence</h2>
                </div>
                <span className="chip">最多 {REPORT_EVIDENCE_LIMIT} 条</span>
              </div>
              {report.evidence.length === 0 ? (
                <div className="batch-hint">No linked review evidence available for this report.</div>
              ) : (
                <div className="report-evidence-list">
                  {report.evidence.map((item) => (
                    <div key={`${item.review_id}-${item.aspect}`} className="report-evidence-card">
                      <div className="report-evidence-card__head">
                        <code>{item.review_id}</code>
                        <span className="aspect-tag">{item.aspect}</span>
                        <span className={`status-chip status-chip--${item.sentiment === 'negative' ? 'failed' : 'completed'}`}>
                          {SENTIMENT_LABEL[item.sentiment]}
                        </span>
                      </div>
                      <p>{item.text}</p>
                    </div>
                  ))}
                </div>
              )}
              <button type="button" className="text-link no-print" onClick={() => openBatch('/reviews')}>
                在 Review Explorer 查看全部评论 <ExternalLink size={13} />
              </button>
            </section>

            <section className="card section-card report-section">
              <div className="section-card__head">
                <div>
                  <h2 className="section-card__title">Report Metadata</h2>
                </div>
              </div>
              <div className="report-meta-grid">
                <div><span>Report Title</span><b>{report.metadata.title}</b></div>
                <div><span>Batch ID</span><b><code>{report.metadata.batchId}</code></b></div>
                <div><span>Batch Created At</span><b>{report.metadata.batchCreatedAt}</b></div>
                <div><span>Report Generated At</span><b>{report.metadata.generatedAt}</b></div>
                <div><span>Total Reviews</span><b>{report.metadata.totalReviews}</b></div>
                <div><span>Model Name</span><b>{report.metadata.modelName}</b></div>
                <div><span>Checkpoint SHA-256</span><b className="report-sha">{report.metadata.checkpointSha256}</b></div>
                <div><span>SHA 来源</span><b>{report.metadata.shaSource === 'health' ? '后端 health 实时返回' : '项目登记值（health 不可用）'}</b></div>
              </div>
            </section>
          </article>
        </>
      )}
    </div>
  )
}
