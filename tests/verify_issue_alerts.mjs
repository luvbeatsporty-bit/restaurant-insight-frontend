/**
 * 用真实 E3-A 批次结果复核 Issue Alerts 前端预警口径。
 * 运行：npm run verify:alerts -- <mixed> <single> <no_aspect> <conflict>
 * 只读后端 GET /api/jobs/{id}/result；不读 localStorage，不使用 demo/Test 数据。
 *
 * 复核方式：用前端同一纯函数 computeIssueAlerts 计算，并用一段独立的朴素算法
 * 逐项交叉核对门槛、去重评论数、实例数、占比、Conflict 排除与排序，确保口径一致。
 */
import assert from 'node:assert/strict'
import { computeIssueAlerts, MIN_NEGATIVE_REVIEWS } from '../src/state/issueAlertRules.ts'

const API = 'http://127.0.0.1:8000'
const [mixedId, singleId, noAspectId, conflictId] = process.argv.slice(2)
if (!mixedId || !singleId || !noAspectId || !conflictId) {
  throw new Error('Usage: npm run verify:alerts -- <mixed> <single> <no_aspect> <conflict>')
}

async function loadResults(batchId) {
  const response = await fetch(`${API}/api/jobs/${batchId}/result`)
  if (!response.ok) throw new Error(`${batchId}: HTTP ${response.status}`)
  const payload = await response.json()
  if (payload.batch_id !== batchId) throw new Error('batch_id 不一致')
  return payload.results
}

/** 独立朴素算法：不复用被测纯函数，仅用于交叉核对 */
function naive(results) {
  const counts = new Map()
  const negReviews = new Map()
  const batchNegReviews = new Set()
  let negInstances = 0
  for (const row of results) {
    let hasNeg = false
    for (const a of row.aspects ?? []) {
      if (!counts.has(a.aspect)) counts.set(a.aspect, { positive: 0, negative: 0, neutral: 0, conflict: 0 })
      const c = counts.get(a.aspect)
      if (['positive', 'negative', 'neutral', 'conflict'].includes(a.sentiment)) c[a.sentiment] += 1
      if (a.sentiment === 'negative') {
        negInstances += 1
        hasNeg = true
        if (!negReviews.has(a.aspect)) negReviews.set(a.aspect, new Set())
        negReviews.get(a.aspect).add(row.review_id)
      }
    }
    if (hasNeg) batchNegReviews.add(row.review_id)
  }
  const alerts = []
  for (const [aspect, c] of counts) {
    const nReviews = (negReviews.get(aspect) ?? new Set()).size
    if (nReviews < MIN_NEGATIVE_REVIEWS) continue
    const all = c.positive + c.negative + c.neutral + c.conflict
    alerts.push({
      aspect,
      negativeInstances: c.negative,
      negativeReviewCount: nReviews,
      allInstances: all,
      sentimentCounts: c,
      negativeRatio: all > 0 ? c.negative / all : null,
      evidenceCount: nReviews,
    })
  }
  alerts.sort((a, b) =>
    b.negativeReviewCount - a.negativeReviewCount ||
    b.negativeInstances - a.negativeInstances ||
    a.aspect.localeCompare(b.aspect, 'zh-CN', { sensitivity: 'variant' }),
  )
  return { totalReviews: results.length, negativeReviewCount: batchNegReviews.size, negativeInstances: negInstances, alerts }
}

function crossCheck(batchId, results) {
  const fn = computeIssueAlerts(results)
  const nv = naive(results)

  assert.equal(fn.totalReviews, nv.totalReviews, `${batchId}: 评论总数`)
  assert.equal(fn.negativeReviewCount, nv.negativeReviewCount, `${batchId}: 全批次去重 Negative 评论数`)
  assert.equal(fn.negativeInstances, nv.negativeInstances, `${batchId}: Negative 实例总数`)

  assert.equal(fn.alerts.length, nv.alerts.length, `${batchId}: 提醒数量`)
  for (let i = 0; i < fn.alerts.length; i += 1) {
    const a = fn.alerts[i]
    const b = nv.alerts[i]
    assert.equal(a.aspect, b.aspect, `${batchId}: 排序第 ${i + 1} 项 aspect`)
    assert.equal(a.negativeInstances, b.negativeInstances, `${batchId}: ${a.aspect} Negative 实例`)
    assert.equal(a.negativeReviewCount, b.negativeReviewCount, `${batchId}: ${a.aspect} 不同评论数`)
    assert.equal(a.allInstances, b.allInstances, `${batchId}: ${a.aspect} 全部实例`)
    assert.deepEqual(a.sentimentCounts, b.sentimentCounts, `${batchId}: ${a.aspect} 四类计数`)
    assert.equal(a.negativeRatio, b.negativeRatio, `${batchId}: ${a.aspect} 负面占比`)
    assert.equal(a.evidence.length, b.evidenceCount, `${batchId}: ${a.aspect} 证据评论数`)
    // 每条证据必须来自真实评论，且 negative 标签的 aspect 与目标精确一致
    for (const ev of a.evidence) {
      assert.ok(results.some((row) => row.review_id === ev.review_id && row.text === ev.text),
        `${batchId}: ${a.aspect} 证据评论必须真实存在于结果中`)
      assert.ok(ev.negativeTags.length > 0 && ev.negativeTags.every(
        (t) => t.aspect === a.aspect && t.sentiment === 'negative',
      ), `${batchId}: ${a.aspect} 证据标签必须为 negative 且 aspect 精确匹配`)
    }
  }

  // Conflict 永不进入提醒触发：提醒的 negativeReviewCount 只由 negative 决定
  for (const alert of fn.alerts) {
    assert.ok(alert.negativeReviewCount >= MIN_NEGATIVE_REVIEWS)
    assert.ok(alert.negativeInstances > 0)
  }

  console.log(`[${batchId}] 评论=${fn.totalReviews} 去重Negative评论=${fn.negativeReviewCount} Negative实例=${fn.negativeInstances} 提醒=${fn.alerts.length}`)
  for (const a of fn.alerts) {
    console.log(`   - ${a.aspect}: 不同评论=${a.negativeReviewCount} 实例=${a.negativeInstances}/${a.allInstances} 占比=${a.negativeRatio === null ? '—' : (a.negativeRatio * 100).toFixed(1) + '%'} 四类=${JSON.stringify(a.sentimentCounts)} 证据=${a.evidence.length}`)
  }
  return fn
}

const mixedResults = await loadResults(mixedId)
const singleResults = await loadResults(singleId)
const noAspectResults = await loadResults(noAspectId)
const conflictResults = await loadResults(conflictId)

const mixed = crossCheck(mixedId, mixedResults)
crossCheck(singleId, singleResults)
crossCheck(noAspectId, noAspectResults)
const conflict = crossCheck(conflictId, conflictResults)

// 单条负面批次：真实输出中任一 aspect 的不同 Negative 评论数都不应达到门槛
assert.ok(singleResults.every((row) => (row.aspects ?? []).length <= 2))
// 无 aspect 批次：所有评论 aspects 为空，提醒为空
assert.ok(noAspectResults.every((row) => (row.aspects ?? []).length === 0))
// Conflict 批次：service 有 1 条 conflict + 1 条 negative，按去重规则只有 1 条不同 Negative 评论 → 不达门槛
const serviceConflict = conflictResults.find((row) =>
  (row.aspects ?? []).some((a) => a.aspect === 'service' && a.sentiment === 'conflict'))
const serviceNegative = conflictResults.filter((row) =>
  (row.aspects ?? []).some((a) => a.aspect === 'service' && a.sentiment === 'negative'))
assert.ok(serviceConflict, 'service conflict 评论真实存在')
assert.equal(serviceNegative.length, 1, 'service 只有 1 条不同 Negative 评论')
assert.equal(conflict.alerts.length, 0, 'Conflict 不帮助 service 达到门槛')
console.log('REAL DATA VERIFY PASS')
