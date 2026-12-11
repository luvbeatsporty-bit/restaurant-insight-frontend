/**
 * Issue Alerts 预警规则纯函数（Phase 3B-4）。
 *
 * 唯一业务数据来源：GET /api/jobs/{batch_id}/result 的 results 数组。
 * 只使用真实模型输出的 sentiment === 'negative' 触发提醒；Conflict 完全排除在触发之外。
 *
 * 规则要点：
 * - 原始 aspect 字符串精确聚合，不合并大小写、同义词或近似分类。
 * - 触发门槛：同一原始 aspect 至少出现在 MIN_NEGATIVE_REVIEWS 条不同评论的 Negative 预测中，
 *   按 review_id 去重，而不是按 Negative 实例数。
 * - Negative 占比分母 = 该 aspect 的全部四类情感实例数，不是评论数。
 * - 排序：不同 Negative 评论数降序 → Negative 实例数降序 → aspect 字母序（稳定）。
 *
 * 禁止：静态 demo 数据、Test 数据、confidence、顾客画像、严重/紧急等等级判断。
 */
import type { ReviewResult, Sentiment } from '../types/api'

/** 触发提醒所需的最少「不同 Negative 评论数」 */
export const MIN_NEGATIVE_REVIEWS = 2

export interface SentimentCounts {
  positive: number
  negative: number
  neutral: number
  conflict: number
}

export interface AlertEvidence {
  review_id: string
  text: string
  /** 该评论中与目标 aspect 精确匹配且 sentiment=negative 的原始标签 */
  negativeTags: Array<{ aspect: string; sentiment: 'negative' }>
}

export interface IssueAlert {
  /** 模型抽取的原始 aspect 字符串，精确保留 */
  aspect: string
  /** 该 aspect 的 Negative 实例总数 */
  negativeInstances: number
  /** 至少含一个该 aspect Negative 实例的不同 review_id 数量 */
  negativeReviewCount: number
  /** 该 aspect 四类情感实例数之和 */
  allInstances: number
  sentimentCounts: SentimentCounts
  /** negativeInstances / allInstances；allInstances 为 0 时返回 null */
  negativeRatio: number | null
  /** 支撑该提醒的全部真实评论（详情最多展示 3 条，其余保留供复核） */
  evidence: AlertEvidence[]
}

export interface IssueAlertSummary {
  /** 批次评论总数 = results.length，含无 aspect 的评论 */
  totalReviews: number
  /** 全批次按 review_id 去重的、至少含一个 Negative aspect 的评论数 */
  negativeReviewCount: number
  /** 全批次 Negative aspect 实例总数 */
  negativeInstances: number
  /** 达到提醒条件的原始 aspect 列表，已排序 */
  alerts: IssueAlert[]
}

const SENTIMENT_KEYS: Sentiment[] = ['positive', 'negative', 'neutral', 'conflict']

function emptyCounts(): SentimentCounts {
  return { positive: 0, negative: 0, neutral: 0, conflict: 0 }
}

/**
 * 从完整结果计算全部问题提醒。
 * 纯函数：不读 localStorage、不发请求、不修改输入。
 */
export function computeIssueAlerts(results: ReviewResult[]): IssueAlertSummary {
  const rows = Array.isArray(results) ? results : []

  // aspect（原始字符串）→ 四类实例计数
  const counts = new Map<string, SentimentCounts>()
  // aspect（原始字符串）→ 含该 aspect Negative 实例的不同 review_id 集合
  const negativeReviewIds = new Map<string, Set<string>>()
  // 全批次含任意 Negative aspect 的不同 review_id（按评论去重）
  const batchNegativeReviewIds = new Set<string>()
  let batchNegativeInstances = 0

  for (const review of rows) {
    const reviewId = String(review.review_id ?? '')
    let reviewHasNegative = false

    for (const item of review.aspects ?? []) {
      const aspect = String(item.aspect ?? '')
      const sentiment = item.sentiment

      if (!counts.has(aspect)) counts.set(aspect, emptyCounts())
      if (SENTIMENT_KEYS.includes(sentiment)) {
        counts.get(aspect)![sentiment] += 1
      }

      if (sentiment === 'negative') {
        batchNegativeInstances += 1
        reviewHasNegative = true
        if (!negativeReviewIds.has(aspect)) negativeReviewIds.set(aspect, new Set())
        negativeReviewIds.get(aspect)!.add(reviewId)
      }
      // Conflict / neutral / positive 一律不进入提醒触发集合。
    }

    if (reviewHasNegative) batchNegativeReviewIds.add(reviewId)
  }

  const alerts: IssueAlert[] = []
  for (const [aspect, sentimentCounts] of counts) {
    const reviewIds = negativeReviewIds.get(aspect) ?? new Set<string>()
    if (reviewIds.size < MIN_NEGATIVE_REVIEWS) continue

    const negativeInstances = sentimentCounts.negative
    const allInstances = SENTIMENT_KEYS.reduce((sum, key) => sum + sentimentCounts[key], 0)

    const evidence: AlertEvidence[] = rows
      .filter((review) => reviewIds.has(String(review.review_id ?? '')))
      .map((review) => ({
        review_id: String(review.review_id ?? ''),
        text: String(review.text ?? ''),
        negativeTags: (review.aspects ?? [])
          .filter((item) => String(item.aspect ?? '') === aspect && item.sentiment === 'negative')
          .map(() => ({ aspect, sentiment: 'negative' as const })),
      }))

    alerts.push({
      aspect,
      negativeInstances,
      negativeReviewCount: reviewIds.size,
      allInstances,
      sentimentCounts: { ...sentimentCounts },
      negativeRatio: allInstances > 0 ? negativeInstances / allInstances : null,
      evidence,
    })
  }

  // 稳定排序：不同 Negative 评论数降序 → Negative 实例数降序 → 原始 aspect 字母序
  alerts.sort((a, b) =>
    b.negativeReviewCount - a.negativeReviewCount ||
    b.negativeInstances - a.negativeInstances ||
    a.aspect.localeCompare(b.aspect, 'zh-CN', { sensitivity: 'variant' }),
  )

  return {
    totalReviews: rows.length,
    negativeReviewCount: batchNegativeReviewIds.size,
    negativeInstances: batchNegativeInstances,
    alerts,
  }
}

/** 提醒详情最多展示的真实评论条数；其余通过 Review Explorer 查看。 */
export const EVIDENCE_PREVIEW_LIMIT = 3

/** 取提醒证据预览（原始评论，不改写、不截断正文）。 */
export function previewEvidence(alert: IssueAlert, limit = EVIDENCE_PREVIEW_LIMIT): AlertEvidence[] {
  return alert.evidence.slice(0, Math.max(0, limit))
}
