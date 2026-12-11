/**
 * Review Explorer（Phase 3B-3）：真实评论浏览与前端精确筛选。
 *
 * 数据来源：GET /api/jobs/{batch_id}/result（完整 results[].aspects，无分页/截断）。
 * 不使用 localStorage 中的评论缓存，不读旧版 demo，不读 Test，不伪造 confidence。
 *
 * 兼容 Overview 跳转：/reviews?batch_id=<id>&aspect=<原始aspect>&sentiment=<可选>
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ChevronLeft, ChevronRight, FileSpreadsheet, MessageSquareText, Plus, RefreshCw, Search, X,
} from 'lucide-react'
import { PageHeader } from '../components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '../components/common/States'
import {
  collectAspectOptions, computeReviewSummary, DEFAULT_PAGE_SIZE, filterReviews,
  hasActiveFilters, paginateReviews, parseReviewQuery, SENTIMENT_LABEL, SENTIMENT_VALUES,
} from '../state/reviewFilters'
import type { ReviewFilters } from '../state/reviewFilters'
import { buildActionCreateUrl } from '../state/actionTaskRules'
import {
  formatCreatedAt, loadSelectedBatchId, saveSelectedBatchId, STATUS_LABEL,
} from '../state/batchStore'
import { useBatches } from '../state/useBatches'
import { useReviewData } from '../state/useReviewData'
import type { ReviewResult, Sentiment } from '../types/api'

export default function ReviewExplorer() {
  const [searchParams, setSearchParams] = useSearchParams()
  const parsedQuery = useMemo(() => parseReviewQuery(searchParams), [searchParams])
  const { batches, refreshing } = useBatches()

  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(
    () => parsedQuery.batchId ?? loadSelectedBatchId(),
  )
  const [keyword, setKeyword] = useState('')
  const [noAspect, setNoAspect] = useState(false)
  const [page, setPage] = useState(1)

  const routeAspect = parsedQuery.filters.aspect
  const routeSentiment = parsedQuery.filters.sentiment

  const filters: ReviewFilters = useMemo(() => ({
    keyword,
    aspect: routeAspect,
    sentiment: routeSentiment,
    noAspect,
  }), [keyword, routeAspect, routeSentiment, noAspect])

  const data = useReviewData(selectedBatchId)
  const currentBatch = batches.find((batch) => batch.batch_id === selectedBatchId) ?? null

  // 路由 batch_id 优先；本地记录经后端复核后若发现失效 id，则落到已保存的批次。
  useEffect(() => {
    if (parsedQuery.batchId && batches.some((batch) => batch.batch_id === parsedQuery.batchId)) {
      setSelectedBatchId(parsedQuery.batchId)
    }
  }, [parsedQuery.batchId, batches])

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

  // 筛选条件或批次变化后回到第一页。
  useEffect(() => { setPage(1) }, [keyword, routeAspect, routeSentiment, noAspect, selectedBatchId])

  const allReviews = data.result?.results ?? []
  const aspectOptions = useMemo(() => collectAspectOptions(allReviews), [allReviews])
  const filteredReviews = useMemo(() => filterReviews(allReviews, filters), [allReviews, filters])
  const summary = useMemo(
    () => computeReviewSummary(allReviews, filteredReviews),
    [allReviews, filteredReviews],
  )
  const pagination = useMemo(
    () => paginateReviews(filteredReviews, page, DEFAULT_PAGE_SIZE),
    [filteredReviews, page],
  )

  const warnings = [...parsedQuery.warnings]
  if (parsedQuery.batchId && batches.length > 0 &&
      !batches.some((batch) => batch.batch_id === parsedQuery.batchId)) {
    warnings.push(
      `路由 batch_id「${parsedQuery.batchId}」不在本地批次记录中，已使用当前保存的批次。请从 Overview 重新点击进入，或在数据管理中登记该批次。`,
    )
  }
  if (routeAspect && data.result && !aspectOptions.some((option) => option.aspect === routeAspect)) {
    warnings.push(
      `aspect 参数「${routeAspect}」在当前批次原始 aspect 中不存在，因此筛选结果为空。`,
    )
  }

  const setRouteFilters = useCallback((patch: { aspect?: string | null; sentiment?: Sentiment | null }) => {
    const next = new URLSearchParams(searchParams)
    if (selectedBatchId) next.set('batch_id', selectedBatchId)
    if (patch.aspect !== undefined) {
      if (patch.aspect) next.set('aspect', patch.aspect)
      else next.delete('aspect')
    }
    if (patch.sentiment !== undefined) {
      if (patch.sentiment) next.set('sentiment', patch.sentiment)
      else next.delete('sentiment')
    }
    setSearchParams(next, { replace: true })
  }, [searchParams, selectedBatchId, setSearchParams])

  function handleBatchChange(batchId: string) {
    setSelectedBatchId(batchId)
    setKeyword('')
    setNoAspect(false)
    setPage(1)
    // 切换批次必须清理旧批次的 aspect/sentiment 条件。
    const next = new URLSearchParams()
    next.set('batch_id', batchId)
    setSearchParams(next, { replace: true })
  }

  function clearFilters() {
    setKeyword('')
    setNoAspect(false)
    setPage(1)
    const next = new URLSearchParams()
    if (selectedBatchId) next.set('batch_id', selectedBatchId)
    setSearchParams(next, { replace: true })
  }

  function handleNoAspectChange(next: boolean) {
    setNoAspect(next)
    setPage(1)
    if (next) {
      // No aspect 优先且互斥；清除旧批次的 aspect/sentiment 条件，避免矛盾筛选。
      const params = new URLSearchParams()
      if (selectedBatchId) params.set('batch_id', selectedBatchId)
      setSearchParams(params, { replace: true })
    }
  }

  const reviewCount = data.result?.results.length ?? data.job?.total ?? currentBatch?.review_count ?? null
  const currentStatus = data.job?.status ?? currentBatch?.status ?? 'unknown'
  const failure = Boolean(data.error) || data.job?.status === 'failed'
  const failureText = data.error || data.job?.error || '未知错误'
  const hasData = Boolean(data.result)
  const activeFilters = hasActiveFilters(filters)

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="REVIEWS"
        title="评论明细"
        description="浏览当前批次的真实评论原文与模型抽取的 aspect / sentiment；支持精确筛选与关键词搜索。"
      />

      {batches.length === 0 ? (
        <section className="card section-card">
          <EmptyState
            title="还没有可浏览的评论批次"
            description="上传评论 CSV 并完成真实 E3-A 分析后，这里会展示逐条评论与方面结果。"
            action={<Link to="/" className="btn btn--primary">前往经营概览上传</Link>}
          />
        </section>
      ) : (
        <>
          <section className="card batch-focus">
            <div className="batch-focus__head">
              <div>
                <div className="batch-focus__eyebrow">CURRENT BATCH</div>
                <h2 className="batch-focus__title">当前评论批次</h2>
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
                title="正在读取真实评论"
                description="从后端获取任务状态与完整评论结果，不使用本地缓存正文。"
              />
            </section>
          ) : failure ? (
            <section className="card section-card">
              <ErrorState
                title="当前批次评论读取失败"
                description={failureText}
                onRetry={data.reload}
              />
            </section>
          ) : data.notice ? (
            <section className="card section-card">
              <LoadingState title="批次尚未完成" description={data.notice} />
            </section>
          ) : !hasData ? (
            <section className="card section-card">
              <EmptyState title="暂无可展示评论" description="该批次没有可用的真实结果，请重新分析或切换批次。" />
            </section>
          ) : (
            <>
              <section className="card section-card">
                <div className="section-card__head">
                  <div>
                    <h2 className="section-card__title">筛选条件</h2>
                  </div>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={clearFilters}
                    disabled={!activeFilters}
                  >
                    <X size={14} /> 清除筛选
                  </button>
                </div>

                <div className="review-filter-grid">
                  <label className="review-filter-field">
                    <span>评论原文关键词</span>
                    <div className="review-search-input">
                      <Search size={15} />
                      <input
                        type="search"
                        value={keyword}
                        placeholder="例如 food / slow / staff / service / price"
                        onChange={(event) => setKeyword(event.target.value)}
                      />
                    </div>
                  </label>

                  <label className="review-filter-field">
                    <span>aspect（原始字符串，精确）</span>
                    <select
                      value={routeAspect ?? ''}
                      disabled={noAspect}
                      onChange={(event) => setRouteFilters({ aspect: event.target.value || null })}
                    >
                      <option value="">全部 aspect</option>
                      {aspectOptions.map((option) => (
                        <option key={option.aspect} value={option.aspect}>
                          {option.aspect} · {option.count} 次
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="review-filter-field">
                    <span>sentiment</span>
                    <select
                      value={routeSentiment ?? ''}
                      disabled={noAspect}
                      onChange={(event) => setRouteFilters({
                        sentiment: (event.target.value || null) as Sentiment | null,
                      })}
                    >
                      <option value="">全部 sentiment</option>
                      {SENTIMENT_VALUES.map((value) => (
                        <option key={value} value={value}>{SENTIMENT_LABEL[value]}</option>
                      ))}
                    </select>
                  </label>

                  <label className="review-checkbox">
                    <input
                      type="checkbox"
                      checked={noAspect}
                      onChange={(event) => handleNoAspectChange(event.target.checked)}
                    />
                    <span>只看无 aspect 评论</span>
                  </label>
                </div>

                {activeFilters && (
                  <div className="review-active-filters">
                    <span>已应用：</span>
                    {keyword.trim() && <span className="chip chip--filter">关键词：{keyword.trim()}</span>}
                    {routeAspect && <span className="chip chip--filter">aspect：{routeAspect}</span>}
                    {routeSentiment && <span className="chip chip--filter">sentiment：{routeSentiment}</span>}
                    {noAspect && <span className="chip chip--filter">No aspect only</span>}
                  </div>
                )}
              </section>

              <section className="review-stat-grid" aria-label="评论统计">
                <div className="review-stat card">
                  <span>批次评论总数</span>
                  <b>{summary.totalReviews}</b>
                </div>
                <div className="review-stat card review-stat--accent">
                  <span>当前筛选结果</span>
                  <b>{summary.filteredReviews}</b>
                </div>
                <div className="review-stat card">
                  <span>有 aspect 评论</span>
                  <b>{summary.withAspectReviews}</b>
                </div>
                <div className="review-stat card">
                  <span>无 aspect 评论</span>
                  <b>{summary.noAspectReviews}</b>
                </div>
              </section>

              <section className="card section-card">
                <div className="section-card__head">
                  <div>
                    <h2 className="section-card__title">评论列表</h2>
                  </div>
                  <span className="chip">E3-A 真实推理结果</span>
                </div>

                {allReviews.length === 0 ? (
                  <EmptyState
                    title="该批次没有评论"
                    description="CSV 解析后没有可分析的评论记录；请上传包含评论文本的 CSV。"
                  />
                ) : pagination.items.length === 0 ? (
                  <EmptyState
                    title="没有符合当前筛选条件的评论"
                    description="请调整关键词、aspect 或 sentiment 后重试；也可以点击「清除筛选」。"
                    action={<button type="button" className="btn btn--secondary" onClick={clearFilters}>清除筛选</button>}
                  />
                ) : (
                  <div className="review-list">
                    {pagination.items.map((review) => (
                      <article key={review.review_id} className="review-card">
                        <header className="review-card__head">
                          <code>{review.review_id}</code>
                          <span className="chip">
                            {review.aspects.length} 个 aspect
                          </span>
                        </header>
                        <p className="review-card__text">{review.text}</p>
                        <div className="review-card__aspects">
                          {review.aspects.length === 0 ? (
                            <div className="review-no-aspect">
                              <b>No aspect extracted</b>
                            </div>
                          ) : (
                            review.aspects.map((item, index) => (
                              <span
                                key={`${item.aspect}-${item.start_offset}-${index}`}
                                className={`aspect-tag aspect-tag--${item.sentiment}${
                                  routeAspect === item.aspect ? ' aspect-tag--selected' : ''
                                }`}
                              >
                                {item.aspect} · {SENTIMENT_LABEL[item.sentiment] ?? item.sentiment}
                              </span>
                            ))
                          )}
                        </div>
                        <CreateActionFromReview batchId={selectedBatchId ?? ''} review={review} />
                      </article>
                    ))}
                  </div>
                )}

                <div className="review-pagination">
                  <span>
                    第 {pagination.page} / {pagination.totalPages} 页 ·
                    {' '}{pagination.totalItems === 0 ? 0 : pagination.startIndex + 1}–{pagination.endIndex}
                    {' '}/ 共 {pagination.totalItems} 条
                  </span>
                  <div className="review-pagination__actions">
                    <button
                      type="button"
                      className="btn btn--secondary"
                      disabled={pagination.page <= 1}
                      onClick={() => setPage((value) => Math.max(1, value - 1))}
                    >
                      <ChevronLeft size={14} /> 上一页
                    </button>
                    <button
                      type="button"
                      className="btn btn--secondary"
                      disabled={pagination.page >= pagination.totalPages}
                      onClick={() => setPage((value) => Math.min(pagination.totalPages, value + 1))}
                    >
                      下一页 <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              </section>

            </>
          )}
        </>
      )}
    </div>
  )
}

/**
 * Phase 3B-6 来源入口：一条评论可能有多个真实 aspect。
 * 默认不关联 aspect，由用户主动选择；绝不自动推断"问题根源"。
 */
function CreateActionFromReview({ batchId, review }: { batchId: string; review: ReviewResult }) {
  const navigate = useNavigate()
  const [aspect, setAspect] = useState('')
  const aspects = [...new Set(review.aspects.map((item) => item.aspect))]

  return (
    <div className="review-action-create">
      {aspects.length > 0 && (
        <select
          value={aspect}
          onChange={(event) => setAspect(event.target.value)}
          aria-label="选择关联 aspect"
        >
          <option value="">No aspect (optional)</option>
          {aspects.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      )}
      <button
        type="button"
        className="btn btn--secondary"
        onClick={() => navigate(buildActionCreateUrl({
          sourceType: 'review',
          batchId,
          sourceAspect: aspect || null,
          reviewIds: [review.review_id],
        }))}
      >
        <Plus size={13} /> Create Action
      </button>
    </div>
  )
}
