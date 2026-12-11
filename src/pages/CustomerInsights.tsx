/**
 * Customer Insights（Phase 3B-8）：从真实评论中发现反馈组合、混合情感与方面共现模式。
 *
 * 唯一业务数据来源：GET /api/jobs/{batch_id}/result（冻结 E3-A 真实推理输出）。
 * 所有统计由 customerInsightsStats.ts 纯函数计算；不重新推理、不读 Test 数据、
 * 不使用静态 demo、不生成顾客画像（年龄/收入/身份/回头客/忠诚度/流失风险）、
 * 不生成 confidence、不把共现解释为因果、不把 Conflict 并入 Negative。
 *
 * 每条洞察均可追溯到真实 review_id / text / aspect / sentiment，并跳转 Review Explorer。
 */
import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import {
  ChevronRight, ExternalLink, FileSpreadsheet, RefreshCw, Sparkles,
} from 'lucide-react'
import { PageHeader } from '../components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '../components/common/States'
import { STATUS_LABEL, formatCreatedAt } from '../state/batchStore'
import { formatPercent } from '../state/overviewStats'
import {
  COOCCURRENCE_TOP_LIMIT, formatInsightPercent, SENTIMENT_LABEL,
} from '../state/customerInsightsStats'
import type {
  CustomerInsights, KeyFeedbackPattern, RepresentativeReview, ReviewProfileCategory,
} from '../state/customerInsightsStats'
import { useCustomerInsightsData } from '../state/useCustomerInsightsData'
import type { InsightsPhase } from '../state/useCustomerInsightsData'
import type { Sentiment } from '../types/api'

const PHASE_LABEL: Record<InsightsPhase, string> = {
  no_insights: 'No Insights',
  loading: 'Loading',
  ready: 'Ready',
  error: 'Error',
  pending: 'Pending',
  empty: 'Empty',
}

const PROFILE_LABEL: Record<ReviewProfileCategory, string> = {
  positive_only: 'Positive-only',
  negative_only: 'Negative-only',
  neutral_only: 'Neutral-only',
  conflict_only: 'Conflict-only',
  mixed_sentiment: 'Mixed Sentiment',
  no_aspect: 'No Aspect',
}

/** Review Explorer 跳转：只传能准确表达的参数，不制造错误筛选 */
function reviewUrl(
  batchId: string,
  opts: { aspect?: string | null; sentiment?: Sentiment | null; noAspect?: boolean } = {},
): string {
  const params = new URLSearchParams()
  params.set('batch_id', batchId)
  if (opts.noAspect) params.set('no_aspect', '1')
  else if (opts.aspect) params.set('aspect', opts.aspect)
  if (opts.sentiment) params.set('sentiment', opts.sentiment)
  return `/reviews?${params.toString()}`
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

function EvidenceCard({
  review, insightLabel, onOpen,
}: { review: RepresentativeReview; insightLabel: string; onOpen: () => void }) {
  return (
    <article className="ci-evidence card">
      <div className="ci-evidence__head">
        <code>{review.review_id}</code>
        <span className="chip chip--filter">{insightLabel}</span>
      </div>
      <p className="ci-evidence__text">{review.text}</p>
      <div className="ci-evidence__tags">
        {review.tags.map((tag, index) => (
          <span
            key={`${tag.aspect}-${tag.sentiment}-${index}`}
            className={`aspect-tag aspect-tag--${tag.sentiment}`}
          >
            {tag.aspect} · {SENTIMENT_LABEL[tag.sentiment]}
          </span>
        ))}
      </div>
      <button type="button" className="ci-evidence__link" onClick={onOpen}>
        在 Review Explorer 查看 <ExternalLink size={12} />
      </button>
    </article>
  )
}

export default function CustomerInsights() {
  const navigate = useNavigate()
  const {
    batches, refreshing, selectedBatchId, setSelectedBatchId, insightsPhase, insights,
    loadError, notice, currentBatch, reviewCount, currentStatus, generate, retry,
  } = useCustomerInsightsData()

  const goReviews = useCallback((url: string) => navigate(url), [navigate])

  const profile = insights?.profile
  const chartData = profile
    ? (['positive_only', 'negative_only', 'neutral_only', 'conflict_only', 'mixed_sentiment', 'no_aspect'] as ReviewProfileCategory[])
      .map((key) => ({
        key,
        label: PROFILE_LABEL[key],
        count: (profile as unknown as Record<string, number>)[({
          positive_only: 'positiveOnlyReviews', negative_only: 'negativeOnlyReviews',
          neutral_only: 'neutralOnlyReviews', conflict_only: 'conflictOnlyReviews',
          mixed_sentiment: 'mixedSentimentReviews', no_aspect: 'noAspectReviews',
        } as Record<ReviewProfileCategory, string>)[key]],
      }))
    : []

  return (
    <div className="page-stack customer-insights">
      <PageHeader
        eyebrow="CUSTOMERS"
        title="Customer Insights"
        description="Discover restaurant customer feedback patterns from real reviews."
      />

      {/* 模块 1：批次选择与顾客反馈概览 */}
      <section className="card section-card">
        <div className="section-card__head">
          <div>
            <h2 className="section-card__title">Batch & Feedback Overview</h2>
          </div>
          <span className="chip">{PHASE_LABEL[insightsPhase]}</span>
        </div>
        <div className="review-filter-grid">
          <label className="review-filter-field">
            <span>分析批次</span>
            <select
              className="batch-select"
              value={selectedBatchId ?? ''}
              onChange={(event) => setSelectedBatchId(event.target.value || null)}
              disabled={refreshing}
            >
              {batches.length === 0 && <option value="">暂无批次</option>}
              {batches.map((batch) => (
                <option key={batch.batch_id} value={batch.batch_id}>
                  {batch.file_name} · {batch.batch_id}
                </option>
              ))}
            </select>
          </label>
          <div className="ci-toolbar-buttons">
            <button
              type="button" className="btn btn--primary"
              onClick={generate} disabled={!selectedBatchId || insightsPhase === 'loading'}
            >
              <Sparkles size={14} /> Generate Insights
            </button>
            <button
              type="button" className="btn btn--secondary"
              onClick={retry} disabled={!selectedBatchId}
            >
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
              <b>{formatCreatedAt(currentBatch?.created_at ?? null)}</b>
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
              <span>Total Reviews</span>
              <b>{reviewCount === null ? '—' : reviewCount}</b>
            </div>
            <div className="batch-meta-item">
              <span>Reviews with Aspects</span>
              <b>{insights ? insights.reviewsWithAspects : '—'}</b>
            </div>
            <div className="batch-meta-item">
              <span>Reviews without Aspects</span>
              <b>{insights ? insights.reviewsWithoutAspects : '—'}</b>
            </div>
          </div>
        )}
      </section>

      {/* 状态区 */}
      {batches.length === 0 && (
        <section className="card section-card">
          <EmptyState
            title="No analyzed batch available"
            description="上传评论 CSV 并完成分析后，即可从真实评论生成餐厅顾客反馈洞察。"
            action={
              <button type="button" className="btn btn--primary" onClick={() => navigate('/data')}>
                前往 Data Management <ChevronRight size={14} />
              </button>
            }
          />
        </section>
      )}
      {batches.length > 0 && insightsPhase === 'no_insights' && (
        <section className="card section-card">
          <EmptyState
            title="No Insights"
            description="选择一个已完成的批次，点击 Generate Insights，从真实评论中计算反馈模式。"
          />
        </section>
      )}
      {insightsPhase === 'loading' && (
        <section className="card section-card">
          <LoadingState
            title="正在生成洞察"
            description="从后端读取批次状态与完整结果，以纯函数计算评论级反馈模式；不显示虚构进度。"
          />
        </section>
      )}
      {insightsPhase === 'error' && (
        <section className="card section-card">
          <ErrorState title="洞察数据读取失败" description={loadError ?? '未知错误'} onRetry={retry} />
        </section>
      )}
      {insightsPhase === 'pending' && (
        <section className="card section-card">
          <EmptyState
            title="批次尚未完成"
            description={notice ?? 'pending / running / failed 批次不能生成正式洞察。'}
            action={<button type="button" className="btn btn--secondary" onClick={retry}>重新检查</button>}
          />
        </section>
      )}
      {insightsPhase === 'empty' && insights && (
        <section className="card section-card">
          <EmptyState
            title="本批次无可分析的方面反馈"
            description={`${insights.totalReviews} 条评论仍计入总数，但没有 aspect 实例，因此无法计算共现、混合情感与方面排名。`}
          />
        </section>
      )}

      {(insightsPhase === 'ready' || insightsPhase === 'empty') && insights && profile && (
        <>
          {/* 模块 2：Review Sentiment Profile */}
          <section className="card section-card">
            <div className="section-card__head">
              <div>
                <h2 className="section-card__title">Review Sentiment Profile</h2>
              </div>
            </div>
            <div className="metric-grid">
              <Kpi label="Positive-only" value={profile.positiveOnlyReviews} hint={formatInsightPercent(insights.profileRatios.positive_only)} accent />
              <Kpi label="Negative-only" value={profile.negativeOnlyReviews} hint={formatInsightPercent(insights.profileRatios.negative_only)} />
              <Kpi label="Neutral-only" value={profile.neutralOnlyReviews} hint={formatInsightPercent(insights.profileRatios.neutral_only)} />
              <Kpi label="Mixed Sentiment" value={profile.mixedSentimentReviews} hint={formatInsightPercent(insights.profileRatios.mixed_sentiment)} />
              <Kpi label="Conflict-containing" value={profile.conflictContainingReviews} />
              <Kpi label="No Aspect" value={profile.noAspectReviews} hint={formatInsightPercent(insights.profileRatios.no_aspect)} />
            </div>
            <div className="ci-chart">
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={chartData} margin={{ top: 4, right: 16, bottom: 4, left: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e9f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#5a6678' }} interval={0} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#8b96a7' }} />
                  <Tooltip formatter={(value: number) => `${value} 条评论`} />
                  <Bar dataKey="count" radius={[4, 4, 0, 0]} barSize={36}>
                    {chartData.map((entry) => (
                      <Cell key={entry.key} fill={entry.key === 'mixed_sentiment' ? '#d97706' : '#3b82f6'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="ci-profile-links">
              <button type="button" className="btn btn--ghost" onClick={() => goReviews(reviewUrl(insights.batchId, { noAspect: true }))}>
                No Aspect 评论 <ExternalLink size={12} />
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => goReviews(reviewUrl(insights.batchId, { sentiment: 'conflict' }))}>
                Conflict-containing 评论 <ExternalLink size={12} />
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => goReviews(reviewUrl(insights.batchId))}>
                全部评论 <ExternalLink size={12} />
              </button>
            </div>
          </section>

          {/* 模块 3：Aspect Co-occurrence */}
          <section className="card section-card">
            <div className="section-card__head">
              <div>
                <h2 className="section-card__title">Aspect Co-occurrence</h2>
              </div>
              <span className="chip">TOP {COOCCURRENCE_TOP_LIMIT} · 共 {insights.cooccurrence.totalPairs} 组</span>
            </div>
            {insights.cooccurrence.topPairs.length === 0 ? (
              <div className="batch-hint">No aspect co-occurrence was found in this batch.</div>
            ) : (
              <>
                <div className="report-table-wrap">
                  <table className="overview-table">
                    <thead>
                      <tr>
                        <th>Aspect Pair</th>
                        <th>Co-mentioned Reviews</th>
                        <th>Share of Reviews</th>
                        <th>真实证据</th>
                      </tr>
                    </thead>
                    <tbody>
                      {insights.cooccurrence.topPairs.map((pair) => (
                        <tr key={pair.key}>
                          <td><span className="aspect-tag">{pair.aspectA}</span> + <span className="aspect-tag">{pair.aspectB}</span></td>
                          <td>{pair.reviewCount}</td>
                          <td>{formatPercent(ratioOf(pair.reviewCount, insights.totalReviews))}</td>
                          <td>
                            <div className="ci-pair-evidence">
                              {pair.evidence.map((ev) => (
                                <button
                                  key={ev.review_id} type="button" className="ci-evidence__link"
                                  onClick={() => goReviews(reviewUrl(insights.batchId, { aspect: pair.aspectA }))}
                                >
                                  <code>{ev.review_id}</code> {truncate(ev.text, 60)} <ExternalLink size={11} />
                                </button>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          {/* 模块 4：Mixed Feedback Insights */}
          <section className="card section-card">
            <div className="section-card__head">
              <div>
                <h2 className="section-card__title">Mixed Feedback Insights</h2>
              </div>
              <span className="chip">{insights.mixed.mixedFeedbackReviews} 条混合评论</span>
            </div>
            <div className="metric-grid">
              <Kpi label="Mixed Feedback" value={insights.mixed.mixedFeedbackReviews} accent />
              <Kpi label="Positive + Negative" value={insights.mixed.positiveNegativeReviews} />
              <Kpi label="Positive + Neutral" value={insights.mixed.positiveNeutralReviews} />
              <Kpi label="Negative + Neutral" value={insights.mixed.negativeNeutralReviews} />
              <Kpi label="含 Conflict 混合" value={insights.mixed.conflictMixedReviews} />
              <Kpi label="三种情感共存" value={insights.mixed.threeSentimentReviews} />
            </div>
            {insights.mixed.reviews.length === 0 ? (
              <div className="batch-hint">No mixed-feedback reviews were identified in this batch.</div>
            ) : (
              <div className="ci-evidence-grid">
                {insights.mixed.reviews.map((review) => (
                  <EvidenceCard
                    key={review.review_id} review={{
                      review_id: review.review_id, text: review.text,
                      insightType: 'mixed', tags: review.tags,
                      relatedAspects: Array.from(new Set(review.tags.map((t) => t.aspect))),
                    }}
                    insightLabel={review.sentiments.map((s) => SENTIMENT_LABEL[s]).join(' + ')}
                    onOpen={() => goReviews(reviewUrl(insights.batchId))}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 模块 5：Key Feedback Patterns */}
          <section className="card section-card">
            <div className="section-card__head">
              <div>
                <h2 className="section-card__title">Key Feedback Patterns</h2>
              </div>
              <span className="chip">{insights.patterns.length} 条观察</span>
            </div>
            {insights.patterns.length === 0 ? (
              <div className="batch-hint">No matching insights for this batch.</div>
            ) : (
              <div className="ci-pattern-list">
                {insights.patterns.map((pattern, index) => (
                  <div key={`${pattern.kind}-${index}`} className="ci-pattern card">
                    <div className="ci-pattern__head">
                      <span className="chip chip--filter">{PATTERN_LABEL[pattern.kind]}</span>
                      {pattern.aspect && <span className="aspect-tag">{pattern.aspect}</span>}
                    </div>
                    <p className="ci-pattern__observation">{pattern.observation}</p>
                    <p className="ci-pattern__stats">{pattern.stats}</p>
                    {pattern.evidenceReviewIds.length > 0 && (
                      <button
                        type="button" className="ci-evidence__link"
                        onClick={() => goReviews(patternUrl(insights.batchId, pattern))}
                      >
                        查看 {pattern.evidenceReviewIds.length} 条相关评论证据 <ExternalLink size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 模块 6：Representative Reviews */}
          <section className="card section-card">
            <div className="section-card__head">
              <div>
                <h2 className="section-card__title">Representative Reviews</h2>
              </div>
            </div>
            {noRepresentatives(insights.representatives) ? (
              <div className="batch-hint">No representative reviews are available for this batch.</div>
            ) : (
              <div className="ci-rep-groups">
                <RepGroup
                  title="Positive Feedback Examples" reviews={insights.representatives.positive}
                  batchId={insights.batchId} onOpen={goReviews}
                />
                <RepGroup
                  title="Negative Feedback Examples" reviews={insights.representatives.negative}
                  batchId={insights.batchId} onOpen={goReviews}
                />
                <RepGroup
                  title="Mixed Feedback Examples" reviews={insights.representatives.mixed}
                  batchId={insights.batchId} onOpen={goReviews}
                />
                <RepGroup
                  title="Frequently Co-mentioned Aspect Examples" reviews={insights.representatives.cooccurrence}
                  batchId={insights.batchId} onOpen={goReviews}
                />
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}

const PATTERN_LABEL: Record<KeyFeedbackPattern['kind'], string> = {
  mentioned: 'Frequently Mentioned',
  negative: 'Frequently Negative',
  positive: 'Frequently Positive',
  cooccurrence: 'Co-mentioned',
  mixed: 'Mixed Feedback',
}

function patternUrl(batchId: string, pattern: KeyFeedbackPattern): string {
  if (pattern.aspect) {
    const parts = pattern.aspect.split(' + ')
    return reviewUrl(batchId, { aspect: parts[0] })
  }
  return reviewUrl(batchId)
}

function ratioOf(count: number, total: number): number | null {
  return total > 0 ? Math.round((count / total) * 10000) / 10000 : null
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function noRepresentatives(rep: CustomerInsights['representatives']): boolean {
  return rep.positive.length + rep.negative.length + rep.mixed.length + rep.cooccurrence.length === 0
}

function RepGroup({
  title, reviews, batchId, onOpen,
}: {
  title: string
  reviews: RepresentativeReview[]
  batchId: string
  onOpen: (url: string) => void
}) {
  if (reviews.length === 0) return null
  return (
    <div className="ci-rep-group">
      <h3 className="ci-rep-group__title">{title}</h3>
      <div className="ci-evidence-grid">
        {reviews.map((review) => (
          <EvidenceCard
            key={`${review.insightType}-${review.review_id}`}
            review={review}
            insightLabel={review.insightType === 'cooccurrence'
              ? review.relatedAspects.join(' + ')
              : REP_LABEL[review.insightType]}
            onOpen={() => onOpen(reviewUrl(batchId, {
              aspect: review.insightType === 'cooccurrence' ? review.relatedAspects[0] : undefined,
            }))}
          />
        ))}
      </div>
    </div>
  )
}

const REP_LABEL: Record<RepresentativeReview['insightType'], string> = {
  positive: 'Positive-only',
  negative: 'Negative-only',
  mixed: 'Mixed Feedback',
  cooccurrence: 'Co-mentioned',
}
