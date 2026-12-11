/**
 * Aspect Analysis 统计口径单元测试（Phase 3B-5）。
 * 全部使用本测试文件内手工构造的英文评论结构，不读取 Test 数据、不读 demo、不发请求。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeAspectAnalysis, DETAIL_EVIDENCE_LIMIT, findAspectDetail, previewEvidence,
} from '../src/state/aspectAnalysisStats.ts'
import type { ReviewResult, Sentiment, StatBlob } from '../src/types/api.ts'

function review(id: string, ...aspects: Array<[string, Sentiment]>): ReviewResult {
  return {
    review_id: id,
    text: `text of ${id}`,
    aspects: aspects.map(([aspect, sentiment], index) => ({
      aspect, sentiment, start_offset: index * 10, end_offset: index * 10 + aspect.length,
    })),
  }
}

function approxStats(): StatBlob {
  return {
    basic: { total_reviews: 0, analyzed_reviews: 0, no_aspect_reviews: 0, total_aspects: 0 },
    sentiments: {
      positive: { count: 0, ratio: 0 }, negative: { count: 0, ratio: 0 },
      neutral: { count: 0, ratio: 0 }, conflict: { count: 0, ratio: 0 },
    },
    top_aspects: [{ aspect: 'food', count: 1, approx_category: 'food', category_source: 'rule_based_approx' }],
    aspect_distribution: [],
    top_negative_aspects: [],
    notes: [],
  }
}

// 1. 多 aspect 统计 + 2. 多 sentiment 统计
test('多 aspect 与多 sentiment：四类计数与实例总数正确', () => {
  const s = computeAspectAnalysis([
    review('R1', ['food', 'positive'], ['service', 'negative']),
    review('R2', ['food', 'negative'], ['ambience', 'neutral'], ['food', 'conflict']),
  ])
  assert.equal(s.totalReviews, 2)
  assert.equal(s.totalAspects, 5)
  assert.equal(s.uniqueAspectCount, 3)
  assert.deepEqual(s.sentimentCounts, { positive: 1, negative: 2, neutral: 1, conflict: 1 })
  const food = s.rows.find((row) => row.aspect === 'food')!
  assert.deepEqual(food.sentiments, { positive: 1, negative: 1, neutral: 0, conflict: 1 })
  assert.equal(food.count, 3)
})

// 3. 实例数与评论数区分 + 4. review_id 去重 + 5. 同一评论重复 aspect
test('实例数与评论数区分：同评论重复 aspect 只算 1 条评论但 2 个实例', () => {
  const s = computeAspectAnalysis([
    review('R1', ['food', 'negative'], ['food', 'negative']),
    review('R2', ['food', 'positive']),
  ])
  const food = s.rows.find((row) => row.aspect === 'food')!
  assert.equal(food.count, 3)          // R1 两个 negative + R2 一个 positive = 3 个实例
  assert.equal(food.reviewCount, 2)    // 2 条不同评论
  assert.equal(food.negativeReviewCount, 1) // 只有 R1 是 Negative 评论
  assert.equal(food.sentiments.negative, 2)
  // 证据按 review_id 去重，但同评论内 2 个 food 实例标签都保留
  assert.equal(food.evidence.length, 2)
  assert.equal(food.evidence.find((e) => e.review_id === 'R1')!.tags.length, 2)
  assert.equal(s.negativeReviewCount, 1) // 全批次按 review_id 去重
})

// 全批次去重：一条评论两个 Negative aspect 只计 1
test('全批次 Negative 评论数按 review_id 去重，不按 aspect 累加', () => {
  const s = computeAspectAnalysis([
    review('R1', ['food', 'negative'], ['service', 'negative']),
    review('R2', ['food', 'negative']),
  ])
  assert.equal(s.negativeReviewCount, 2) // R1 + R2，不是 3
  assert.equal(s.sentimentCounts.negative, 3)
})

// 6. 原始 aspect 大小写精确区分
test('原始 aspect 大小写精确区分：food 与 Food 是两个不同 aspect', () => {
  const s = computeAspectAnalysis([
    review('R1', ['food', 'positive']),
    review('R2', ['Food', 'positive']),
  ])
  assert.equal(s.uniqueAspectCount, 2)
  assert.ok(s.rows.some((row) => row.aspect === 'food'))
  assert.ok(s.rows.some((row) => row.aspect === 'Food'))
})

// 7. 排名排序稳定性
test('排名排序稳定：数量相同按 aspect 字母序', () => {
  const s = computeAspectAnalysis([
    review('R1', ['service', 'positive'], ['food', 'positive']),
    review('R2', ['service', 'positive'], ['food', 'positive']),
  ])
  assert.deepEqual(s.mentionRanking.map((row) => row.aspect), ['food', 'service'])
  assert.deepEqual(s.positiveRanking.map((row) => row.aspect), ['food', 'service'])
  assert.equal(s.negativeRanking.length, 0)
})

// 8. 四类 sentiment 占比 + 9. Conflict 单独统计
test('四类占比统一以该 aspect 全部实例为分母，Conflict 单独统计', () => {
  const rows: ReviewResult[] = []
  for (let i = 0; i < 5; i += 1) rows.push(review(`P${i}`, ['food', 'positive']))
  for (let i = 0; i < 4; i += 1) rows.push(review(`N${i}`, ['food', 'negative']))
  rows.push(review('U1', ['food', 'neutral']))
  const s = computeAspectAnalysis(rows)
  const food = s.rows.find((row) => row.aspect === 'food')!
  assert.equal(food.count, 10)
  assert.deepEqual(food.sentiments, { positive: 5, negative: 4, neutral: 1, conflict: 0 })
  assert.equal(food.ratios.positive, 0.5)
  assert.equal(food.ratios.negative, 0.4)
  assert.equal(food.ratios.neutral, 0.1)
  assert.equal(food.ratios.conflict, 0)
  assert.equal(s.sentimentRatios.negative, 0.4)
})

// 10. Negative 排名不包含 Conflict
test('Negative 排名不包含 Conflict：conflict 只作独立计数', () => {
  const s = computeAspectAnalysis([
    review('R1', ['food', 'conflict']),
    review('R2', ['food', 'conflict']),
    review('R3', ['service', 'negative']),
  ])
  assert.deepEqual(s.negativeRanking.map((row) => row.aspect), ['service'])
  const food = s.rows.find((row) => row.aspect === 'food')!
  assert.equal(food.sentiments.conflict, 2)
  assert.equal(food.sentiments.negative, 0)
  assert.equal(food.negativeReviewCount, 0)
})

// 11. Positive 排名口径
test('Positive 排名按 Positive 实例数降序，非总提及数', () => {
  const s = computeAspectAnalysis([
    review('R1', ['food', 'positive'], ['food', 'neutral'], ['food', 'conflict']),
    review('R2', ['service', 'positive'], ['service', 'positive']),
  ])
  assert.deepEqual(s.positiveRanking.map((row) => row.aspect), ['service', 'food'])
  assert.equal(s.positiveRanking[0].sentiments.positive, 2)
  assert.equal(s.positiveAspectCount, 2)
})

// 12. 详情评论证据与原始 results 一致
test('详情证据来自真实评论：原文、review_id、标签均保留', () => {
  const results = [
    { review_id: 'X1', text: 'The food was great and service slow.', aspects: [
      { aspect: 'food', sentiment: 'positive' as const, start_offset: 4, end_offset: 8 },
      { aspect: 'service', sentiment: 'negative' as const, start_offset: 25, end_offset: 32 },
    ] },
  ]
  const s = computeAspectAnalysis(results)
  const svc = findAspectDetail(s, 'service')!
  assert.equal(svc.evidence.length, 1)
  assert.equal(svc.evidence[0].review_id, 'X1')
  assert.equal(svc.evidence[0].text, 'The food was great and service slow.')
  assert.deepEqual(svc.evidence[0].tags.map((t) => t.aspect), ['service'])
  assert.deepEqual(svc.evidence[0].tags.map((t) => t.sentiment), ['negative'])
})

// 13. 全无 aspect 空状态
test('有评论但全部无 aspect：isEmpty=true，无非空占比或排名', () => {
  const s = computeAspectAnalysis([
    { review_id: 'E1', text: 'Nothing special.', aspects: [] },
    { review_id: 'E2', text: 'Just a normal day.', aspects: [] },
  ])
  assert.equal(s.totalReviews, 2)
  assert.equal(s.totalAspects, 0)
  assert.equal(s.uniqueAspectCount, 0)
  assert.equal(s.isEmpty, true)
  assert.equal(s.sentimentRatios.positive, null)
  assert.equal(s.sentimentRatios.negative, null)
  assert.equal(s.mentionRanking.length, 0)
  assert.equal(s.positiveRanking.length, 0)
  assert.equal(s.negativeRanking.length, 0)
})

// 14. 空批次
test('空批次：全部指标为 0 或 null，不崩溃', () => {
  const s = computeAspectAnalysis([])
  assert.equal(s.totalReviews, 0)
  assert.equal(s.totalAspects, 0)
  assert.equal(s.isEmpty, true)
  assert.deepEqual(s.sentimentCounts, { positive: 0, negative: 0, neutral: 0, conflict: 0 })
  assert.equal(s.sentimentRatios.conflict, null)
})

// 15. 单一 sentiment 时其余类别占比正确
test('单一 sentiment：其余三类占比为 0.0%，非 null', () => {
  const s = computeAspectAnalysis([review('R1', ['price', 'negative'])])
  const price = s.rows.find((row) => row.aspect === 'price')!
  assert.equal(price.ratios.negative, 1)
  assert.equal(price.ratios.positive, 0)
  assert.equal(price.ratios.neutral, 0)
  assert.equal(price.ratios.conflict, 0)
})

// 16. 无效 aspect 参数安全处理 + approx 标注 + 证据条数上限
test('无效 aspect 参数安全返回 null；approx 仅来自 stats；证据最多 5 条', () => {
  const rows: ReviewResult[] = []
  for (let i = 0; i < 7; i += 1) rows.push(review(`R${i}`, ['food', 'positive']))
  const s = computeAspectAnalysis(rows, approxStats())
  assert.equal(findAspectDetail(s, null), null)
  assert.equal(findAspectDetail(s, 'not-exist'), null)
  assert.equal(findAspectDetail(null, 'food'), null)
  const food = s.rows.find((row) => row.aspect === 'food')!
  assert.equal(food.approxCategory, 'food')
  assert.equal(food.categorySource, 'rule_based_approx')
  assert.equal(food.evidence.length, 7)
  assert.equal(DETAIL_EVIDENCE_LIMIT, 5)
  assert.equal(previewEvidence(food).length, 5)
  assert.equal(previewEvidence(food, 2).length, 2)
})
