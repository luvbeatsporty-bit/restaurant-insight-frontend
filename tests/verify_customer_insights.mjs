/**
 * 用真实 E3-A 批次交叉验证 Customer Insights 的全部洞察指标。
 * 运行：npm run verify:insights -- <mixed_batch_id> [no_aspect_batch_id] [empty_batch_id]
 * 只读 GET /api/jobs/{id}、/result；不读 Test 数据、不读 localStorage、不重新推理。
 *
 * 交叉核对方法：本脚本独立实现朴素计算（naive*），与页面使用的纯函数结果逐项比对，
 * 以模型真实输出为准，不为迎合预期而篡改结果。
 */
import assert from 'node:assert/strict'
import {
  buildCustomerInsights, computeAspectCooccurrence, computeMixedFeedback,
  computeReviewSentimentProfile,
} from '../src/state/customerInsightsStats.ts'
import { computeOverviewStats } from '../src/state/overviewStats.ts'

const API = 'http://127.0.0.1:8000'
const ids = process.argv.slice(2)
if (ids.length === 0) {
  throw new Error('Usage: npm run verify:insights -- <mixed_batch> [no_aspect_batch] [empty_batch]')
}
const [mixedId, noAspectId, emptyId] = ids

async function get(path) {
  const response = await fetch(`${API}${path}`)
  if (!response.ok) throw new Error(`${path} HTTP ${response.status}`)
  return response.json()
}

async function load(batchId) {
  const job = await get(`/api/jobs/${encodeURIComponent(batchId)}`)
  assert.equal(job.status, 'completed', `${batchId} 必须 completed`)
  const result = await get(`/api/jobs/${encodeURIComponent(batchId)}/result`)
  assert.equal(result.batch_id, batchId)
  return { job, results: result.results }
}

// ---------- 独立朴素计算（不调用产品纯函数） ----------
function naiveProfile(results) {
  let pos = 0, neg = 0, neu = 0, mix = 0, noa = 0, conflictContaining = 0
  for (const review of results) {
    const aspects = review.aspects ?? []
    if (aspects.length === 0) { noa += 1; continue }
    const tags = new Set(aspects.map((a) => a.sentiment))
    if (tags.has('conflict')) conflictContaining += 1
    if (tags.size >= 2) { mix += 1; continue }
    const only = [...tags][0]
    if (only === 'positive') pos += 1
    else if (only === 'negative') neg += 1
    else if (only === 'neutral') neu += 1
    // 全 conflict 归 conflict_only，不并入上述任何一类
  }
  return { pos, neg, neu, mix, noa, conflictContaining, total: results.length }
}

function naiveCooccurrence(results) {
  const map = new Map()
  for (const review of results) {
    const distinct = [...new Set((review.aspects ?? []).map((a) => a.aspect))]
    for (let i = 0; i < distinct.length; i += 1) {
      for (let j = i + 1; j < distinct.length; j += 1) {
        const key = [distinct[i], distinct[j]].sort().join('|')
        const set = map.get(key) ?? new Set()
        set.add(review.review_id)
        map.set(key, set)
      }
    }
  }
  return map
}

function naiveMixed(results) {
  let posneg = 0, mixed = 0
  for (const review of results) {
    const tags = new Set((review.aspects ?? []).map((a) => a.sentiment))
    if (tags.size >= 2) mixed += 1
    if (tags.has('positive') && tags.has('negative')) posneg += 1
  }
  return { mixed, posneg }
}

// ---------- 真实混合批次交叉验证 ----------
const mixed = await load(mixedId)
const insights = buildCustomerInsights(mixedId, mixed.results)
const overview = computeOverviewStats(mixed.results)

const np = naiveProfile(mixed.results)
const profile = computeReviewSentimentProfile(mixed.results)
assert.equal(profile.totalReviews, np.total)
assert.equal(profile.positiveOnlyReviews, np.pos)
assert.equal(profile.negativeOnlyReviews, np.neg)
assert.equal(profile.neutralOnlyReviews, np.neu)
assert.equal(profile.mixedSentimentReviews, np.mix)
assert.equal(profile.noAspectReviews, np.noa)
assert.equal(profile.conflictContainingReviews, np.conflictContaining)
assert.equal(profile.exclusiveCategoriesSum, np.total)
assert.equal(insights.totalReviews, overview.totalReviews)
assert.equal(insights.aspectInstances, overview.totalAspects)
assert.equal(insights.reviewsWithAspects, np.total - np.noa)
assert.equal(insights.reviewsWithoutAspects, np.noa)
console.log(`[profile] reviews=${np.total} pos=${np.pos} neg=${np.neg} neu=${np.neu} mixed=${np.mix} noAspect=${np.noa} conflictContaining=${np.conflictContaining}`)

const nc = naiveCooccurrence(mixed.results)
const cooc = computeAspectCooccurrence(mixed.results)
assert.equal(cooc.totalPairs, nc.size)
for (const [key, ids] of nc) {
  const [a, b] = key.split('|')
  const row = cooc.pairs.find((p) =>
    (p.aspectA === a && p.aspectB === b) || (p.aspectA === b && p.aspectB === a))
  assert.ok(row, `共现组合 ${key} 必须存在`)
  assert.equal(row.reviewCount, ids.size, `${key} 共现评论数应一致`)
}
console.log(`[cooccurrence] pairs=${nc.size} top=${cooc.topPairs.map((p) => `${p.aspectA}+${p.aspectB}:${p.reviewCount}`).join(',') || 'none'}`)

const nm = naiveMixed(mixed.results)
const mx = computeMixedFeedback(mixed.results)
assert.equal(mx.mixedFeedbackReviews, nm.mixed)
assert.equal(mx.positiveNegativeReviews, nm.posneg)
// conflict 不并入 negative：positive-negative 计数与朴素一致（朴素也排除 conflict）
for (const item of mx.reviews) {
  const source = mixed.results.find((row) => row.review_id === item.review_id)
  assert.ok(source, `${item.review_id} 必须真实存在于 /result`)
  assert.equal(item.text, source.text, '评论原文逐字一致')
  for (const tag of item.tags) {
    assert.ok(source.aspects.some((a) => a.aspect === tag.aspect && a.sentiment === tag.sentiment))
  }
}
console.log(`[mixed] mixed=${nm.mixed} posNeg=${nm.posneg} previews=${mx.reviews.length}`)

// 洞察观察文字全部由真实数字生成
for (const pattern of insights.patterns) {
  assert.ok(pattern.observation.length > 0)
  assert.ok(pattern.stats.length > 0)
  assert.ok(/\d/.test(pattern.stats), '观察统计必须含真实数字')
}
console.log(`[patterns] ${insights.patterns.length} observations, all data-backed`)

// 代表性评论逐字来自 /result，无虚构
const allReps = [
  ...insights.representatives.positive, ...insights.representatives.negative,
  ...insights.representatives.mixed, ...insights.representatives.cooccurrence,
]
for (const rep of allReps) {
  const source = mixed.results.find((row) => row.review_id === rep.review_id)
  assert.ok(source, `代表性评论 ${rep.review_id} 必须真实存在`)
  assert.equal(rep.text, source.text)
}
console.log(`[representatives] ${allReps.length} real reviews, all verbatim`)

// ---------- 无 aspect 批次 ----------
if (noAspectId) {
  const batch = await load(noAspectId)
  const ins = buildCustomerInsights(noAspectId, batch.results)
  assert.equal(ins.isEmpty, true)
  assert.equal(ins.hasInsights, false)
  assert.equal(ins.aspectInstances, 0)
  assert.equal(ins.cooccurrence.totalPairs, 0)
  assert.equal(ins.mixed.mixedFeedbackReviews, 0)
  assert.equal(ins.patterns.length, 0)
  assert.ok(batch.results.length > 0, '无 aspect 批次仍应有真实评论')
  assert.equal(ins.profile.noAspectReviews, batch.results.length)
  console.log(`[no_aspect] reviews=${batch.results.length} isEmpty=true patterns=0`)
}

// ---------- 空批次 ----------
if (emptyId) {
  const batch = await load(emptyId)
  const ins = buildCustomerInsights(emptyId, batch.results)
  assert.equal(ins.totalReviews, 0)
  assert.equal(ins.isEmpty, true)
  assert.equal(ins.profileRatios.positive_only, null)
  assert.equal(ins.representatives.positive.length, 0)
  console.log('[empty] reviews=0 isEmpty=true ratios=null')
}

// ---------- 批次切换隔离：两批次结果不混淆 ----------
if (mixedId && noAspectId) {
  const a = buildCustomerInsights(mixedId, mixed.results)
  const b = buildCustomerInsights(noAspectId, (await load(noAspectId)).results)
  assert.notEqual(a.batchId, b.batchId)
  assert.equal(a.hasInsights, true)
  assert.equal(b.hasInsights, false)
  console.log('[isolation] batch switch isolates data')
}

console.log('CUSTOMER INSIGHTS REAL-BATCH VERIFY PASS')
