/**
 * Overview 统计口径（Phase 3B-2）。
 *
 * 输入只接受后端 E3-A 推理结果 GET /api/jobs/{batch_id}/result 的 results 数组；
 * 不读取任何静态 demo 数据，不生成 confidence，不编造顾客画像。
 *
 * 口径：
 * - 评论总数 = results.length（无 aspect 的评论仍计入）。
 * - aspect 实例总数 = 所有 results[].aspects.length 求和。
 * - 整体情感占比 = 该情感 aspect 实例数 / aspect 实例总数；总数为 0 时返回 null。
 * - aspect 内正负占比 = 该 aspect 的正/负实例数 / 该 aspect 出现次数。
 * - aspect 以模型抽取的原始字符串精确聚合，不做大小写折叠或同义词合并。
 * - approx_category 只从 /api/stats 回填并标注规则近似；本模块不自行归类。
 */
import type {
  AspectResult,
  ReviewResult,
  Sentiment,
  StatBlob,
} from '../types/api'

export const SENTIMENT_KEYS: Sentiment[] = [
  'positive', 'negative', 'neutral', 'conflict',
]

export interface AspectStatRow {
  /** 模型原始 aspect，原样保留 */
  aspect: string
  count: number
  sentiments: Record<Sentiment, number>
  /** 该 aspect 内的正面占比；分母为 count */
  positiveRatio: number
  /** 该 aspect 内的负面占比；分母为 count */
  negativeRatio: number
  /** 仅来自后端 /api/stats 的规则近似标注，缺失时为 null */
  approxCategory: string | null
  categorySource: string | null
}

export interface NegativeAspectRow {
  aspect: string
  negativeCount: number
  count: number
  negativeRatio: number
}

export interface OverviewStats {
  totalReviews: number
  /** 有 aspect 的评论数；与“评论总数”不是同一指标 */
  analyzedReviews: number
  noAspectReviews: number
  totalAspects: number
  uniqueAspectCount: number
  sentimentCounts: Record<Sentiment, number>
  /** 整体占比；分母为 totalAspects，totalAspects=0 时全部为 null */
  sentimentRatios: Record<Sentiment, number | null>
  aspectRows: AspectStatRow[]
  topNegativeRows: NegativeAspectRow[]
}

function emptySentimentCounts(): Record<Sentiment, number> {
  return { positive: 0, negative: 0, neutral: 0, conflict: 0 }
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

function ratioOrNull(count: number, total: number): number | null {
  return total > 0 ? round4(count / total) : null
}

function compareAspect(a: string, b: string): number {
  return a.localeCompare(b, 'zh-CN', { sensitivity: 'variant' })
}

interface ApproxMeta {
  approx_category?: string
  category_source?: string
}

function buildApproxLookup(stats: StatBlob | null | undefined): Map<string, ApproxMeta> {
  const lookup = new Map<string, ApproxMeta>()
  const sources = [
    ...(stats?.aspect_distribution ?? []),
    ...(stats?.top_aspects ?? []),
  ]
  for (const item of sources) {
    if (!lookup.has(item.aspect)) {
      lookup.set(item.aspect, {
        approx_category: item.approx_category,
        category_source: item.category_source,
      })
    }
  }
  return lookup
}

function buildOccurrences(results: ReviewResult[]): Array<{ term: string; aspect: AspectResult }> {
  const occurrences: Array<{ term: string; aspect: AspectResult }> = []
  for (const review of results) {
    for (const aspect of review.aspects ?? []) {
      occurrences.push({ term: aspect.aspect, aspect })
    }
  }
  return occurrences
}

/**
 * 从真实推理结果计算 Overview 全部指标。
 * 该函数是纯函数，单元测试与页面展示共用同一套口径。
 */
export function computeOverviewStats(
  results: ReviewResult[],
  stats?: StatBlob | null,
): OverviewStats {
  const rows = Array.isArray(results) ? results : []
  const occurrences = buildOccurrences(rows)
  const totalAspects = occurrences.length
  const analyzedReviews = rows.filter((row) => (row.aspects ?? []).length > 0).length
  const sentimentCounts = emptySentimentCounts()

  const byAspect = new Map<string, AspectStatRow>()

  for (const { term, aspect } of occurrences) {
    if (SENTIMENT_KEYS.includes(aspect.sentiment)) {
      sentimentCounts[aspect.sentiment] += 1
    }

    let row = byAspect.get(term)
    if (!row) {
      row = {
        aspect: term,
        count: 0,
        sentiments: emptySentimentCounts(),
        positiveRatio: 0,
        negativeRatio: 0,
        approxCategory: null,
        categorySource: null,
      }
      byAspect.set(term, row)
    }
    row.count += 1
    if (SENTIMENT_KEYS.includes(aspect.sentiment)) {
      row.sentiments[aspect.sentiment] += 1
    }
  }

  const approxLookup = buildApproxLookup(stats)
  const sentimentRatios = {} as Record<Sentiment, number | null>
  for (const key of SENTIMENT_KEYS) {
    sentimentRatios[key] = ratioOrNull(sentimentCounts[key], totalAspects)
  }

  const aspectRows = Array.from(byAspect.values())
    .map((row) => {
      const approx = approxLookup.get(row.aspect)
      return {
        ...row,
        positiveRatio: ratioOrNull(row.sentiments.positive, row.count) ?? 0,
        negativeRatio: ratioOrNull(row.sentiments.negative, row.count) ?? 0,
        approxCategory: approx?.approx_category ?? null,
        categorySource: approx?.category_source ?? null,
      }
    })
    .sort((a, b) => b.count - a.count || compareAspect(a.aspect, b.aspect))

  const topNegativeRows: NegativeAspectRow[] = aspectRows
    .filter((row) => row.sentiments.negative > 0)
    .map((row) => ({
      aspect: row.aspect,
      negativeCount: row.sentiments.negative,
      count: row.count,
      negativeRatio: row.negativeRatio,
    }))
    .sort((a, b) =>
      b.negativeCount - a.negativeCount ||
      b.count - a.count ||
      compareAspect(a.aspect, b.aspect),
    )

  return {
    totalReviews: rows.length,
    analyzedReviews,
    noAspectReviews: rows.length - analyzedReviews,
    totalAspects,
    uniqueAspectCount: aspectRows.length,
    sentimentCounts,
    sentimentRatios,
    aspectRows,
    topNegativeRows,
  }
}

/** 百分比展示：null（无分母）显示占位符，不显示 0% 以免误导 */
export function formatPercent(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return '—'
  return `${(ratio * 100).toFixed(1)}%`
}
