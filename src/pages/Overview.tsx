/**
 * 经营概览（Phase 3B-2）：所有数值来自当前批次后端 E3-A 真实推理结果。
 *
 * 数据来源：
 * - GET /api/jobs/{id}：批次元信息、状态、失败原因。
 * - GET /api/jobs/{id}/result：完整 results[].aspects，用于前端统计复核。
 * - GET /api/stats/{id}：后端同口径统计 + aspect 的 rule_based_approx 标注。
 *
 * 禁止：静态 demo 数据、伪造 confidence、顾客画像、Conflict 预警。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import {
  ChevronRight, FileSpreadsheet, MessageSquareText, RefreshCw,
} from 'lucide-react'
import { PageHeader } from '../components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '../components/common/States'
import { CsvUploader } from '../components/upload/CsvUploader'
import { BatchList } from '../components/upload/BatchList'
import { BatchResultPanel } from '../components/upload/BatchResultPanel'
import { useApp } from '../state/AppContext'
import {
  clearSelectedBatchId, formatCreatedAt, loadSelectedBatchId, saveSelectedBatchId,
  STATUS_LABEL,
} from '../state/batchStore'
import { computeOverviewStats, formatPercent } from '../state/overviewStats'
import { useBatches } from '../state/useBatches'
import { useOverviewData } from '../state/useOverviewData'
import { useUploadFlow } from '../state/useUploadFlow'
import type { Sentiment } from '../types/api'

const SENTIMENT_META: Record<Sentiment, { label: string; color: string }> = {
  positive: { label: 'Positive 正面', color: '#16a34a' },
  negative: { label: 'Negative 负面', color: '#dc2626' },
  neutral: { label: 'Neutral 中性', color: '#94a3b8' },
  conflict: { label: 'Conflict 冲突', color: '#7c3aed' },
}

const TOP_ASPECT_LIMIT = 12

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

export default function Overview() {
  const navigate = useNavigate()
  const { health, healthLoading, healthError, showToast } = useApp()
  const { batches, refreshing, refresh } = useBatches()
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(() => loadSelectedBatchId())
  const [showAllAspects, setShowAllAspects] = useState(false)
  const [showRawResult, setShowRawResult] = useState(false)

  const onChanged = useCallback((batchId?: string) => {
    if (batchId) setSelectedBatchId(batchId)
    void refresh()
  }, [refresh])

  const { state, run } = useUploadFlow(onChanged)
  const data = useOverviewData(selectedBatchId)

  // 当前批次跟随 localStorage 选中项；批次列表后端复核后若发现失效 id，自动落到首个真实批次。
  useEffect(() => {
    if (batches.length === 0) {
      if (selectedBatchId !== null) setSelectedBatchId(null)
      return
    }
    if (!selectedBatchId || !batches.some((batch) => batch.batch_id === selectedBatchId)) {
      setSelectedBatchId(batches[0].batch_id)
    }
  }, [batches, selectedBatchId])

  useEffect(() => {
    if (selectedBatchId) saveSelectedBatchId(selectedBatchId)
    else clearSelectedBatchId()
  }, [selectedBatchId])

  useEffect(() => {
    setShowAllAspects(false)
    setShowRawResult(false)
  }, [selectedBatchId])

  const currentBatch = batches.find((batch) => batch.batch_id === selectedBatchId) ?? null
  const reviewCount = data.result?.results.length ?? currentBatch?.review_count ?? null
  const currentStatus = data.job?.status ?? currentBatch?.status ?? 'unknown'

  const overview = useMemo(
    () => (data.result ? computeOverviewStats(data.result.results, data.stats?.stats) : null),
    [data.result, data.stats],
  )

  const sentimentChartData = useMemo(() => {
    if (!overview) return []
    return (['positive', 'negative', 'neutral'] as Sentiment[]).map((key) => ({
      key,
      name: SENTIMENT_META[key].label,
      count: overview.sentimentCounts[key],
      ratio: overview.sentimentRatios[key] ?? 0,
    }))
  }, [overview])

  const visibleAspectRows = useMemo(() => {
    if (!overview) return []
    return showAllAspects ? overview.aspectRows : overview.aspectRows.slice(0, TOP_ASPECT_LIMIT)
  }, [overview, showAllAspects])

  const modelReady = health?.status === 'ok' && health.model_loaded

  function handleFile(file: File) {
    void run(file).then((id) => {
      if (id) showToast(`批次 ${id} 分析完成，Overview 已切换到该批次`)
    })
  }

  function goToReviews(aspect: string, sentiment?: Sentiment) {
    if (!currentBatch) return
    const params = new URLSearchParams()
    params.set('batch_id', currentBatch.batch_id)
    params.set('aspect', aspect)
    if (sentiment) params.set('sentiment', sentiment)
    navigate(`/reviews?${params.toString()}`)
  }

  const failure = Boolean(data.error) || data.job?.status === 'failed' || currentBatch?.status === 'failed'
  const failureText = data.error || data.notice || currentBatch?.error || '未知错误'

  const uploadSection = (expanded: boolean) => (
    <section className="card section-card">
      <div className="section-card__head">
        <div>
          <h2 className="section-card__title">上传评论 CSV</h2>
        </div>
        <span className="chip">E3-A 真实推理</span>
      </div>
      <CsvUploader
        phase={state.phase}
        message={state.message}
        error={state.error}
        onFile={handleFile}
        disabled={!modelReady}
      />
      {expanded && !modelReady && !healthLoading && (
        <div className="flow-alert flow-alert--error" role="alert">
          模型未连接，无法启动分析。请先确认后端 FastAPI 已在 8000 端口运行。
        </div>
      )}
    </section>
  )

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="WORKSPACE"
        title="经营概览"
        description="基于当前批次真实 E3-A 推理结果的餐厅经营概览；覆盖菜品、服务、环境等方面与顾客情感分布，所有指标可追溯至上传 CSV 的分析结果。"
      />

      {batches.length === 0 ? (
        <>
          {uploadSection(true)}
          <section className="card section-card">
            <EmptyState
              title="还没有可统计的批次"
              description="上传评论 CSV 并完成分析后，这里会显示真实评论数、方面实例、情感分布与高频反馈。"
            />
          </section>
        </>
      ) : (
        <>
          <section className="card batch-focus">
            <div className="batch-focus__head">
              <div>
                <div className="batch-focus__eyebrow">CURRENT BATCH</div>
                <h2 className="batch-focus__title">当前分析批次</h2>
              </div>
              <div className="batch-focus__actions">
                <label className="batch-select-wrap">
                  <span>切换批次</span>
                  <select
                    className="batch-select"
                    value={selectedBatchId ?? ''}
                    onChange={(event) => setSelectedBatchId(event.target.value)}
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
              </div>
            </div>

            <div className="batch-meta-grid">
              <div className="batch-meta-item">
                <span><FileSpreadsheet size={13} /> 文件名</span>
                <b title={currentBatch?.file_name}>{currentBatch?.file_name ?? '—'}</b>
              </div>
              <div className="batch-meta-item">
                <span><MessageSquareText size={13} /> batch_id</span>
                <b><code className="batch-code">{currentBatch?.batch_id ?? '—'}</code></b>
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

            {currentBatch && (
              <button type="button" className="text-link" onClick={() => setShowRawResult((value) => !value)}>
                {showRawResult ? '收起原始结果' : '查看原始方面结果'}
              </button>
            )}
          </section>

          {showRawResult && currentBatch && (
            <BatchResultPanel batch={currentBatch} onClose={() => setShowRawResult(false)} />
          )}

          {data.loading ? (
            <section className="card section-card">
              <LoadingState title="正在读取真实分析结果" description="从后端获取任务状态、完整结果和统计，不使用本地缓存数值。" />
            </section>
          ) : failure ? (
            <section className="card section-card">
              <ErrorState
                title="当前批次分析失败或数据读取失败"
                description={failureText}
                onRetry={data.reload}
              />
            </section>
          ) : data.notice ? (
            <section className="card section-card">
              <LoadingState title="批次尚未完成" description={data.notice} />
            </section>
          ) : !overview || !data.result ? (
            <section className="card section-card">
              <EmptyState title="暂无可展示统计" description="该批次没有可用的真实结果，请重新分析或切换批次。" />
            </section>
          ) : (
            <>
              <section className="metric-grid" aria-label="核心指标">
                <MetricCard
                  label="分析评论总数"
                  value={overview.totalReviews}
                  accent
                />
                <MetricCard
                  label="抽取方面实例总数"
                  value={overview.totalAspects}
                />
                <MetricCard
                  label="正面方面占比"
                  value={formatPercent(overview.sentimentRatios.positive)}
                />
                <MetricCard
                  label="负面方面占比"
                  value={formatPercent(overview.sentimentRatios.negative)}
                />
              </section>

              {overview.totalAspects === 0 ? (
                <section className="card section-card">
                  <EmptyState
                    title="本批次没有抽取到方面实例"
                    description="评论仍计入总数，但情感比例不适用；不显示 0% 等误导性占比。"
                  />
                </section>
              ) : (
                <div className="grid-2">
                  <section className="card section-card">
                    <div className="section-card__head">
                      <div>
                        <h2 className="section-card__title">情感分布</h2>
                      </div>
                    </div>
                    <div className="sentiment-chart">
                      <ResponsiveContainer width="100%" height={190}>
                        <BarChart
                          data={sentimentChartData}
                          layout="vertical"
                          margin={{ top: 4, right: 24, bottom: 4, left: 4 }}
                        >
                          <CartesianGrid horizontal={false} stroke="#e5e9f0" />
                          <XAxis
                            type="number"
                            domain={[0, 1]}
                            tickFormatter={(value: number) => `${Math.round(value * 100)}%`}
                            tick={{ fontSize: 11, fill: '#8b96a7' }}
                          />
                          <YAxis
                            type="category"
                            dataKey="name"
                            width={104}
                            tick={{ fontSize: 11, fill: '#5a6678' }}
                          />
                          <Tooltip
                            formatter={(value: number) => `${(Number(value) * 100).toFixed(1)}%`}
                            labelFormatter={(label: string) => label}
                          />
                          <Bar dataKey="ratio" radius={[0, 4, 4, 0]} barSize={18}>
                            {sentimentChartData.map((entry) => (
                              <Cell key={entry.key} fill={SENTIMENT_META[entry.key].color} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="sentiment-counts">
                      {sentimentChartData.map((entry) => (
                        <div key={entry.key} className="sentiment-count">
                          <span style={{ background: SENTIMENT_META[entry.key].color }} />
                          {entry.name} · {entry.count} 个 · {formatPercent(entry.ratio)}
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="card section-card">
                    <div className="section-card__head">
                      <div>
                        <h2 className="section-card__title">Conflict 冲突情感</h2>
                      </div>
                    </div>
                    <div className="conflict-panel">
                      <div className="conflict-panel__value" style={{ color: SENTIMENT_META.conflict.color }}>
                        {overview.sentimentCounts.conflict}
                      </div>
                      <div className="conflict-panel__unit">个方面实例</div>
                      <div className="conflict-panel__ratio">
                        占全部方面实例 {formatPercent(overview.sentimentRatios.conflict)}
                      </div>
                    </div>
                  </section>
                </div>
              )}

              <section className="card section-card">
                <div className="section-card__head">
                  <div>
                    <h2 className="section-card__title">方面反馈概览</h2>
                  </div>
                  <span className="chip">{overview.uniqueAspectCount} 个原始 aspect</span>
                </div>

                {overview.aspectRows.length === 0 ? (
                  <EmptyState title="没有 aspect 可供统计" description="本批次所有评论均为空 aspect，原始 aspect 列表为空。" />
                ) : (
                  <>
                    <div className="overview-table-wrap">
                      <table className="overview-table">
                        <thead>
                          <tr>
                            <th>原始 aspect</th>
                            <th>出现次数</th>
                            <th>正面</th>
                            <th>负面</th>
                            <th>中性</th>
                            <th>Conflict</th>
                            <th>正面占比</th>
                            <th>负面占比</th>
                            <th>规则近似</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {visibleAspectRows.map((row) => (
                            <tr key={row.aspect}>
                              <td><b>{row.aspect}</b></td>
                              <td>{row.count}</td>
                              <td className="sentiment-positive">{row.sentiments.positive}</td>
                              <td className="sentiment-negative">{row.sentiments.negative}</td>
                              <td>{row.sentiments.neutral}</td>
                              <td className="sentiment-conflict">{row.sentiments.conflict}</td>
                              <td>{formatPercent(row.positiveRatio)}</td>
                              <td>{formatPercent(row.negativeRatio)}</td>
                              <td>
                                {row.approxCategory ? (
                                  <span
                                    className="approx-chip"
                                    title={`category_source=${row.categorySource ?? 'unknown'}`}
                                  >
                                    近似：{row.approxCategory}
                                  </span>
                                ) : (
                                  <span className="text-muted">未标注</span>
                                )}
                              </td>
                              <td>
                                <button type="button" className="btn btn--ghost" onClick={() => goToReviews(row.aspect)}>
                                  查看评论 <ChevronRight size={13} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {overview.aspectRows.length > TOP_ASPECT_LIMIT && (
                      <button type="button" className="text-link" onClick={() => setShowAllAspects((value) => !value)}>
                        {showAllAspects ? '收起' : `展开全部 ${overview.aspectRows.length} 个 aspect`}
                      </button>
                    )}
                  </>
                )}
              </section>

              <section className="card section-card">
                <div className="section-card__head">
                  <div>
                    <h2 className="section-card__title">高频负面反馈</h2>
                  </div>
                  <span className="chip">原始 aspect</span>
                </div>
                {overview.topNegativeRows.length === 0 ? (
                  <EmptyState title="没有负面方面反馈" description="本批次未出现 sentiment=negative 的方面实例。" />
                ) : (
                  <div className="negative-list">
                    {overview.topNegativeRows.slice(0, 8).map((row) => (
                      <button
                        type="button"
                        key={row.aspect}
                        className="negative-row"
                        onClick={() => goToReviews(row.aspect, 'negative')}
                      >
                        <span className="negative-row__term">{row.aspect}</span>
                        <span className="negative-row__meta">
                          负面 {row.negativeCount} / 共 {row.count} 次 · 方面内负面占比 {formatPercent(row.negativeRatio)}
                        </span>
                        <ChevronRight size={15} className="negative-row__chevron" />
                      </button>
                    ))}
                  </div>
                )}
              </section>

              <details className="upload-details card">
                <summary>上传新批次并分析</summary>
                <div className="upload-details__body">
                  <CsvUploader
                    phase={state.phase}
                    message={state.message}
                    error={state.error}
                    onFile={handleFile}
                    disabled={!modelReady}
                  />
                </div>
              </details>
            </>
          )}

          <section className="card section-card">
            <div className="section-card__head">
              <div>
                <h2 className="section-card__title">最近分析批次</h2>
              </div>
              {refreshing && <span className="chip">后端复核中…</span>}
            </div>
            <BatchList batches={batches} refreshing={refreshing} onOpen={(batch) => setSelectedBatchId(batch.batch_id)} />
          </section>

          {!healthLoading && !modelReady && (
            <div className="notice card" role="alert">
              模型未连接：{healthError || '后端未启动'}。
            </div>
          )}
        </>
      )}
    </div>
  )
}
