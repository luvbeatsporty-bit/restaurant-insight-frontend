/**
 * Customer Insights 统计纯函数单元测试（Phase 3B-8）。
 * 数据为自制测试样本，不读 Test 数据、不读 localStorage、不依赖 DOM。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import type { ReviewResult, Sentiment } from '../src/types/api.ts'
import {
  buildCustomerInsights, classifyReviewSentiment, computeAspectCooccurrence,
  computeAspectMentionRows, computeKeyFeedbackPatterns, computeMixedFeedback,
  computeRepresentativeReviews, computeReviewSentimentProfile, countReviewsWithSentiment,
  formatInsightPercent, COOCCURRENCE_TOP_LIMIT, REPRESENTATIVE_LIMIT,
} from '../src/state/customerInsightsStats.ts'

function r(id: string, text: string, aspects: Array<[string, Sentiment]>): ReviewResult {
  return {
    review_id: id,
    text,
    aspects: aspects.map(([aspect, sentiment], i) => ({
      aspect, sentiment, start_offset: i, end_offset: i + 1,
    })),
  }
}

// ---------------------------------------------------------------------------
// Review Sentiment Profile
// ---------------------------------------------------------------------------

test('Positive-only：≥1 aspect 且全部 positive', () => {
  const p = computeReviewSentimentProfile([r('a', 'great food', [['food', 'positive']])])
  assert.equal(p.positiveOnlyReviews, 1)
  assert.equal(p.totalReviews, 1)
  assert.equal(p.exclusiveCategoriesSum, 1)
})

test('Negative-only：≥1 aspect 且全部 negative', () => {
  const p = computeReviewSentimentProfile([r('a', 'bad', [['service', 'negative']])])
  assert.equal(p.negativeOnlyReviews, 1)
})

test('Neutral-only：≥1 aspect 且全部 neutral', () => {
  const p = computeReviewSentimentProfile([r('a', 'ok', [['ambience', 'neutral']])])
  assert.equal(p.neutralOnlyReviews, 1)
})

test('Conflict-only：全部 conflict', () => {
  const p = computeReviewSentimentProfile([r('a', 'weird', [['food', 'conflict']])])
  assert.equal(p.conflictOnlyReviews, 1)
  assert.equal(p.conflictContainingReviews, 1)
})

test('Mixed Sentiment：一条评论两种 sentiment', () => {
  const p = computeReviewSentimentProfile([
    r('a', 'good food bad service', [['food', 'positive'], ['service', 'negative']]),
  ])
  assert.equal(p.mixedSentimentReviews, 1)
  assert.equal(p.positiveOnlyReviews, 0)
})

test('Conflict-containing：含 conflict 可与其他类交叉', () => {
  const p = computeReviewSentimentProfile([
    r('a', 'mixed with conflict', [['food', 'positive'], ['service', 'conflict']]),
  ])
  assert.equal(p.mixedSentimentReviews, 1)
  assert.equal(p.conflictContainingReviews, 1)
  // mixed + conflict-containing 交叉，互斥六类之和仍等于总数
  assert.equal(p.exclusiveCategoriesSum, p.totalReviews)
  assert.notEqual(p.mixedSentimentReviews + p.conflictContainingReviews, p.totalReviews)
})

test('No Aspect：aspects.length === 0', () => {
  const p = computeReviewSentimentProfile([r('a', 'nothing', [])])
  assert.equal(p.noAspectReviews, 1)
  assert.equal(p.reviewsWithoutAspects, 1)
  assert.equal(p.reviewsWithAspects, 0)
})

test('一条评论多个 aspect 同情感仍为 only', () => {
  const p = computeReviewSentimentProfile([
    r('a', 'great', [['food', 'positive'], ['service', 'positive'], ['ambience', 'positive']]),
  ])
  assert.equal(p.positiveOnlyReviews, 1)
})

test('一条评论重复 aspect 不改变评论数', () => {
  const p = computeReviewSentimentProfile([
    r('a', 'food food', [['food', 'positive'], ['food', 'positive']]),
  ])
  assert.equal(p.totalReviews, 1)
  assert.equal(p.positiveOnlyReviews, 1)
})

test('空批次：所有计数为 0', () => {
  const p = computeReviewSentimentProfile([])
  assert.equal(p.totalReviews, 0)
  assert.equal(p.exclusiveCategoriesSum, 0)
  assert.equal(p.conflictContainingReviews, 0)
})

test('四类 sentiment 组合：互斥六类相加 = 总数', () => {
  const reviews = [
    r('1', 'p', [['a', 'positive']]),
    r('2', 'n', [['b', 'negative']]),
    r('3', 'neu', [['c', 'neutral']]),
    r('4', 'c', [['d', 'conflict']]),
    r('5', 'mix', [['a', 'positive'], ['b', 'negative']]),
    r('6', 'three', [['a', 'positive'], ['b', 'negative'], ['c', 'neutral']]),
    r('7', 'none', []),
    r('8', 'pc', [['a', 'positive'], ['d', 'conflict']]),
  ]
  const p = computeReviewSentimentProfile(reviews)
  assert.equal(p.totalReviews, 8)
  assert.equal(p.exclusiveCategoriesSum, 8)
  assert.equal(p.positiveOnlyReviews, 1)
  assert.equal(p.negativeOnlyReviews, 1)
  assert.equal(p.neutralOnlyReviews, 1)
  assert.equal(p.conflictOnlyReviews, 1)
  assert.equal(p.mixedSentimentReviews, 3) // 5,6,8
  assert.equal(p.noAspectReviews, 1)
  assert.equal(p.conflictContainingReviews, 2) // 4,8
})

test('classifyReviewSentiment 无效 sentiment 不崩溃', () => {
  const c = classifyReviewSentiment({ id: 'x', text: 'x', aspects: [] })
  assert.equal(c.category, 'no_aspect')
})

test('重复 review_id 合并 aspect，只算一条评论', () => {
  const p = computeReviewSentimentProfile([
    r('dup', 'first', [['food', 'positive']]),
    r('dup', 'first', [['service', 'negative']]),
  ])
  assert.equal(p.totalReviews, 1)
  assert.equal(p.mixedSentimentReviews, 1)
})

// ---------------------------------------------------------------------------
// Aspect Co-occurrence
// ---------------------------------------------------------------------------

test('两个 aspect 共现', () => {
  const c = computeAspectCooccurrence([
    r('a', 'x', [['food', 'positive'], ['service', 'negative']]),
  ])
  assert.equal(c.totalPairs, 1)
  assert.equal(c.pairs[0].reviewCount, 1)
  assert.ok(c.pairs[0].aspectA === 'food' || c.pairs[0].aspectA === 'service')
})

test('三个 aspect 生成三个无序组合', () => {
  const c = computeAspectCooccurrence([
    r('a', 'x', [['food', 'positive'], ['service', 'negative'], ['price', 'neutral']]),
  ])
  assert.equal(c.totalPairs, 3)
})

test('同一评论重复 aspect 不重复计数', () => {
  const c = computeAspectCooccurrence([
    r('a', 'x', [['food', 'positive'], ['food', 'negative'], ['service', 'negative']]),
  ])
  assert.equal(c.totalPairs, 1)
  assert.equal(c.pairs[0].reviewCount, 1)
})

test('多条评论共现计数', () => {
  const c = computeAspectCooccurrence([
    r('a', 'x', [['food', 'positive'], ['service', 'negative']]),
    r('b', 'y', [['food', 'neutral'], ['service', 'positive']]),
  ])
  assert.equal(c.pairs[0].reviewCount, 2)
  assert.deepEqual(c.pairs[0].reviewIds.sort(), ['a', 'b'])
})

test('aspect 原始字符串精确匹配，大小写不同不合并', () => {
  const c = computeAspectCooccurrence([
    r('a', 'x', [['Food', 'positive'], ['service', 'negative']]),
    r('b', 'y', [['food', 'positive'], ['service', 'negative']]),
  ])
  // Food+service 与 food+service 是两个不同组合
  assert.equal(c.totalPairs, 2)
})

test('没有共现组合的批次', () => {
  const c = computeAspectCooccurrence([
    r('a', 'x', [['food', 'positive']]),
    r('b', 'y', [['service', 'negative']]),
  ])
  assert.equal(c.totalPairs, 0)
  assert.equal(c.topPairs.length, 0)
})

test('空批次共现', () => {
  const c = computeAspectCooccurrence([])
  assert.equal(c.totalPairs, 0)
  assert.equal(c.truncated, false)
})

test('共现排序稳定：评论数降序 → aspectA → aspectB', () => {
  const c = computeAspectCooccurrence([
    r('1', 'a', [['food', 'positive'], ['service', 'positive']]),
    r('2', 'b', [['food', 'positive'], ['service', 'positive']]),
    r('3', 'c', [['ambience', 'positive'], ['food', 'positive']]),
  ])
  assert.equal(c.pairs[0].reviewCount, 2)
  assert.equal(c.pairs[1].reviewCount, 1)
  for (let i = 1; i < c.pairs.length; i += 1) {
    assert.ok(c.pairs[i - 1].reviewCount >= c.pairs[i].reviewCount)
  }
})

test('共现证据最多 3 条真实评论', () => {
  const reviews = Array.from({ length: 6 }, (_, i) =>
    r(`r${i}`, `text${i}`, [['food', 'positive'], ['service', 'positive']]))
  const c = computeAspectCooccurrence(reviews)
  assert.equal(c.pairs[0].reviewCount, 6)
  assert.equal(c.pairs[0].evidence.length, 3)
})

test('共现 TOP 截断标记：完整 pairs 保留', () => {
  const aspects = Array.from({ length: 6 }, (_, i) => `a${i}`)
  const c = computeAspectCooccurrence([
    r('x', 'x', aspects.map((a) => [a, 'positive' as Sentiment])),
  ])
  assert.equal(c.totalPairs, 15) // C(6,2)
  assert.equal(c.topPairs.length, COOCCURRENCE_TOP_LIMIT)
  assert.equal(c.truncated, true)
  assert.equal(c.pairs.length, 15) // 不静默丢弃
})

test('无效空 aspect 字符串被忽略', () => {
  const c = computeAspectCooccurrence([
    r('a', 'x', [['', 'positive'], ['food', 'positive']]),
  ])
  assert.equal(c.totalPairs, 0)
})

// ---------------------------------------------------------------------------
// Mixed Feedback
// ---------------------------------------------------------------------------

test('Positive + Negative Mixed Feedback', () => {
  const m = computeMixedFeedback([
    r('a', 'x', [['food', 'positive'], ['service', 'negative']]),
  ])
  assert.equal(m.mixedFeedbackReviews, 1)
  assert.equal(m.positiveNegativeReviews, 1)
})

test('Positive + Neutral', () => {
  const m = computeMixedFeedback([
    r('a', 'x', [['food', 'positive'], ['ambience', 'neutral']]),
  ])
  assert.equal(m.positiveNeutralReviews, 1)
})

test('Negative + Neutral', () => {
  const m = computeMixedFeedback([
    r('a', 'x', [['service', 'negative'], ['ambience', 'neutral']]),
  ])
  assert.equal(m.negativeNeutralReviews, 1)
})

test('三种情感共存', () => {
  const m = computeMixedFeedback([
    r('a', 'x', [['food', 'positive'], ['service', 'negative'], ['ambience', 'neutral']]),
  ])
  assert.equal(m.threeSentimentReviews, 1)
  assert.equal(m.mixedFeedbackReviews, 1)
})

test('含 Conflict 的混合评论单独统计', () => {
  const m = computeMixedFeedback([
    r('a', 'x', [['food', 'positive'], ['service', 'conflict']]),
  ])
  assert.equal(m.conflictMixedReviews, 1)
  assert.equal(m.positiveNegativeReviews, 0) // conflict 不并入 negative
})

test('只有一种 sentiment 不算 mixed', () => {
  const m = computeMixedFeedback([
    r('a', 'x', [['food', 'positive'], ['service', 'positive']]),
  ])
  assert.equal(m.mixedFeedbackReviews, 0)
})

test('没有 aspect 不算 mixed', () => {
  const m = computeMixedFeedback([r('a', 'x', [])])
  assert.equal(m.mixedFeedbackReviews, 0)
})

test('同一评论多个 Negative aspect 不重复计算评论数', () => {
  const m = computeMixedFeedback([
    r('a', 'x', [['food', 'positive'], ['service', 'negative'], ['waiter', 'negative']]),
  ])
  assert.equal(m.positiveNegativeReviews, 1)
})

test('混合评论预览上限', () => {
  const reviews = Array.from({ length: 8 }, (_, i) =>
    r(`r${i}`, `text${i}`, [['food', 'positive'], ['service', 'negative']]))
  const m = computeMixedFeedback(reviews)
  assert.equal(m.mixedFeedbackReviews, 8)
  assert.equal(m.totalMixedReviews, 8)
  assert.equal(m.reviews.length, 5)
})

// ---------------------------------------------------------------------------
// Key Feedback Patterns
// ---------------------------------------------------------------------------

test('Aspect 评论数与实例数区分', () => {
  const results = [
    r('a', 'x', [['food', 'positive'], ['food', 'negative']]),
    r('b', 'y', [['food', 'positive']]),
  ]
  const rows = computeAspectMentionRows(results)
  const food = rows.find((row) => row.aspect === 'food')!
  assert.equal(food.instances, 3)
  assert.equal(food.reviewCount, 2)
  assert.equal(food.positiveInstances, 2)
  assert.equal(food.negativeInstances, 1)
})

test('countReviewsWithSentiment 同一评论多实例只计 1', () => {
  const results = [r('a', 'x', [['food', 'positive'], ['food', 'positive']])]
  assert.equal(countReviewsWithSentiment(results, 'food', 'positive'), 1)
})

test('Positive 排序：评论数降序', () => {
  const rows = computeAspectMentionRows([
    r('a', 'x', [['food', 'positive']]),
    r('b', 'y', [['food', 'positive']]),
    r('c', 'z', [['service', 'positive']]),
  ])
  assert.equal(rows[0].aspect, 'food')
  assert.equal(rows[0].reviewCount, 2)
})

test('Negative 排序进入洞察，Conflict 不进入', () => {
  const results = [
    r('a', 'x', [['service', 'negative'], ['service', 'negative']]),
    r('b', 'y', [['service', 'negative']]),
    r('c', 'z', [['food', 'conflict']]),
  ]
  const c = computeAspectCooccurrence(results)
  const m = computeMixedFeedback(results)
  const patterns = computeKeyFeedbackPatterns(results, c, m)
  const neg = patterns.find((p) => p.kind === 'negative')!
  assert.ok(neg)
  assert.match(neg.aspect!, /service/)
  assert.doesNotMatch(neg.stats, /food.*Negative in/)
})

test('共现排名进入洞察', () => {
  const results = [
    r('a', 'x', [['food', 'positive'], ['service', 'positive']]),
    r('b', 'y', [['food', 'positive'], ['service', 'positive']]),
  ]
  const c = computeAspectCooccurrence(results)
  const m = computeMixedFeedback(results)
  const patterns = computeKeyFeedbackPatterns(results, c, m)
  const co = patterns.find((p) => p.kind === 'cooccurrence')!
  assert.ok(co)
  assert.match(co.observation, /2 distinct reviews/)
})

test('无数据状态：patterns 为空', () => {
  const patterns = computeKeyFeedbackPatterns([], computeAspectCooccurrence([]), computeMixedFeedback([]))
  assert.equal(patterns.length, 0)
})

// ---------------------------------------------------------------------------
// Representative Reviews
// ---------------------------------------------------------------------------

test('代表性评论原文逐字一致、review_id 正确', () => {
  const results = [
    r('R1', 'The food was excellent today.', [['food', 'positive']]),
    r('R2', 'Service was terrible.', [['service', 'negative']]),
  ]
  const profile = computeReviewSentimentProfile(results)
  const c = computeAspectCooccurrence(results)
  const m = computeMixedFeedback(results)
  const rep = computeRepresentativeReviews(results, profile, c, m)
  assert.equal(rep.positive[0].review_id, 'R1')
  assert.equal(rep.positive[0].text, 'The food was excellent today.')
  assert.equal(rep.negative[0].review_id, 'R2')
  assert.equal(rep.negative[0].text, 'Service was terrible.')
})

test('代表性评论 aspect 与 sentiment 对应', () => {
  const results = [r('R1', 'good food', [['food', 'positive'], ['service', 'negative']])]
  const profile = computeReviewSentimentProfile(results)
  const c = computeAspectCooccurrence(results)
  const m = computeMixedFeedback(results)
  const rep = computeRepresentativeReviews(results, profile, c, m)
  assert.equal(rep.mixed[0].tags.length, 2)
  assert.deepEqual(
    rep.mixed[0].tags.map((t) => [t.aspect, t.sentiment]),
    [['food', 'positive'], ['service', 'negative']],
  )
})

test('代表性评论不重复凑数、不虚构证据', () => {
  const results = Array.from({ length: 6 }, (_, i) =>
    r(`p${i}`, `great${i}`, [['food', 'positive']]))
  const profile = computeReviewSentimentProfile(results)
  const c = computeAspectCooccurrence(results)
  const m = computeMixedFeedback(results)
  const rep = computeRepresentativeReviews(results, profile, c, m)
  assert.equal(rep.positive.length, REPRESENTATIVE_LIMIT)
  assert.equal(new Set(rep.positive.map((x) => x.review_id)).size, REPRESENTATIVE_LIMIT)
})

test('无效 review_id（空）以行号兜底，不生成虚假证据', () => {
  const results = [r('', 'some text', [['food', 'positive']])]
  const insights = buildCustomerInsights('csv_x', results)
  assert.equal(insights.totalReviews, 1)
  assert.equal(insights.representatives.positive.length, 1)
  assert.match(insights.representatives.positive[0].review_id, /__unnamed_1/)
})

// ---------------------------------------------------------------------------
// 总聚合与边界
// ---------------------------------------------------------------------------

test('buildCustomerInsights：评论数/实例数/无 aspect 评论', () => {
  const insights = buildCustomerInsights('csv_x', [
    r('a', 'x', [['food', 'positive'], ['service', 'negative']]),
    r('b', 'y', []),
  ])
  assert.equal(insights.totalReviews, 2)
  assert.equal(insights.aspectInstances, 2)
  assert.equal(insights.reviewsWithAspects, 1)
  assert.equal(insights.reviewsWithoutAspects, 1)
  assert.equal(insights.hasInsights, true)
})

test('空批次：isEmpty，比例 null', () => {
  const insights = buildCustomerInsights('csv_x', [])
  assert.equal(insights.isEmpty, true)
  assert.equal(insights.hasInsights, false)
  assert.equal(insights.profileRatios.positive_only, null)
  assert.equal(formatInsightPercent(insights.profileRatios.positive_only), '—')
})

test('无 aspect 批次：isEmpty（无可分析方面）', () => {
  const insights = buildCustomerInsights('csv_x', [r('a', 'x', []), r('b', 'y', [])])
  assert.equal(insights.isEmpty, true)
  assert.equal(insights.profile.noAspectReviews, 2)
})

test('批次切换数据隔离：不同批次独立计算', () => {
  const batchA = [r('a', 'x', [['food', 'positive'], ['service', 'negative']])]
  const batchB = [r('b', 'y', [['ambience', 'neutral']])]
  const ia = buildCustomerInsights('A', batchA)
  const ib = buildCustomerInsights('B', batchB)
  assert.equal(ia.batchId, 'A')
  assert.equal(ib.batchId, 'B')
  assert.equal(ia.totalReviews, 1)
  assert.equal(ib.totalReviews, 1)
  assert.equal(ia.mixed.mixedFeedbackReviews, 1)
  assert.equal(ib.mixed.mixedFeedbackReviews, 0)
  assert.equal(ia.cooccurrence.totalPairs, 1)
  assert.equal(ib.cooccurrence.totalPairs, 0)
})

test('formatInsightPercent：0 与 null 区分', () => {
  assert.equal(formatInsightPercent(null), '—')
  assert.equal(formatInsightPercent(0), '0.0%')
  assert.equal(formatInsightPercent(0.375), '37.5%')
})
