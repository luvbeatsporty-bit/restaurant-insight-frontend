/**
 * Phase 3B-2 Overview 统计口径单元测试。
 * 运行：npm run test:stats
 * 使用 node:test，不引入 Test 数据集；用例为手工构造的英文评论推理结果。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { computeOverviewStats, formatPercent } from '../src/state/overviewStats.ts'
import type { ReviewResult, StatBlob } from '../src/types/api.ts'

const fakeStats: StatBlob = {
  basic: { total_reviews: 5, analyzed_reviews: 4, no_aspect_reviews: 1, total_aspects: 6 },
  sentiments: {
    positive: { count: 1, ratio: 0.1667 },
    negative: { count: 3, ratio: 0.5 },
    neutral: { count: 1, ratio: 0.1667 },
    conflict: { count: 1, ratio: 0.1667 },
  },
  top_aspects: [{ aspect: 'food', count: 3, approx_category: 'food', category_source: 'rule_based_approx' }],
  aspect_distribution: [{
    aspect: 'food',
    count: 3,
    sentiments: { positive: 1, negative: 1, neutral: 0, conflict: 1 },
    approx_category: 'food',
    category_source: 'rule_based_approx',
  }],
  top_negative_aspects: [],
  notes: [],
}

const mixedResults: ReviewResult[] = [
  {
    review_id: 'R1',
    text: 'food was good but service was slow',
    aspects: [
      { aspect: 'food', sentiment: 'positive', start_offset: 0, end_offset: 4 },
      { aspect: 'service', sentiment: 'negative', start_offset: 15, end_offset: 22 },
    ],
  },
  {
    review_id: 'R2',
    text: 'food was bad and staff was rude',
    aspects: [
      { aspect: 'food', sentiment: 'negative', start_offset: 0, end_offset: 4 },
      { aspect: 'staff', sentiment: 'negative', start_offset: 17, end_offset: 22 },
    ],
  },
  {
    review_id: 'R3',
    text: 'nothing special',
    aspects: [],
  },
  {
    review_id: 'R4',
    text: 'food good but bad',
    aspects: [
      { aspect: 'food', sentiment: 'conflict', start_offset: 0, end_offset: 4 },
    ],
  },
  {
    review_id: 'R5',
    text: 'ambience okay',
    aspects: [
      { aspect: 'ambience', sentiment: 'neutral', start_offset: 0, end_offset: 8 },
    ],
  },
]

test('混合批次：评论数含无 aspect 评论，情感占比分母为全部 aspect 实例', () => {
  const stats = computeOverviewStats(mixedResults, fakeStats)

  assert.equal(stats.totalReviews, 5)
  assert.equal(stats.analyzedReviews, 4)
  assert.equal(stats.noAspectReviews, 1)
  assert.equal(stats.totalAspects, 6)
  assert.deepEqual(stats.sentimentCounts, {
    positive: 1, negative: 3, neutral: 1, conflict: 1,
  })
  assert.deepEqual(stats.sentimentRatios, {
    positive: 0.1667, negative: 0.5, neutral: 0.1667, conflict: 0.1667,
  })

  const food = stats.aspectRows.find((row) => row.aspect === 'food')
  assert.ok(food)
  assert.equal(food.count, 3)
  assert.equal(food.sentiments.positive, 1)
  assert.equal(food.sentiments.negative, 1)
  assert.equal(food.sentiments.conflict, 1)
  assert.equal(food.positiveRatio, 0.3333) // 方面内分母 = 该 aspect 出现次数 3
  assert.equal(food.negativeRatio, 0.3333)
  assert.equal(food.approxCategory, 'food')
  assert.equal(food.categorySource, 'rule_based_approx')

  assert.deepEqual(
    stats.topNegativeRows.map((row) => row.aspect).sort(),
    ['food', 'service', 'staff'],
  )
})

test('aspect 为原始自由文本：大小写不同不合并', () => {
  const results: ReviewResult[] = [{
    review_id: 'R1',
    text: 'Service was slow, service was rude',
    aspects: [
      { aspect: 'Service', sentiment: 'negative', start_offset: 0, end_offset: 7 },
      { aspect: 'service', sentiment: 'negative', start_offset: 19, end_offset: 26 },
    ],
  }]
  const stats = computeOverviewStats(results)
  assert.equal(stats.totalAspects, 2)
  assert.equal(stats.uniqueAspectCount, 2)
  assert.deepEqual(stats.aspectRows.map((row) => row.aspect).sort(), ['Service', 'service'])
})

test('全部评论无 aspect：比例必须为空状态，不显示 0%', () => {
  const results: ReviewResult[] = [
    { review_id: 'R1', text: 'nothing to say', aspects: [] },
    { review_id: 'R2', text: 'ordinary', aspects: [] },
  ]
  const stats = computeOverviewStats(results)
  assert.equal(stats.totalReviews, 2)
  assert.equal(stats.analyzedReviews, 0)
  assert.equal(stats.noAspectReviews, 2)
  assert.equal(stats.totalAspects, 0)
  assert.deepEqual(stats.sentimentRatios, {
    positive: null, negative: null, neutral: null, conflict: null,
  })
  assert.equal(stats.aspectRows.length, 0)
  assert.equal(formatPercent(null), '—')
})

test('Conflict 单独计数，不作为负面预警触发', () => {
  const results: ReviewResult[] = [{
    review_id: 'R1',
    text: 'food good but bad',
    aspects: [{ aspect: 'food', sentiment: 'conflict', start_offset: 0, end_offset: 4 }],
  }]
  const stats = computeOverviewStats(results)
  assert.equal(stats.sentimentCounts.conflict, 1)
  assert.equal(stats.sentimentRatios.conflict, 1)
  assert.equal(stats.sentimentCounts.negative, 0)
  assert.equal(stats.topNegativeRows.length, 0)
})

test('formatPercent 按一位小数展示真实比例', () => {
  assert.equal(formatPercent(0.5), '50.0%')
  assert.equal(formatPercent(0.1667), '16.7%')
  assert.equal(formatPercent(1), '100.0%')
})
