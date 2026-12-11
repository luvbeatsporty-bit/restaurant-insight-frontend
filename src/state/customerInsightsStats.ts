/**
 * Customer Insights 统计纯函数（Phase 3B-8）。
 *
 * 唯一业务数据来源：GET /api/jobs/{batch_id}/result 的 results 数组（真实 E3-A 输出）。
 * 不重新推理、不读 localStorage、不读静态 demo / Test 数据、不生成 confidence、
 * 不编造顾客画像（年龄/收入/身份/回头客/忠诚度/流失风险/满意度趋势）。
 *
 * 口径（评论级与实例级严格分离）：
 * - 评论数：一个 review_id 只计一条评论；重复 id 合并 aspect 后只算一条。
 * - aspect 实例数：模型输出 aspect 总数（复用 computeOverviewStats）。
 * - Positive/Negative/Neutral-only：该评论至少 1 个 aspect 且全部 sentiment 相同。
 * - Conflict-containing：该评论至少 1 个 conflict aspect（与其他类别可交叉）。
 * - Mixed Sentiment：同一评论出现 ≥2 种不同 sentiment 标签。
 * - No Aspect：aspects.length === 0。
 * - aspect 共现：评论内原始 aspect 去重后两两无序组合，每组合在同一评论最多计 1 次，
 *   按不同评论数降序；原始字符串精确匹配，不合并大小写/同义词。
 *
 * 所有比例为 count/total，分母为 0 时返回 null（展示层显示 —，不显示 0%）。
 * 本模块为纯函数：不依赖 DOM、不依赖 localStorage、不修改输入、结果可重复。
 */
import { computeOverviewStats } from './overviewStats.ts'
import { computeAspectAnalysis } from './aspectAnalysisStats.ts'
import type { EvidenceTag } from './aspectAnalysisStats'
import type { ReviewResult, Sentiment } from '../types/api'

export const SENTIMENT_KEYS: Sentiment[] = [
  'positive', 'negative', 'neutral', 'conflict',
]

export const CUSTOMER_INSIGHT_MODEL_NAME = 'TAG-BERT E3-A'

/** 共现 TOP 展示上限（完整 pairs 仍在结果中，不静默丢弃数据） */
export const COOCCURRENCE_TOP_LIMIT = 10
/** 每个共现组合展示的真实证据评论数 */
export const COOCCURRENCE_EVIDENCE_LIMIT = 3
/** 每组代表性评论展示上限 */
export const REPRESENTATIVE_LIMIT = 3
/** Mixed Feedback 预览上限 */
export const MIXED_PREVIEW_LIMIT = 5

export const SENTIMENT_LABEL: Record<Sentiment, string> = {
  positive: 'Positive',
  negative: 'Negative',
  neutral: 'Neutral',
  conflict: 'Conflict',
}

/** 评论情感互斥类别（六类相加 = 评论总数） */
export type ReviewProfileCategory =
  | 'positive_only'
  | 'negative_only'
  | 'neutral_only'
  | 'conflict_only'
  | 'mixed_sentiment'
  | 'no_aspect'

export interface NormalizedReview {
  id: string
  text: string
  aspects: EvidenceTag[]
}

/** 按 review_id 规范化评论；重复 id 合并 aspect，空 id 用行号兜底且不改动原文 */
function normalizeReviews(results: ReviewResult[]): NormalizedReview[] {
  const rows = Array.isArray(results) ? results : []
  const byId = new Map<string, NormalizedReview>()
  rows.forEach((review, index) => {
    const rawId = String(review?.review_id ?? '').trim()
    const id = rawId || `__unnamed_${index + 1}`
    const aspects: EvidenceTag[] = (review?.aspects ?? []).map((item) => ({
      aspect: String(item?.aspect ?? ''),
      sentiment: item?.sentiment,
      start_offset: Number(item?.start_offset ?? 0),
      end_offset: Number(item?.end_offset ?? 0),
    }))
    const existing = byId.get(id)
    if (existing) {
      existing.aspects.push(...aspects)
    } else {
      byId.set(id, { id, text: String(review?.text ?? ''), aspects })
    }
  })
  return Array.from(byId.values())
}

function toTagSet(review: NormalizedReview): Set<Sentiment> {
  const set = new Set<Sentiment>()
  for (const aspect of review.aspects) {
    if (SENTIMENT_KEYS.includes(aspect.sentiment)) set.add(aspect.sentiment)
  }
  return set
}

function compareAspect(a: string, b: string): number {
  return a.localeCompare(b, 'zh-CN', { sensitivity: 'variant' })
}

/** 无序组合的稳定 key：两 aspect 按 localeCompare 排序后用分隔符拼接 */
function pairKey(a: string, b: string): string {
  return compareAspect(a, b) <= 0 ? `${a}\u0000${b}` : `${b}\u0000${a}`
}

function ratioOrNull(count: number, total: number): number | null {
  return total > 0 ? Math.round((count / total) * 10000) / 10000 : null
}

// ---------------------------------------------------------------------------
// 模块 1：Review Sentiment Profile 评论情感概况
// ---------------------------------------------------------------------------

export interface ReviewClassification {
  review_id: string
  category: ReviewProfileCategory
  sentiments: Sentiment[]
  conflictContaining: boolean
}

export interface ReviewSentimentProfile {
  totalReviews: number
  reviewsWithAspects: number
  reviewsWithoutAspects: number
  /** 互斥六类（相加 = totalReviews） */
  positiveOnlyReviews: number
  negativeOnlyReviews: number
  neutralOnlyReviews: number
  conflictOnlyReviews: number
  mixedSentimentReviews: number
  noAspectReviews: number
  /** 交叉统计：含 conflict 的评论（可与 mixed/conflict_only 重叠，不参与互斥相加） */
  conflictContainingReviews: number
  /** 互斥六类之和，供测试与展示校验是否等于 totalReviews */
  exclusiveCategoriesSum: number
  /** 每条评论的分类明细，供代表性评论与跳转使用 */
  classifications: ReviewClassification[]
}

/** 单条评论的互斥情感分类 */
export function classifyReviewSentiment(review: NormalizedReview | null | undefined): {
  category: ReviewProfileCategory
  sentiments: Sentiment[]
  conflictContaining: boolean
} {
  const aspects = review?.aspects ?? []
  if (aspects.length === 0) {
    return { category: 'no_aspect', sentiments: [], conflictContaining: false }
  }
  const set = toTagSet(review!)
  const conflictContaining = set.has('conflict')
  if (set.size >= 2) {
    return { category: 'mixed_sentiment', sentiments: Array.from(set), conflictContaining }
  }
  const only = Array.from(set)[0]
  const map: Partial<Record<Sentiment, ReviewProfileCategory>> = {
    positive: 'positive_only',
    negative: 'negative_only',
    neutral: 'neutral_only',
    conflict: 'conflict_only',
  }
  return {
    category: (only ? map[only] : 'mixed_sentiment') ?? 'mixed_sentiment',
    sentiments: Array.from(set),
    conflictContaining,
  }
}

export function computeReviewSentimentProfile(results: ReviewResult[]): ReviewSentimentProfile {
  const reviews = normalizeReviews(results)
  const classifications: ReviewClassification[] = []
  let positiveOnlyReviews = 0
  let negativeOnlyReviews = 0
  let neutralOnlyReviews = 0
  let conflictOnlyReviews = 0
  let mixedSentimentReviews = 0
  let noAspectReviews = 0
  let conflictContainingReviews = 0

  for (const review of reviews) {
    const { category, sentiments, conflictContaining } = classifyReviewSentiment(review)
    classifications.push({
      review_id: review.id, category, sentiments, conflictContaining,
    })
    if (category === 'positive_only') positiveOnlyReviews += 1
    else if (category === 'negative_only') negativeOnlyReviews += 1
    else if (category === 'neutral_only') neutralOnlyReviews += 1
    else if (category === 'conflict_only') conflictOnlyReviews += 1
    else if (category === 'mixed_sentiment') mixedSentimentReviews += 1
    else noAspectReviews += 1
    if (conflictContaining) conflictContainingReviews += 1
  }

  const reviewsWithAspects =
    positiveOnlyReviews + negativeOnlyReviews + neutralOnlyReviews +
    conflictOnlyReviews + mixedSentimentReviews

  return {
    totalReviews: reviews.length,
    reviewsWithAspects,
    reviewsWithoutAspects: noAspectReviews,
    positiveOnlyReviews,
    negativeOnlyReviews,
    neutralOnlyReviews,
    conflictOnlyReviews,
    mixedSentimentReviews,
    noAspectReviews,
    conflictContainingReviews,
    exclusiveCategoriesSum: classifications.length,
    classifications,
  }
}

// ---------------------------------------------------------------------------
// 模块 2：Aspect Co-occurrence 方面共现分析
// ---------------------------------------------------------------------------

export interface CooccurrenceEvidence {
  review_id: string
  text: string
}

export interface CooccurrencePair {
  key: string
  aspectA: string
  aspectB: string
  /** 同时包含两个 aspect 的不同评论数 */
  reviewCount: number
  reviewIds: string[]
  /** 最多 COOCCURRENCE_EVIDENCE_LIMIT 条真实评论证据 */
  evidence: CooccurrenceEvidence[]
}

export interface AspectCooccurrence {
  totalReviews: number
  totalPairs: number
  /** 全部组合，按共现评论数降序 → aspectA → aspectB 稳定排序 */
  pairs: CooccurrencePair[]
  topPairs: CooccurrencePair[]
  /** topPairs 是否对完整 pairs 做了展示截断 */
  truncated: boolean
}

export function computeAspectCooccurrence(results: ReviewResult[]): AspectCooccurrence {
  const reviews = normalizeReviews(results)
  const byPair = new Map<string, {
    aspectA: string
    aspectB: string
    reviewIds: string[]
    evidence: CooccurrenceEvidence[]
  }>()

  for (const review of reviews) {
    const distinctAspects = Array.from(
      new Set(review.aspects.map((a) => a.aspect).filter((a) => a.length > 0)),
    ).sort(compareAspect)
    for (let i = 0; i < distinctAspects.length; i += 1) {
      for (let j = i + 1; j < distinctAspects.length; j += 1) {
        const a = distinctAspects[i]
        const b = distinctAspects[j]
        const key = pairKey(a, b)
        let row = byPair.get(key)
        if (!row) {
          row = { aspectA: a, aspectB: b, reviewIds: [], evidence: [] }
          byPair.set(key, row)
        }
        // 每个组合在同一评论中最多计数一次（distinctAspects 已去重）
        row.reviewIds.push(review.id)
        if (row.evidence.length < COOCCURRENCE_EVIDENCE_LIMIT) {
          row.evidence.push({ review_id: review.id, text: review.text })
        }
      }
    }
  }

  const pairs: CooccurrencePair[] = Array.from(byPair, ([key, row]) => ({
    key,
    aspectA: row.aspectA,
    aspectB: row.aspectB,
    reviewCount: row.reviewIds.length,
    reviewIds: row.reviewIds,
    evidence: row.evidence,
  })).sort((a, b) =>
    b.reviewCount - a.reviewCount ||
    compareAspect(a.aspectA, b.aspectA) ||
    compareAspect(a.aspectB, b.aspectB),
  )

  return {
    totalReviews: reviews.length,
    totalPairs: pairs.length,
    pairs,
    topPairs: pairs.slice(0, COOCCURRENCE_TOP_LIMIT),
    truncated: pairs.length > COOCCURRENCE_TOP_LIMIT,
  }
}

// ---------------------------------------------------------------------------
// 模块 3：Mixed Feedback Insights 混合反馈洞察
// ---------------------------------------------------------------------------

export interface MixedFeedbackReview {
  review_id: string
  text: string
  sentiments: Sentiment[]
  tags: EvidenceTag[]
}

export interface MixedFeedbackStats {
  /** ≥2 种不同 sentiment 的评论数 */
  mixedFeedbackReviews: number
  /** 同时含 ≥1 positive 与 ≥1 negative */
  positiveNegativeReviews: number
  /** 同时含 ≥1 positive 与 ≥1 neutral */
  positiveNeutralReviews: number
  /** 同时含 ≥1 negative 与 ≥1 neutral */
  negativeNeutralReviews: number
  /** 含 conflict 且属于 mixed（≥2 种 sentiment） */
  conflictMixedReviews: number
  /** 同时出现 positive/negative/neutral 三种（含或不含 conflict） */
  threeSentimentReviews: number
  /** 混合评论预览（最多 MIXED_PREVIEW_LIMIT 条） */
  reviews: MixedFeedbackReview[]
  /** 混合评论总数（未截断），用于说明预览截断 */
  totalMixedReviews: number
}

export function computeMixedFeedback(results: ReviewResult[]): MixedFeedbackStats {
  const reviews = normalizeReviews(results)
  let mixedFeedbackReviews = 0
  let positiveNegativeReviews = 0
  let positiveNeutralReviews = 0
  let negativeNeutralReviews = 0
  let conflictMixedReviews = 0
  let threeSentimentReviews = 0
  const previews: MixedFeedbackReview[] = []

  for (const review of reviews) {
    const set = toTagSet(review)
    if (set.size < 2) continue
    mixedFeedbackReviews += 1
    if (set.has('positive') && set.has('negative')) positiveNegativeReviews += 1
    if (set.has('positive') && set.has('neutral')) positiveNeutralReviews += 1
    if (set.has('negative') && set.has('neutral')) negativeNeutralReviews += 1
    if (set.has('conflict')) conflictMixedReviews += 1
    if (set.has('positive') && set.has('negative') && set.has('neutral')) threeSentimentReviews += 1
    if (previews.length < MIXED_PREVIEW_LIMIT) {
      previews.push({
        review_id: review.id,
        text: review.text,
        sentiments: Array.from(set),
        tags: review.aspects,
      })
    }
  }

  return {
    mixedFeedbackReviews,
    positiveNegativeReviews,
    positiveNeutralReviews,
    negativeNeutralReviews,
    conflictMixedReviews,
    threeSentimentReviews,
    reviews: previews,
    totalMixedReviews: mixedFeedbackReviews,
  }
}

// ---------------------------------------------------------------------------
// 模块 4：Key Feedback Patterns 关键反馈模式
// ---------------------------------------------------------------------------

export interface KeyFeedbackPattern {
  kind: 'mentioned' | 'negative' | 'positive' | 'cooccurrence' | 'mixed'
  /** 由真实数据动态生成的观察内容 */
  observation: string
  /** 对应统计数据（含分母口径） */
  stats: string
  /** 相关 aspect；共现为 "A + B"，mixed 为 null */
  aspect: string | null
  /** 可追溯的评论证据入口（review_id 列表） */
  evidenceReviewIds: string[]
}

/** aspect 提及排名：按不同评论数降序 → 实例数降序 → aspect 字母序 */
export interface AspectMentionRow {
  aspect: string
  /** 提及该 aspect 的不同评论数 */
  reviewCount: number
  /** 该 aspect 的实例数 */
  instances: number
  positiveReviews: number
  negativeReviews: number
  negativeInstances: number
  positiveInstances: number
}

export function computeAspectMentionRows(results: ReviewResult[]): AspectMentionRow[] {
  const analysis = computeAspectAnalysis(results, null)
  return analysis.rows.map((row) => ({
    aspect: row.aspect,
    reviewCount: row.reviewCount,
    instances: row.count,
    positiveReviews: countReviewsWithSentiment(results, row.aspect, 'positive'),
    negativeReviews: row.negativeReviewCount,
    negativeInstances: row.sentiments.negative,
    positiveInstances: row.sentiments.positive,
  })).sort((a, b) =>
    b.reviewCount - a.reviewCount ||
    b.instances - a.instances ||
    compareAspect(a.aspect, b.aspect),
  )
}

/** 某 aspect 在某 sentiment 下涉及的不同评论数（同一评论多实例只计 1） */
export function countReviewsWithSentiment(
  results: ReviewResult[],
  aspect: string,
  sentiment: Sentiment,
): number {
  const ids = new Set<string>()
  for (const review of Array.isArray(results) ? results : []) {
    const id = String(review?.review_id ?? '')
    if ((review?.aspects ?? []).some(
      (item) => String(item?.aspect ?? '') === aspect && item?.sentiment === sentiment,
    )) {
      ids.add(id)
    }
  }
  return ids.size
}

export function computeKeyFeedbackPatterns(
  results: ReviewResult[],
  cooccurrence: AspectCooccurrence,
  mixed: MixedFeedbackStats,
): KeyFeedbackPattern[] {
  const patterns: KeyFeedbackPattern[] = []
  const mentionRows = computeAspectMentionRows(results)

  // A. Frequently mentioned aspects（按不同评论数）
  if (mentionRows.length > 0) {
    const top = mentionRows[0]
    const runnerUp = mentionRows[1]
    patterns.push({
      kind: 'mentioned',
      observation: runnerUp
        ? `${top.aspect} and ${runnerUp.aspect} are among the most mentioned aspects in this batch.`
        : `${top.aspect} is the most mentioned aspect in this batch.`,
      stats: `${top.aspect}: mentioned in ${top.reviewCount} distinct reviews (${top.instances} instances).` +
        (runnerUp ? ` ${runnerUp.aspect}: ${runnerUp.reviewCount} reviews (${runnerUp.instances} instances).` : ''),
      aspect: top.aspect,
      evidenceReviewIds: uniqueIds(findReviewIdsForAspect(results, top.aspect)),
    })
  }

  // B. Frequently negative aspects（评论数与实例数分开，冲突不并入）
  const negativeRows = mentionRows
    .filter((row) => row.negativeInstances > 0)
    .sort((a, b) =>
      b.negativeReviews - a.negativeReviews ||
      b.negativeInstances - a.negativeInstances ||
      b.instances - a.instances ||
      compareAspect(a.aspect, b.aspect),
    )
  if (negativeRows.length > 0) {
    const top = negativeRows[0]
    patterns.push({
      kind: 'negative',
      observation: `${top.aspect} received Negative feedback in this batch.`,
      stats: `${top.aspect}: Negative in ${top.negativeReviews} distinct reviews / ${top.negativeInstances} instances, out of ${top.instances} total instances across ${top.reviewCount} reviews mentioning it.`,
      aspect: top.aspect,
      evidenceReviewIds: uniqueIds(findReviewIdsForAspectSentiment(results, top.aspect, 'negative')),
    })
  }

  // C. Frequently positive aspects
  const positiveRows = mentionRows
    .filter((row) => row.positiveInstances > 0)
    .sort((a, b) =>
      b.positiveReviews - a.positiveReviews ||
      b.positiveInstances - a.positiveInstances ||
      b.instances - a.instances ||
      compareAspect(a.aspect, b.aspect),
    )
  if (positiveRows.length > 0) {
    const top = positiveRows[0]
    patterns.push({
      kind: 'positive',
      observation: `${top.aspect} received Positive feedback in this batch.`,
      stats: `${top.aspect}: Positive in ${top.positiveReviews} distinct reviews / ${top.positiveInstances} instances, out of ${top.instances} total instances across ${top.reviewCount} reviews mentioning it.`,
      aspect: top.aspect,
      evidenceReviewIds: uniqueIds(findReviewIdsForAspectSentiment(results, top.aspect, 'positive')),
    })
  }

  // D. Commonly co-mentioned aspects
  if (cooccurrence.topPairs.length > 0) {
    const top = cooccurrence.topPairs[0]
    patterns.push({
      kind: 'cooccurrence',
      observation: `${top.aspectA} and ${top.aspectB} are frequently mentioned together in this batch, appearing in ${top.reviewCount} distinct reviews.`,
      stats: `Co-occurrence: ${top.reviewCount} distinct reviews (of ${cooccurrence.totalReviews} total); ${cooccurrence.totalPairs} distinct aspect pairs found.`,
      aspect: `${top.aspectA} + ${top.aspectB}`,
      evidenceReviewIds: uniqueIds(top.reviewIds),
    })
  }

  // E. Mixed feedback patterns
  if (mixed.mixedFeedbackReviews > 0) {
    patterns.push({
      kind: 'mixed',
      observation: `${mixed.mixedFeedbackReviews} reviews contain both positive and mixed sentiment aspects.`,
      stats: `Mixed: ${mixed.mixedFeedbackReviews} reviews total; Positive+Negative ${mixed.positiveNegativeReviews}, Positive+Neutral ${mixed.positiveNeutralReviews}, Negative+Neutral ${mixed.negativeNeutralReviews}, Conflict-containing ${mixed.conflictMixedReviews}.`,
      aspect: null,
      evidenceReviewIds: uniqueIds(mixed.reviews.map((review) => review.review_id)),
    })
  }

  return patterns
}

function uniqueIds(ids: string[]): string[] {
  return Array.from(new Set(ids.filter((id) => id.length > 0)))
}

function findReviewIdsForAspect(results: ReviewResult[], aspect: string): string[] {
  const ids: string[] = []
  for (const review of Array.isArray(results) ? results : []) {
    if ((review?.aspects ?? []).some((item) => String(item?.aspect ?? '') === aspect)) {
      ids.push(String(review?.review_id ?? ''))
    }
  }
  return ids
}

function findReviewIdsForAspectSentiment(
  results: ReviewResult[], aspect: string, sentiment: Sentiment,
): string[] {
  const ids: string[] = []
  for (const review of Array.isArray(results) ? results : []) {
    if ((review?.aspects ?? []).some(
      (item) => String(item?.aspect ?? '') === aspect && item?.sentiment === sentiment,
    )) {
      ids.push(String(review?.review_id ?? ''))
    }
  }
  return ids
}

// ---------------------------------------------------------------------------
// 模块 5：Representative Reviews 代表性评论
// ---------------------------------------------------------------------------

export type RepresentativeInsightType = 'positive' | 'negative' | 'mixed' | 'cooccurrence'

export interface RepresentativeReview {
  review_id: string
  text: string
  insightType: RepresentativeInsightType
  tags: EvidenceTag[]
  /** 该评论对应的 aspect（展示用），共现评论为组合 */
  relatedAspects: string[]
}

export interface RepresentativeReviews {
  positive: RepresentativeReview[]
  negative: RepresentativeReview[]
  mixed: RepresentativeReview[]
  cooccurrence: RepresentativeReview[]
}

export function computeRepresentativeReviews(
  results: ReviewResult[],
  profile: ReviewSentimentProfile,
  cooccurrence: AspectCooccurrence,
  mixed: MixedFeedbackStats,
): RepresentativeReviews {
  const reviews = normalizeReviews(results)
  const byId = new Map(reviews.map((review) => [review.id, review]))
  const positive: RepresentativeReview[] = []
  const negative: RepresentativeReview[] = []
  const mixedList: RepresentativeReview[] = []

  for (const row of profile.classifications) {
    const review = byId.get(row.review_id)
    if (!review) continue
    if (row.category === 'positive_only' && positive.length < REPRESENTATIVE_LIMIT) {
      positive.push({
        review_id: review.id, text: review.text, insightType: 'positive',
        tags: review.aspects, relatedAspects: Array.from(new Set(review.aspects.map((a) => a.aspect))),
      })
    } else if (row.category === 'negative_only' && negative.length < REPRESENTATIVE_LIMIT) {
      negative.push({
        review_id: review.id, text: review.text, insightType: 'negative',
        tags: review.aspects, relatedAspects: Array.from(new Set(review.aspects.map((a) => a.aspect))),
      })
    }
  }

  for (const item of mixed.reviews) {
    if (mixedList.length >= REPRESENTATIVE_LIMIT) break
    mixedList.push({
      review_id: item.review_id, text: item.text, insightType: 'mixed',
      tags: item.tags, relatedAspects: Array.from(new Set(item.tags.map((a) => a.aspect))),
    })
  }

  const cooccurrenceList: RepresentativeReview[] = []
  const seen = new Set<string>()
  for (const pair of cooccurrence.topPairs) {
    for (const evidence of pair.evidence) {
      if (cooccurrenceList.length >= REPRESENTATIVE_LIMIT) break
      if (seen.has(evidence.review_id)) continue
      const review = byId.get(evidence.review_id)
      if (!review) continue
      seen.add(evidence.review_id)
      cooccurrenceList.push({
        review_id: review.id, text: review.text, insightType: 'cooccurrence',
        tags: review.aspects, relatedAspects: [pair.aspectA, pair.aspectB],
      })
    }
    if (cooccurrenceList.length >= REPRESENTATIVE_LIMIT) break
  }

  return { positive, negative, mixed: mixedList, cooccurrence: cooccurrenceList }
}

// ---------------------------------------------------------------------------
// 总聚合：buildCustomerInsights
// ---------------------------------------------------------------------------

export interface CustomerInsights {
  batchId: string
  totalReviews: number
  reviewsWithAspects: number
  reviewsWithoutAspects: number
  aspectInstances: number
  /** 是否有任何可展示洞察（有 aspect 实例） */
  hasInsights: boolean
  isEmpty: boolean
  profile: ReviewSentimentProfile
  cooccurrence: AspectCooccurrence
  mixed: MixedFeedbackStats
  patterns: KeyFeedbackPattern[]
  representatives: RepresentativeReviews
  /** 各互斥类别占比，分母 totalReviews；为 0 时 null */
  profileRatios: Record<ReviewProfileCategory, number | null>
}

export function buildCustomerInsights(
  batchId: string, results: ReviewResult[],
): CustomerInsights {
  const overview = computeOverviewStats(results, null)
  const profile = computeReviewSentimentProfile(results)
  const cooccurrence = computeAspectCooccurrence(results)
  const mixed = computeMixedFeedback(results)
  const patterns = computeKeyFeedbackPatterns(results, cooccurrence, mixed)
  const representatives = computeRepresentativeReviews(results, profile, cooccurrence, mixed)
  const denom = profile.totalReviews
  const profileRatios: Record<ReviewProfileCategory, number | null> = {
    positive_only: ratioOrNull(profile.positiveOnlyReviews, denom),
    negative_only: ratioOrNull(profile.negativeOnlyReviews, denom),
    neutral_only: ratioOrNull(profile.neutralOnlyReviews, denom),
    conflict_only: ratioOrNull(profile.conflictOnlyReviews, denom),
    mixed_sentiment: ratioOrNull(profile.mixedSentimentReviews, denom),
    no_aspect: ratioOrNull(profile.noAspectReviews, denom),
  }
  return {
    batchId,
    totalReviews: overview.totalReviews,
    reviewsWithAspects: profile.reviewsWithAspects,
    reviewsWithoutAspects: profile.reviewsWithoutAspects,
    aspectInstances: overview.totalAspects,
    hasInsights: overview.totalAspects > 0,
    isEmpty: overview.totalReviews === 0 || overview.totalAspects === 0,
    profile,
    cooccurrence,
    mixed,
    patterns,
    representatives,
    profileRatios,
  }
}

/** 占比展示（null 显示 —，不显示误导性 0%） */
export function formatInsightPercent(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return '—'
  return `${(ratio * 100).toFixed(1)}%`
}
