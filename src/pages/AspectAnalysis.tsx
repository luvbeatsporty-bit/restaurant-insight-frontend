/**
 * Aspect Analysis（Phase 3B-5）：真实方面反馈分析页面。
 *
 * 数据来源：GET /api/jobs/{batch_id}/result（完整 results[].aspects，前端全量统计）。
 * /api/stats 仅用于回填 approx_category 规则近似标注，不作为完整方面数据唯一来源。
 *
 * 口径：
 * - aspect 按模型抽取的原始字符串精确聚合，不合并大小写、同义词或标准分类。
 * - 四类 sentiment 分开统计，占比统一以该 aspect 全部实例数为分母；Conflict 单独展示。
 * - 实例数与评论数严格区分；Negative 评论数按 review_id 去重。
 *
 * 禁止：静态 demo 数据、Test 数据、confidence、顾客画像、严重/紧急等级。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import {
  ChevronRight, ExternalLink, FileSpreadsheet, MessageSquareText, Plus, RefreshCw,
} from 'lucide-react'
import { PageHeader } from '../components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '../components/common/States'
import {
  computeAspectAnalysis, DETAIL_EVIDENCE_LIMIT, findAspectDetail, previewEvidence,
  SENTIMENT_KEYS,
} from '../state/aspectAnalysisStats'
import type { AspectRow, SentimentCounts } from '../state/aspectAnalysisStats'
import { formatPercent } from '../state/overviewStats'
import { buildActionCreateUrl } from '../state/actionTaskRules'
import { SENTIMENT_LABEL } from '../state/reviewFilters'
import {
  formatCreatedAt, loadSelectedBatchId, saveSelectedBatchId, STATUS_LABEL,
} from '../state/batchStore'
import { useBatches } from '../state/useBatches'
import { useOverviewData } from '../state/useOverviewData'
import type { Sentiment } from '../types/api'

const SENTIMENT_META: Record<Sentiment, { label: string; color: string }> = {
  positive: { label: 'Positive 正面', color: '#16a34a' },
  negative: { label: 'Negative 负面', color: '#dc2626' },
  neutral: { label: 'Neutral 中性', color: '#94a3b8' },
  conflict: { label: 'Conflict 冲突', color: '#7c3aed' },
}

const TOP_LIMIT = 10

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

function SentimentCountsLine({ counts }: { counts: SentimentCounts }) {
  return (
    <div className="sentiment-counts aspect-sentiment-line">
      {SENTIMENT_KEYS.map((key) => (
        <span key={key} className={`sentiment-${key}`}>
          {SENTIMENT_META[key].label.split(' ')[0]} {counts[key]}
        </span>
      ))}
    </div>
  )
}

function reviewsLink(batchId: string, aspect: string, sentiment?: Sentiment): string {
  const params = new URLSearchParams()
  params.set('batch_id', batchId)
  params.set('aspect', aspect)
  if (sentiment) params.set('sentiment', sentiment)
  return `/reviews?${params.toString()}`
}

export default function AspectAnalysis() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const routeBatchId = searchParams.get('batch_id')?.trim() || null
  const routeAspect = searchParams.get('aspect')
  const { batches, refreshing } = useBatches()

  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(
    () => routeBatchId ?? loadSelectedBatchId(),
  )
  const [selectedAspect, setSelectedAspect] = useState<string | null>(routeAspect)
  const [showAllMentions, setShowAllMentions] = useState(false)

  const data = useOverviewData(selectedBatchId)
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

  // 路由 aspect 变化时同步选中项；用户主动切换批次由 handleBatchChange 清空选中 aspect，
  // 避免初次挂载（携带 aspect 参数进入）时误清除路由指定项。
  useEffect(() => { setSelectedAspect(routeAspect) }, [routeAspect])

  const summary = useMemo(
    () => (data.result ? computeAspectAnalysis(data.result.results, data.stats?.stats) : null),
    [data.result, data.stats],
  )

  const detail = useMemo(
    () => findAspectDetail(summary, selectedAspect),
    [summary, selectedAspect],
  )

  const visibleMentions = useMemo(() => {
    if (!summary) return []
    return showAllMentions ? summary.mentionRanking : summary.mentionRanking.slice(0, TOP_LIMIT)
  }, [summary, showAllMentions])

  // 情感分布：100% 堆叠，宽度统一便于比较分布；tooltip 显示真实实例数。
  const chartData = useMemo(() => {
    if (!summary) return []
    return summary.mentionRanking.map((row) => ({
      aspect: row.aspect,
      positive: (row.ratios.positive ?? 0) * 100,
      negative: (row.ratios.negative ?? 0) * 100,
      neutral: (row.ratios.neutral ?? 0) * 100,
      conflict: (row.ratios.conflict ?? 0) * 100,
      total: row.count,
    }))
  }, [summary])

  const handleBatchChange = useCallback((batchId: string) => {
    setSelectedBatchId(batchId)
    setSelectedAspect(null)
    setShowAllMentions(false)
    const next = new URLSearchParams()
    next.set('batch_id', batchId)
    setSearchParams(next, { replace: true })
  }, [setSearchParams])

  // 点击 aspect：选中并在详情区展示；同时写入路由，便于分享与刷新恢复。
  const selectAspect = useCallback((aspect: string) => {
    setSelectedAspect(aspect)
    const next = new URLSearchParams(searchParams)
    if (selectedBatchId) next.set('batch_id', selectedBatchId)
    next.set('aspect', aspect)
    setSearchParams(next, { replace: true })
  }, [searchParams, selectedBatchId, setSearchParams])

  const clearAspectSelection = useCallback(() => {
    setSelectedAspect(null)
    const next = new URLSearchParams(searchParams)
    next.delete('aspect')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  const reviewCount = data.result?.results.length ?? data.job?.total ?? currentBatch?.review_count ?? null
  const currentStatus = data.job?.status ?? currentBatch?.status ?? 'unknown'
  const failure = Boolean(data.error) || data.job?.status === 'failed'
  const failureText = data.error || data.job?.error || '未知错误'
  const hasData = Boolean(data.result)

  const warnings: string[] = []
  if (routeBatchId && batches.length > 0 &&
      !batches.some((batch) => batch.batch_id === routeBatchId)) {
    warnings.push(
      `路由 batch_id「${routeBatchId}」不在本地批次记录中，已使用当前保存的批次。请从 Overview 重新点击进入，或在数据管理中登记该批次。`,
    )
  }
  if (routeAspect && hasData && summary && !summary.rows.some((row) => row.aspect === routeAspect)) {
    warnings.push(
      `aspect 参数「${routeAspect}」在当前批次原始 aspect 中不存在，未选中任何方面；可清除该参数或重新选择。`,
    )
  }

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="ANALYTICS"
        title="方面分析"
        description="Understand how customers feel about each aspect of your restaurant — food, service, staff, ambience, price, menu, delivery and reservation. 基于当前批次真实 E3-A 推理结果的原始 aspect 分析。"
      />

      {batches.length === 0 ? (
        <section className="card section-card">
          <EmptyState
            title="还没有可分析的批次"
            description="上传评论 CSV 并完成真实 E3-A 分析后，这里会展示方面提及频率、情感分布与真实评论证据。"
            action={<Link to="/" className="btn btn--primary">前往经营概览上传</Link>}
          />
        </section>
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
              <div className="batch-meta-item">
                <span>aspect 实例</span>
                <b>{summary?.totalAspects ?? '—'}</b>
              </div>
              <div className="batch-meta-item">
                <span>aspect 种类</span>
                <b>{summary?.uniqueAspectCount ?? '—'}</b>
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
                description="从后端获取任务状态、完整评论结果与统计，不使用本地缓存或 demo 数据。"
              />
            </section>
          ) : failure ? (
            <section className="card section-card">
              <ErrorState title="当前批次结果读取失败" description={failureText} onRetry={data.reload} />
            </section>
          ) : data.notice ? (
            <section className="card section-card">
              <LoadingState title="批次尚未完成" description={data.notice} />
            </section>
          ) : !hasData || !summary ? (
            <section className="card section-card">
              <EmptyState title="暂无可展示的真实结果" description="该批次没有可用的完整结果，请重新分析或切换批次。" />
            </section>
          ) : summary.totalReviews === 0 ? (
            <section className="card section-card">
              <EmptyState title="该批次没有可分析评论" description="CSV 解析后没有评论记录；请上传包含评论文本的 CSV。" />
            </section>
          ) : summary.isEmpty ? (
            <section className="card section-card">
              <EmptyState
                title="当前批次没有抽取到 aspect"
                description="评论仍计入总数，但不显示任何情感比例或排名，以免误导。没有抽取到 aspect 不等于顾客没有反馈，可能与评论语言（模型主要面向英文）、评论长度或模型抽取能力有关。"
              />
            </section>
          ) : (
            <>
              <section className="aspect-kpi-grid" aria-label="方面分析指标">
                <MetricCard label="Aspect 实例总数" value={summary.totalAspects} accent />
                <MetricCard label="原始 aspect 种类" value={summary.uniqueAspectCount} />
                <MetricCard label="含 Positive 的 aspect" value={summary.positiveAspectCount} />
                <MetricCard label="含 Negative 的 aspect" value={summary.negativeAspectCount} />
                <MetricCard label="Negative 评论数" value={summary.negativeReviewCount} />
              </section>

              <section className="card section-card">
                <div className="section-card__head">
                  <div>
                    <h2 className="section-card__title">方面提及频率排名</h2>
                  </div>
                  <span className="chip">共 {summary.uniqueAspectCount} 个原始 aspect</span>
                </div>
                <div className="overview-table-wrap">
                  <table className="overview-table">
                    <thead>
                      <tr>
                        <th>原始 aspect</th>
                        <th>总提及实例</th>
                        <th>Positive</th>
                        <th>Negative</th>
                        <th>Neutral</th>
                        <th>Conflict</th>
                        <th>规则近似</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {visibleMentions.map((row) => (
                        <tr
                          key={row.aspect}
                          className={`aspect-rank-row${selectedAspect === row.aspect ? ' aspect-rank-row--selected' : ''}`}
                          onClick={() => selectAspect(row.aspect)}
                        >
                          <td><b>{row.aspect}</b></td>
                          <td><b>{row.count}</b></td>
                          <td className="sentiment-positive">{row.sentiments.positive}</td>
                          <td className="sentiment-negative">{row.sentiments.negative}</td>
                          <td>{row.sentiments.neutral}</td>
                          <td className="sentiment-conflict">{row.sentiments.conflict}</td>
                          <td>
                            {row.approxCategory ? (
                              <span className="approx-chip" title={`category_source=${row.categorySource ?? 'unknown'}`}>
                                近似：{row.approxCategory}
                              </span>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn--ghost"
                              onClick={(event) => { event.stopPropagation(); navigate(reviewsLink(selectedBatchId ?? '', row.aspect)) }}
                            >
                              查看评论 <ChevronRight size={13} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {summary.uniqueAspectCount > TOP_LIMIT && (
                  <button type="button" className="text-link" onClick={() => setShowAllMentions((value) => !value)}>
                    {showAllMentions ? '收起' : `展开全部 ${summary.uniqueAspectCount} 个 aspect`}
                  </button>
                )}
              </section>

              <section className="card section-card">
                <div className="section-card__head">
                  <div>
                    <h2 className="section-card__title">各方面情感分布</h2>
                  </div>
                  <span className="chip">Conflict 单独展示</span>
                </div>
                <div className="aspect-chart">
                  <ResponsiveContainer width="100%" height={Math.max(240, chartData.length * 34)}>
                    <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 20, bottom: 4, left: 8 }}>
                      <CartesianGrid horizontal={false} stroke="#e5e9f0" />
                      <XAxis type="number" domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} tick={{ fontSize: 11, fill: '#8b96a7' }} />
                      <YAxis type="category" dataKey="aspect" width={110} tick={{ fontSize: 11, fill: '#5a6678' }} />
                      <Tooltip
                        formatter={(value: number, _name: string, props: { payload?: { total: number } }) => {
                          const total = props?.payload?.total ?? 0
                          const count = Math.round((Number(value) / 100) * total)
                          return `${count} 个实例 · ${Number(value).toFixed(1)}%`
                        }}
                        labelFormatter={(label: string) => `aspect：${label}`}
                      />
                      <Legend formatter={(value: string) => SENTIMENT_META[value as Sentiment]?.label ?? value} />
                      {SENTIMENT_KEYS.map((key) => (
                        <Bar key={key} dataKey={key} stackId="s" fill={SENTIMENT_META[key].color} maxBarSize={24} />
                      ))}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <div className="aspect-top-grid">
                <section className="card section-card">
                  <div className="section-card__head">
                    <div>
                      <h2 className="section-card__title">Positive Feedback TOP</h2>
                    </div>
                  </div>
                  {summary.positiveRanking.length === 0 ? (
                    <EmptyState title="没有 Positive 方面反馈" description="本批次未出现 sentiment=positive 的方面实例。" />
                  ) : (
                    <div className="aspect-top-list">
                      {summary.positiveRanking.slice(0, TOP_LIMIT).map((row, index) => (
                        <button
                          type="button"
                          key={row.aspect}
                          className="aspect-top-row"
                          onClick={() => selectAspect(row.aspect)}
                        >
                          <span className="aspect-top-row__rank">{index + 1}</span>
                          <span className="aspect-top-row__term">{row.aspect}</span>
                          <span className="aspect-top-row__meta">
                            Positive {row.sentiments.positive} · 占比 {formatPercent(row.ratios.positive)} · {row.reviewCount} 条评论
                          </span>
                          <ChevronRight size={14} className="aspect-top-row__chevron" />
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                <section className="card section-card">
                  <div className="section-card__head">
                    <div>
                      <h2 className="section-card__title">Negative Feedback TOP</h2>
                    </div>
                  </div>
                  {summary.negativeRanking.length === 0 ? (
                    <EmptyState title="没有 Negative 方面反馈" description="本批次未出现 sentiment=negative 的方面实例。" />
                  ) : (
                    <div className="aspect-top-list">
                      {summary.negativeRanking.slice(0, TOP_LIMIT).map((row, index) => (
                        <button
                          type="button"
                          key={row.aspect}
                          className="aspect-top-row"
                          onClick={() => selectAspect(row.aspect)}
                        >
                          <span className="aspect-top-row__rank">{index + 1}</span>
                          <span className="aspect-top-row__term">{row.aspect}</span>
                          <span className="aspect-top-row__meta">
                            Negative {row.sentiments.negative} · 占比 {formatPercent(row.ratios.negative)} · {row.negativeReviewCount} 条不同评论
                          </span>
                          <ChevronRight size={14} className="aspect-top-row__chevron" />
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              <section className="card section-card">
                <div className="section-card__head">
                  <div>
                    <h2 className="section-card__title">Aspect 详情与真实评论证据</h2>
                  </div>
                  {selectedAspect && (
                    <button type="button" className="btn btn--secondary" onClick={clearAspectSelection}>
                      清除选择
                    </button>
                  )}
                </div>

                {!selectedAspect ? (
                  <EmptyState
                    title="尚未选择 aspect"
                    description="在提及频率排名、Positive/Negative 排名中点击任一原始 aspect，或从其他页面携带 aspect 参数进入，即可查看该方面的详情与真实评论证据。"
                  />
                ) : !detail ? (
                  <EmptyState
                    title={`当前批次不存在 aspect「${selectedAspect}」`}
                    description="该 aspect 参数可能来自其他批次或已失效；请从本批次排名中重新选择，或点击「清除选择」。"
                    action={<button type="button" className="btn btn--secondary" onClick={clearAspectSelection}>清除选择</button>}
                  />
                ) : (
                  <AspectDetail
                    row={detail}
                    batchId={selectedBatchId ?? ''}
                    onOpenReviews={(sentiment) => navigate(reviewsLink(selectedBatchId ?? '', detail.aspect, sentiment))}
                  />
                )}
              </section>

            </>
          )}
        </>
      )}
    </div>
  )
}

interface AspectDetailProps {
  row: AspectRow
  batchId: string
  onOpenReviews: (sentiment?: Sentiment) => void
}

function AspectDetail({ row, batchId, onOpenReviews }: AspectDetailProps) {
  const navigate = useNavigate()
  const [linkEvidence, setLinkEvidence] = useState(false)
  const preview = previewEvidence(row, DETAIL_EVIDENCE_LIMIT)
  const moreCount = row.evidence.length - preview.length

  return (
    <div className="aspect-detail">
      <div className="aspect-detail__head">
        <div className="aspect-detail__title">
          <b>{row.aspect}</b>
          <span className="chip">原始 aspect</span>
          {row.approxCategory && (
            <span className="approx-chip" title={`category_source=${row.categorySource ?? 'unknown'}`}>
              规则近似：{row.approxCategory}
            </span>
          )}
        </div>
        <div className="aspect-detail__links">
          <button type="button" className="btn btn--ghost" onClick={() => onOpenReviews()}>
            查看全部评论 <ExternalLink size={13} />
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => onOpenReviews('negative')}>
            只看 Negative <ExternalLink size={13} />
          </button>
          <label className="aspect-action-link">
            <input
              type="checkbox"
              checked={linkEvidence}
              onChange={(event) => setLinkEvidence(event.target.checked)}
            />
            <span>关联该 aspect 的评论证据</span>
          </label>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => navigate(buildActionCreateUrl({
              sourceType: 'aspect',
              batchId,
              sourceAspect: row.aspect,
              reviewIds: linkEvidence ? row.evidence.map((item) => item.review_id) : [],
            }))}
          >
            <Plus size={13} /> Create Action
          </button>
        </div>
      </div>

      <div className="aspect-detail__stats">
        <div><span>全部实例</span><b>{row.count}</b></div>
        <div><span>涉及评论</span><b>{row.reviewCount}</b></div>
        <div><span>Negative 评论</span><b>{row.negativeReviewCount}</b></div>
      </div>

      <div className="aspect-detail__ratios">
        {SENTIMENT_KEYS.map((key) => (
          <div key={key} className="aspect-ratio-row">
            <span className="aspect-ratio-row__label" style={{ color: SENTIMENT_META[key].color }}>
              {SENTIMENT_META[key].label}
            </span>
            <span className="aspect-ratio-row__count">{row.sentiments[key]} 个</span>
            <span className="aspect-ratio-row__ratio">{formatPercent(row.ratios[key])}</span>
            <div className="aspect-ratio-row__bar">
              <div style={{ width: `${(row.ratios[key] ?? 0) * 100}%`, background: SENTIMENT_META[key].color }} />
            </div>
          </div>
        ))}
      </div>

      <SentimentCountsLine counts={row.sentiments} />

      <div className="aspect-detail__head aspect-detail__head--evidence">
        <h3 className="aspect-detail__subtitle">真实评论证据（最多展示 {DETAIL_EVIDENCE_LIMIT} 条）</h3>
        <span className="chip">{row.evidence.length} 条相关评论</span>
      </div>
      {row.evidence.length === 0 ? (
        <EmptyState title="没有相关评论证据" description="该 aspect 没有可展示的真实评论。" />
      ) : (
        <div className="aspect-evidence">
          {preview.map((item, index) => (
            <div key={`${item.review_id}-${index}`} className="aspect-evidence__item">
              <div className="aspect-evidence__head">
                <code>{item.review_id}</code>
                {item.tags.map((tag, tagIndex) => (
                  <span
                    key={`${tag.aspect}-${tag.start_offset}-${tagIndex}`}
                    className={`aspect-tag aspect-tag--${tag.sentiment}`}
                  >
                    {tag.aspect} · {SENTIMENT_LABEL[tag.sentiment] ?? tag.sentiment}
                  </span>
                ))}
              </div>
              <p className="aspect-evidence__text">{item.text}</p>
            </div>
          ))}
          {moreCount > 0 && (
            <button type="button" className="text-link" onClick={() => onOpenReviews()}>
              另有 {moreCount} 条相关评论，前往 Review Explorer 查看全部 <ChevronRight size={13} />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
