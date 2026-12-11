/**
 * Phase 3B-4 Issue Alerts 预警规则与处理状态单元测试。
 * 运行：npm run test:alerts
 * 用例均为手工构造的英文评论推理结果，不读取任何 Test 数据或静态 demo。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeIssueAlerts, MIN_NEGATIVE_REVIEWS, previewEvidence, EVIDENCE_PREVIEW_LIMIT,
} from '../src/state/issueAlertRules.ts'
import {
  ALERT_STATUS_LABEL, getAlertStatus, isAlertStatus, parseAlertStatusMap, setAlertStatus,
} from '../src/state/alertStatusStore.ts'
import type { AlertStatusMap } from '../src/state/alertStatusStore.ts'
import type { ReviewResult } from '../src/types/api.ts'

function review(id: string, items: Array<[string, string]>): ReviewResult {
  return {
    review_id: id,
    text: `review text for ${id}`,
    aspects: items.map(([aspect, sentiment]) => ({
      aspect,
      sentiment: sentiment as ReviewResult['aspects'][number]['sentiment'],
      start_offset: 0,
      end_offset: aspect.length,
    })),
  }
}

test('门槛常量：MIN_NEGATIVE_REVIEWS = 2', () => {
  assert.equal(MIN_NEGATIVE_REVIEWS, 2)
})

test('A. 达到门槛：两条不同评论的 food=negative 生成提醒', () => {
  const summary = computeIssueAlerts([
    review('A', [['food', 'negative']]),
    review('B', [['food', 'negative']]),
  ])
  assert.equal(summary.alerts.length, 1)
  assert.equal(summary.alerts[0].aspect, 'food')
  assert.equal(summary.alerts[0].negativeInstances, 2)
  assert.equal(summary.alerts[0].negativeReviewCount, 2)
  assert.equal(summary.negativeReviewCount, 2)
  assert.equal(summary.negativeInstances, 2)
})

test('B. 未达门槛：单条评论的 service=negative 不生成提醒', () => {
  const summary = computeIssueAlerts([review('A', [['service', 'negative']])])
  assert.equal(summary.alerts.length, 0)
  assert.equal(summary.negativeReviewCount, 1, '全批次去重统计仍计 1 条 Negative 评论')
  assert.equal(summary.negativeInstances, 1)
})

test('C. 同一评论重复 aspect：实例 2 但不同评论 1，不提醒', () => {
  const summary = computeIssueAlerts([
    review('A', [['food', 'negative'], ['food', 'negative']]),
    review('B', [['food', 'positive']]),
  ])
  assert.equal(summary.alerts.length, 0)
  const food = {
    negativeInstances: summary.negativeInstances,
    negativeReviewCount: summary.negativeReviewCount,
  }
  assert.deepEqual(food, { negativeInstances: 2, negativeReviewCount: 1 })
})

test('D. 多 aspect：food 达门槛、service 未达门槛', () => {
  const summary = computeIssueAlerts([
    review('A', [['food', 'negative'], ['service', 'negative']]),
    review('B', [['food', 'negative']]),
  ])
  assert.deepEqual(summary.alerts.map((alert) => alert.aspect), ['food'])
  assert.equal(summary.negativeReviewCount, 2, '全批次 Negative 评论按 review_id 去重')
  assert.equal(summary.negativeInstances, 3)
})

test('E. Conflict 排除：Conflict 不帮助达到门槛', () => {
  const summary = computeIssueAlerts([
    review('A', [['food', 'conflict']]),
    review('B', [['food', 'negative']]),
  ])
  assert.equal(summary.alerts.length, 0)
  assert.equal(summary.negativeReviewCount, 1)
  assert.equal(summary.negativeInstances, 1)
  // Conflict 被计数为普通实例，但不参与触发，也不得出错
  assert.ok(summary.alerts.every((alert) => alert.sentimentCounts.conflict === 0))
})

test('F. 情感占比：Positive=5 Negative=4 Neutral=1 Conflict=0 → 40%', () => {
  const rows = [
    review('P1', [['food', 'positive']]), review('P2', [['food', 'positive']]),
    review('P3', [['food', 'positive']]), review('P4', [['food', 'positive']]),
    review('P5', [['food', 'positive']]),
    review('N1', [['food', 'negative']]), review('N2', [['food', 'negative']]),
    review('N3', [['food', 'negative']]), review('N4', [['food', 'negative']]),
    review('U1', [['food', 'neutral']]),
  ]
  const summary = computeIssueAlerts(rows)
  const food = summary.alerts.find((alert) => alert.aspect === 'food')!
  assert.deepEqual(food.sentimentCounts, { positive: 5, negative: 4, neutral: 1, conflict: 0 })
  assert.equal(food.allInstances, 10)
  assert.equal(food.negativeRatio, 0.4)
})

test('G. 大小写精确区分：food 与 Food 分别统计，均未达门槛', () => {
  const summary = computeIssueAlerts([
    review('A', [['food', 'negative']]),
    review('B', [['Food', 'negative']]),
  ])
  assert.equal(summary.alerts.length, 0)
  assert.equal(summary.negativeReviewCount, 2, '不同 aspect 但同一评论集合，按 review_id 去重')
  assert.equal(summary.negativeInstances, 2)
})

test('H. 全批次去重：food 与 service 跨评论命中，总数为 2 而非 3', () => {
  const summary = computeIssueAlerts([
    review('A', [['food', 'negative'], ['service', 'negative']]),
    review('B', [['food', 'negative']]),
  ])
  assert.equal(summary.negativeReviewCount, 2)
  assert.equal(summary.negativeInstances, 3)
})

test('排序：不同评论数降序 → Negative 实例数降序 → aspect 字母序', () => {
  const summary = computeIssueAlerts([
    review('A', [['aaa', 'negative']]), review('B', [['aaa', 'negative']]),
    review('C', [['zzz', 'negative']]), review('D', [['zzz', 'negative']]),
    review('E', [['mmm', 'negative']]), review('F', [['mmm', 'negative']]),
    review('G', [['mmm', 'negative']]),
  ])
  assert.deepEqual(summary.alerts.map((alert) => alert.aspect), ['mmm', 'aaa', 'zzz'])
})

test('排序稳定：评论数与实例数相同时按 aspect 字母序（localeCompare，大小写作 tie-break）', () => {
  const summary = computeIssueAlerts([
    review('A', [['Service', 'negative']]), review('B', [['Service', 'negative']]),
    review('C', [['food', 'negative']]), review('D', [['food', 'negative']]),
  ])
  const expected = ['Service', 'food'].sort((a, b) =>
    a.localeCompare(b, 'zh-CN', { sensitivity: 'variant' }),
  )
  assert.deepEqual(summary.alerts.map((alert) => alert.aspect), expected)
})

test('证据：仅保留真实评论，最多 3 条预览，Negative 标签精确匹配原 aspect', () => {
  const rows = Array.from({ length: 5 }, (_, index) =>
    review(`R${index + 1}`, [['food', 'negative'], ['food', 'positive']]),
  )
  const summary = computeIssueAlerts(rows)
  const food = summary.alerts.find((alert) => alert.aspect === 'food')!
  assert.equal(food.evidence.length, 5)
  assert.equal(EVIDENCE_PREVIEW_LIMIT, 3)
  assert.equal(previewEvidence(food).length, 3)
  assert.deepEqual(food.evidence[0].negativeTags, [{ aspect: 'food', sentiment: 'negative' }])
  assert.equal(food.evidence[0].text, 'review text for R1')
})

test('空状态：无评论 / 无 aspect / 无 Negative 均返回空提醒', () => {
  assert.deepEqual(computeIssueAlerts([]).alerts, [])
  assert.deepEqual(computeIssueAlerts([review('A', [])]).alerts, [])
  assert.deepEqual(computeIssueAlerts([review('A', [['food', 'positive']])]).alerts, [])
})

test('状态存储：按 batch_id + 原始 aspect 隔离，未设置默认 pending', () => {
  let map: AlertStatusMap = {}
  map = setAlertStatus(map, 'batchA', 'food', 'in_progress')
  map = setAlertStatus(map, 'batchA', 'service', 'resolved')
  map = setAlertStatus(map, 'batchB', 'food', 'resolved')

  assert.equal(getAlertStatus(map, 'batchA', 'food'), 'in_progress')
  assert.equal(getAlertStatus(map, 'batchA', 'service'), 'resolved')
  assert.equal(getAlertStatus(map, 'batchB', 'food'), 'resolved')
  assert.equal(getAlertStatus(map, 'batchB', 'service'), 'pending')
  assert.equal(getAlertStatus(map, 'batchA', 'Food'), 'pending')
})

test('状态存储：不可变更新，重新计算不覆盖已有状态', () => {
  const original: AlertStatusMap = { batchA: { food: 'resolved' } }
  const next = setAlertStatus(original, 'batchA', 'service', 'in_progress')
  assert.deepEqual(original, { batchA: { food: 'resolved' } }, '原映射未被修改')
  assert.deepEqual(next, { batchA: { food: 'resolved', service: 'in_progress' } })
  // 模拟「重新计算提醒」：只读取映射，不写入，状态保持
  assert.equal(getAlertStatus(next, 'batchA', 'food'), 'resolved')
})

test('状态存储：损坏 / 非法格式解析为空映射，不崩溃', () => {
  assert.deepEqual(parseAlertStatusMap(null), {})
  assert.deepEqual(parseAlertStatusMap('not-json'), {})
  assert.deepEqual(parseAlertStatusMap('[]'), {})
  assert.deepEqual(parseAlertStatusMap('{"batchA":"bad"}'), {})
  assert.deepEqual(parseAlertStatusMap('{"batchA":{"food":"unknown","service":"resolved"}}'), {
    batchA: { service: 'resolved' },
  })
  assert.equal(isAlertStatus('resolved'), true)
  assert.equal(isAlertStatus('happy'), false)
  assert.deepEqual(
    Object.values(ALERT_STATUS_LABEL).sort(),
    ['待处理', '已解决', '处理中'].sort(),
  )
})
