/**
 * Aspect Analysis 统计纯函数（Phase 3B-5）。
 *
 * 唯一业务数据来源：GET /api/jobs/{batch_id}/result 的 results 数组（真实 E3-A 推理输出）。
 * 不使用 /api/stats 的有限列表作为完整数据源；stats 仅用于回填 approx_category 规则近似标注。
 *
 * 统计口径：
 * - 所有 aspect 按模型抽取的原始字符串精确聚合，不合并大小写、同义词、不做标准分类映射。
 * - 四类 sentiment 分开统计；某 aspect 的四类占比统一以该 aspect 全部实例数为分母。
 * - 实例数（aspect 出现次数）与评论数（review_id 去重）严格区分。
 * - 全批次 Negative 评论数按 review_id 去重；同一评论含多个 Negative aspect 只计 1。
 * - Conflict 单独统计，不混入 Negative 排名，不作严重程度判断。
 *
 * 禁止：静态 demo 数据、Test 数据、confidence、顾客画像、严重/紧急等等级。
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

export interface SentimentCounts {
  positive: number
  negative: number
  neutral: number
  conflict: number
}

/** 评论证据中保留的原始 aspect 标签，不改写、不合并 */
export interface EvidenceTag {
  aspect: string
  sentiment: Sentiment
  start_offset: number
  end_offset: number
}

/** 某 aspect 的一条真实评论证据 */
export interface AspectEvidence {
  review_id: string
  text: string
  /** 该评论中与目标 aspect 精确匹配的全部原始 aspect 实例 */
  tags: EvidenceTag[]
}

/** 单个原始 aspect 的完整统计 */
export interface AspectRow {
  /** 模型抽取的原始 aspect，原样保留 */
  aspect: string
  /** 该 aspect 的全部实例数（四类情感之和） */
  count: number
  sentiments: SentimentCounts
  /** 四类占比，分母均为 count；count=0 时为 null */
  ratios: Record<Sentiment, number | null>
  /** 涉及该 aspect 的不同评论数（按 review_id 去重，任意 sentiment） */
  reviewCount: number
  /** 涉及该 aspect 且 sentiment=negative 的不同评论数 */
  negativeReviewCount: number
  /** 该 aspect 的全部真实评论证据，来自 results，未改写 */
  evidence: AspectEvidence[]
  /** 仅来自后端 /api/stats 的规则近似标注；缺失为 null */
  approxCategory: string | null
  categorySource: string | null
}

export interface AspectAnalysisStats {
  /** 批次评论总数 = results.length，含无 aspect 的评论 */
  totalReviews: number
  /** aspect 实例总数 = Σ aspects.length */
  totalAspects: number
  /** 原始 aspect 精确去重种类数 */
  uniqueAspectCount: number
  /** 至少有一个 Positive 实例的原始 aspect 种类数 */
  positiveAspectCount: number
  /** 至少有一个 Negative 实例的原始 aspect 种类数 */
  negativeAspectCount: number
  /** 全批次按 review_id 去重的、至少含一个 Negative aspect 的评论数 */
  negativeReviewCount: number
  /** 全批次四类情感实例数 */
  sentimentCounts: SentimentCounts
  /** 全批次情感占比，分母为 totalAspects；totalAspects=0 时为 null */
  sentimentRatios: Record<Sentiment, number | null>
  /** 全部 aspect 行（未排序，插入顺序） */
  rows: AspectRow[]
  /** 提及频率排名：实例数降序 → aspect 字母序 */
  mentionRanking: AspectRow[]
  /** Positive 排名：Positive 实例数降序 → 实例数降序 → aspect 字母序 */
  positiveRanking: AspectRow[]
  /** Negative 排名：Negative 实例数降序 → 不同 Negative 评论数降序 → 实例数降序 → aspect 字母序；Conflict 不计入 */
  negativeRanking: AspectRow[]
  /** aspect 实例总数为 0（空批次或全无 aspect） */
  isEmpty: boolean
}

function emptyCounts(): SentimentCounts {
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

/** approx_category 仅从后端 /api/stats 回填，标注为规则近似，不替代原始 aspect */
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

function toEvidenceTag(item: AspectResult): EvidenceTag {
  return {
    aspect: String(item.aspect ?? ''),
    sentiment: item.sentiment,
    start_offset: Number(item.start_offset ?? 0),
    end_offset: Number(item.end_offset ?? 0),
  }
}

/**
 * 从真实推理结果计算 Aspect Analysis 全部指标。
 * 纯函数：不发请求、不读 localStorage、不修改输入。
 */
export function computeAspectAnalysis(
  results: ReviewResult[],
  stats?: StatBlob | null,
): AspectAnalysisStats {
  const rows = Array.isArray(results) ? results : []
  const byAspect = new Map<string, AspectRow>()
  const reviewIdsByAspect = new Map<string, Set<string>>()
  const negativeReviewIdsByAspect = new Map<string, Set<string>>()
  const batchNegativeReviewIds = new Set<string>()
  const sentimentCounts = emptyCounts()
  let totalAspects = 0

  // 第一遍：统计实例、四类情感、按 review_id 去重的评论数
  for (const review of rows) {
    const reviewId = String(review.review_id ?? '')
    let reviewHasNegative = false

    for (const item of review.aspects ?? []) {
      const aspect = String(item.aspect ?? '')
      totalAspects += 1

      if (!byAspect.has(aspect)) {
        byAspect.set(aspect, {
          aspect,
          count: 0,
          sentiments: emptyCounts(),
          ratios: { positive: null, negative: null, neutral: null, conflict: null },
          reviewCount: 0,
          negativeReviewCount: 0,
          evidence: [],
          approxCategory: null,
          categorySource: null,
        })
      }
      if (!reviewIdsByAspect.has(aspect)) reviewIdsByAspect.set(aspect, new Set())
      reviewIdsByAspect.get(aspect)!.add(reviewId)

      const row = byAspect.get(aspect)!
      row.count += 1

      if (SENTIMENT_KEYS.includes(item.sentiment)) {
        sentimentCounts[item.sentiment] += 1
        row.sentiments[item.sentiment] += 1
      }

      if (item.sentiment === 'negative') {
        reviewHasNegative = true
        if (!negativeReviewIdsByAspect.has(aspect)) negativeReviewIdsByAspect.set(aspect, new Set())
        negativeReviewIdsByAspect.get(aspect)!.add(reviewId)
      }
      // Conflict / neutral / positive 不进入 Negative 评论集合
    }

    if (reviewHasNegative) batchNegativeReviewIds.add(reviewId)
  }

  // 第二遍：构建每个 aspect 的真实评论证据；同一评论对同一 aspect 只生成一条证据，
  // 但保留该评论中与目标 aspect 精确匹配的全部原始标签（重复 aspect 实例不丢失）。
  for (const review of rows) {
    const reviewId = String(review.review_id ?? '')
    const aspects = review.aspects ?? []
    const distinctAspects = new Set(aspects.map((item) => String(item.aspect ?? '')))
    for (const aspect of distinctAspects) {
      const row = byAspect.get(aspect)
      if (!row) continue
      row.evidence.push({
        review_id: reviewId,
        text: String(review.text ?? ''),
        tags: aspects
          .filter((item) => String(item.aspect ?? '') === aspect)
          .map(toEvidenceTag),
      })
    }
  }

  const approxLookup = buildApproxLookup(stats)
  const aspectRows: AspectRow[] = Array.from(byAspect.values()).map((row) => {
    const ratios = {} as Record<Sentiment, number | null>
    for (const key of SENTIMENT_KEYS) {
      ratios[key] = ratioOrNull(row.sentiments[key], row.count)
    }
    const approx = approxLookup.get(row.aspect)
    return {
      ...row,
      ratios,
      reviewCount: (reviewIdsByAspect.get(row.aspect) ?? new Set()).size,
      negativeReviewCount: (negativeReviewIdsByAspect.get(row.aspect) ?? new Set()).size,
      approxCategory: approx?.approx_category ?? null,
      categorySource: approx?.category_source ?? null,
    }
  })

  const sentimentRatios = {} as Record<Sentiment, number | null>
  for (const key of SENTIMENT_KEYS) {
    sentimentRatios[key] = ratioOrNull(sentimentCounts[key], totalAspects)
  }

  const mentionRanking = [...aspectRows].sort((a, b) =>
    b.count - a.count || compareAspect(a.aspect, b.aspect),
  )
  const positiveRanking = aspectRows
    .filter((row) => row.sentiments.positive > 0)
    .sort((a, b) =>
      b.sentiments.positive - a.sentiments.positive ||
      b.count - a.count ||
      compareAspect(a.aspect, b.aspect),
    )
  const negativeRanking = aspectRows
    .filter((row) => row.sentiments.negative > 0)
    .sort((a, b) =>
      b.sentiments.negative - a.sentiments.negative ||
      b.negativeReviewCount - a.negativeReviewCount ||
      b.count - a.count ||
      compareAspect(a.aspect, b.aspect),
    )

  return {
    totalReviews: rows.length,
    totalAspects,
    uniqueAspectCount: aspectRows.length,
    positiveAspectCount: aspectRows.filter((row) => row.sentiments.positive > 0).length,
    negativeAspectCount: aspectRows.filter((row) => row.sentiments.negative > 0).length,
    negativeReviewCount: batchNegativeReviewIds.size,
    sentimentCounts: { ...sentimentCounts },
    sentimentRatios,
    rows: aspectRows,
    mentionRanking,
    positiveRanking,
    negativeRanking,
    isEmpty: totalAspects === 0,
  }
}

/** 详情证据默认最多展示 5 条真实评论；其余通过 Review Explorer 查看 */
export const DETAIL_EVIDENCE_LIMIT = 5

export function previewEvidence(row: AspectRow, limit = DETAIL_EVIDENCE_LIMIT): AspectEvidence[] {
  return row.evidence.slice(0, Math.max(0, limit))
}

/** 按原始字符串精确查找 aspect 详情；参数无效或不存在时安全返回 null */
export function findAspectDetail(stats: AspectAnalysisStats | null, aspect: string | null): AspectRow | null {
  if (!stats || !aspect || typeof aspect !== 'string') return null
  return stats.rows.find((row) => row.aspect === aspect) ?? null
}
