/**
 * Review Explorer 筛选与分页纯函数（Phase 3B-3）。
 *
 * 唯一真实输入：GET /api/jobs/{batch_id}/result 的 results 数组。
 * 不读取 localStorage 中的评论正文，不读静态 demo，不生成 confidence。
 *
 * 精确语义：
 * - 关键词搜索：只匹配评论原文 text，大小写不敏感、部分匹配。
 * - aspect 筛选：原始 aspect 字符串精确相等，大小写不同视为不同项。
 * - sentiment 筛选：评论中至少有一个 aspect 的 sentiment 等于所选值。
 * - aspect + sentiment：必须是“同一个 aspect 实例”同时满足两个条件。
 * - noAspect：只显示 aspects.length === 0 的评论；开启时优先于 aspect/sentiment，
 *   避免“无方面评论”与“按方面情感筛选”产生互相矛盾的误判。
 */
import type { ReviewResult, Sentiment } from '../types/api'

export const SENTIMENT_VALUES: Sentiment[] = [
  'positive', 'negative', 'neutral', 'conflict',
]

export const SENTIMENT_LABEL: Record<Sentiment, string> = {
  positive: 'Positive 正面',
  negative: 'Negative 负面',
  neutral: 'Neutral 中性',
  conflict: 'Conflict 冲突',
}

export const DEFAULT_PAGE_SIZE = 20

export interface ReviewFilters {
  keyword: string
  /** 原始 aspect 字符串，精确匹配；null 表示不筛选 */
  aspect: string | null
  sentiment: Sentiment | null
  /** 只看无 aspect 的评论；开启时忽略 aspect/sentiment */
  noAspect: boolean
}

export const EMPTY_REVIEW_FILTERS: ReviewFilters = {
  keyword: '',
  aspect: null,
  sentiment: null,
  noAspect: false,
}

export interface ReviewQueryParseResult {
  batchId: string | null
  filters: ReviewFilters
  warnings: string[]
}

export interface AspectOption {
  aspect: string
  count: number
}

export interface ReviewSummary {
  /** 批次完整评论数，来自 results.length */
  totalReviews: number
  /** 当前筛选结果数，不是 aspect 实例数 */
  filteredReviews: number
  /** 至少有一个 aspect 的评论数 */
  withAspectReviews: number
  /** aspects.length === 0 的评论数 */
  noAspectReviews: number
}

export interface PageResult<T> {
  items: T[]
  page: number
  totalPages: number
  totalItems: number
  pageSize: number
  /** 当前页在完整筛选结果中的 0 基起始下标 */
  startIndex: number
  /** 当前页在完整筛选结果中的 0 基结束下标（不含） */
  endIndex: number
}

export function isSentiment(value: string | null | undefined): value is Sentiment {
  return value != null && (SENTIMENT_VALUES as string[]).includes(value)
}

/** 解析 Overview 兼容路由参数：batch_id / aspect / sentiment；额外支持 no_aspect=1。 */
export function parseReviewQuery(params: URLSearchParams): ReviewQueryParseResult {
  const warnings: string[] = []
  const rawBatchId = params.get('batch_id')
  const rawAspect = params.get('aspect')
  const rawSentiment = params.get('sentiment')
  const rawNoAspect = params.get('no_aspect')

  const batchId = rawBatchId && rawBatchId.trim() ? rawBatchId.trim() : null
  // aspect 是模型原始自由文本，不 trim、不改写大小写，避免改变用户点击的原始值。
  const aspect = rawAspect && rawAspect.length > 0 ? rawAspect : null

  let sentiment: Sentiment | null = null
  if (rawSentiment !== null) {
    if (isSentiment(rawSentiment)) sentiment = rawSentiment
    else warnings.push(
      `sentiment 参数「${rawSentiment}」无效，已忽略；可选值：positive / negative / neutral / conflict`,
    )
  }

  const noAspect = rawNoAspect === '1' || rawNoAspect === 'true'
  if (noAspect && (aspect || sentiment)) {
    warnings.push('已启用「只看无 aspect 评论」，aspect 与 sentiment 条件暂不生效。')
  }

  return {
    batchId,
    filters: { keyword: '', aspect, sentiment, noAspect },
    warnings,
  }
}

/** aspect 下拉选项：按原始字符串精确聚合，不合并大小写或同义词。 */
export function collectAspectOptions(results: ReviewResult[]): AspectOption[] {
  const counts = new Map<string, number>()
  for (const review of Array.isArray(results) ? results : []) {
    for (const item of review.aspects ?? []) {
      counts.set(item.aspect, (counts.get(item.aspect) ?? 0) + 1)
    }
  }
  return Array.from(counts, ([aspect, count]) => ({ aspect, count }))
    .sort((a, b) => b.count - a.count || a.aspect.localeCompare(b.aspect, 'zh-CN', { sensitivity: 'variant' }))
}

/**
 * 评论级筛选。返回的是完整 ReviewResult（含全部 aspects），不裁剪 aspect 数组。
 */
export function filterReviews(results: ReviewResult[], filters: ReviewFilters): ReviewResult[] {
  const rows = Array.isArray(results) ? results : []
  const keyword = filters.keyword?.trim().toLowerCase() ?? ''

  if (filters.noAspect) {
    return rows.filter((review) => {
      const hasNoAspect = (review.aspects ?? []).length === 0
      return hasNoAspect && (!keyword || String(review.text ?? '').toLowerCase().includes(keyword))
    })
  }

  return rows.filter((review) => {
    if (keyword && !String(review.text ?? '').toLowerCase().includes(keyword)) return false

    if (!filters.aspect && !filters.sentiment) return true

    // 关键：同一个 aspect 实例必须同时满足 aspect 与 sentiment。
    return (review.aspects ?? []).some((item) => {
      const aspectOk = !filters.aspect || item.aspect === filters.aspect
      const sentimentOk = !filters.sentiment || item.sentiment === filters.sentiment
      return aspectOk && sentimentOk
    })
  })
}

/** 顶部四项统计：评论数口径，不以 aspect 实例数冒充评论数。 */
export function computeReviewSummary(
  allReviews: ReviewResult[],
  filteredReviews: ReviewResult[],
): ReviewSummary {
  const all = Array.isArray(allReviews) ? allReviews : []
  const withAspectReviews = all.filter((review) => (review.aspects ?? []).length > 0).length
  return {
    totalReviews: all.length,
    filteredReviews: Array.isArray(filteredReviews) ? filteredReviews.length : 0,
    withAspectReviews,
    noAspectReviews: all.length - withAspectReviews,
  }
}

/** 前端分页：筛选条件变化后由页面传 page=1；这里仍做边界收敛，防止越界。 */
export function paginateReviews<T>(
  items: T[],
  requestedPage: number,
  pageSize: number = DEFAULT_PAGE_SIZE,
): PageResult<T> {
  const rows = Array.isArray(items) ? items : []
  const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : DEFAULT_PAGE_SIZE
  const totalPages = Math.max(1, Math.ceil(rows.length / size))
  const requested = Number.isFinite(requestedPage) ? Math.trunc(requestedPage) : 1
  const page = Math.min(Math.max(1, requested), totalPages)
  const startIndex = (page - 1) * size
  const endIndex = Math.min(startIndex + size, rows.length)
  return {
    items: rows.slice(startIndex, endIndex),
    page,
    totalPages,
    totalItems: rows.length,
    pageSize: size,
    startIndex,
    endIndex,
  }
}

/** 判断是否还有有效筛选条件，用于展示“已应用条件”与清除按钮。 */
export function hasActiveFilters(filters: ReviewFilters): boolean {
  return Boolean(
    filters.keyword.trim() ||
    filters.aspect ||
    filters.sentiment ||
    filters.noAspect,
  )
}
