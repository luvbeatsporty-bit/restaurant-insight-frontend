/**
 * 用真实 E3-A 批次结果复核 Review Explorer 前端筛选口径。
 * 运行：npm run verify:reviews -- <mixed> <conflict> <no_aspect> <empty>
 * 只读取后端 GET /api/jobs/{id}/result，不读 localStorage，不使用 demo/Test 数据。
 */
import assert from 'node:assert/strict'
import { computeReviewSummary, filterReviews, paginateReviews } from '../src/state/reviewFilters.ts'

const API = 'http://127.0.0.1:8000'
const [mixedId, conflictId, noAspectId, emptyId] = process.argv.slice(2)
if (!mixedId || !conflictId || !noAspectId || !emptyId) {
  throw new Error('Usage: npm run verify:reviews -- <mixed> <conflict> <no_aspect> <empty>')
}

async function loadResults(batchId) {
  const response = await fetch(`${API}/api/jobs/${batchId}/result`)
  if (!response.ok) throw new Error(`${batchId}: HTTP ${response.status}`)
  const payload = await response.json()
  if (payload.batch_id !== batchId) throw new Error('batch_id 不一致')
  return payload.results
}

const emptyFilters = { keyword: '', aspect: null, sentiment: null, noAspect: false }

const mixed = await loadResults(mixedId)
const conflict = await loadResults(conflictId)
const noAspect = await loadResults(noAspectId)
const empty = await loadResults(emptyId)

const mixedSummary = computeReviewSummary(mixed, filterReviews(mixed, emptyFilters))
assert.deepEqual(mixedSummary, {
  totalReviews: 24, filteredReviews: 24, withAspectReviews: 22, noAspectReviews: 2,
})

const food = filterReviews(mixed, { ...emptyFilters, aspect: 'food' })
assert.equal(food.length, 5)
const foodNegative = filterReviews(mixed, { ...emptyFilters, aspect: 'food', sentiment: 'negative' })
assert.deepEqual(foodNegative.map((row) => row.review_id), ['R004', 'R007'])
const foodPositive = filterReviews(mixed, { ...emptyFilters, aspect: 'food', sentiment: 'positive' })
assert.deepEqual(foodPositive.map((row) => row.review_id), ['R001', 'R015', 'R022'])
const serviceNegative = filterReviews(mixed, { ...emptyFilters, aspect: 'service', sentiment: 'negative' })
assert.deepEqual(serviceNegative.map((row) => row.review_id), ['R002', 'R017'])
const keyword = filterReviews(mixed, { ...emptyFilters, keyword: 'HAP' })
assert.deepEqual(keyword.map((row) => row.review_id), ['R003'])

const paged = paginateReviews(mixed, 1)
assert.equal(paged.items.length, 20)
assert.equal(paged.totalPages, 2)
assert.equal(paginateReviews(mixed, 2).items.length, 4)

const conflictRows = filterReviews(conflict, { ...emptyFilters, sentiment: 'conflict' })
assert.deepEqual(conflictRows.map((row) => row.review_id), ['C002', 'C003'])
const noAspectRows = filterReviews(noAspect, { ...emptyFilters, noAspect: true })
assert.equal(noAspectRows.length, 4)
assert.ok(noAspectRows.every((row) => row.aspects.length === 0))
assert.equal(computeReviewSummary(empty, filterReviews(empty, emptyFilters)).totalReviews, 0)

console.log(`[${mixedId}] 真实复核：评论 24 / 有 aspect 22 / 无 aspect 2 / 每页 20+4`)
console.log(`[${mixedId}] aspect=food=5，food+negative=[R004,R007]，food+positive=[R001,R015,R022]`)
console.log(`[${mixedId}] service+negative=[R002,R017]，关键词 HAP=[R003]`)
console.log(`[${conflictId}] sentiment=conflict=[C002,C003]`)
console.log(`[${noAspectId}] No aspect=4；[${emptyId}] 空批次评论=0`)
console.log('REAL DATA VERIFY PASS')
