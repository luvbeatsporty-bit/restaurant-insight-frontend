/**
 * 用真实 E3-A 批次结果复核 Action Tracking 的来源关联与证据规则。
 * 运行：npm run verify:actions -- <batch_id> [batch_id ...]
 * 只读 GET /api/jobs/{id}/result；不使用 Test 数据或静态 demo。
 *
 * 复核内容：三个来源入口的 batch_id / aspect / review_id 传递、URL 编解码、
 * 证据必须来自真实评论、不存在的 review_id 被识别为不可用、
 * 来源批次不可用时任务仍能保留为有效任务。
 */
import assert from 'node:assert/strict'
import {
  buildActionCreateUrl, computeActionKpis, createTask, isValidTask, parseActionCreateParams,
} from '../src/state/actionTaskRules.ts'
import { computeIssueAlerts } from '../src/state/issueAlertRules.ts'

const API = 'http://127.0.0.1:8000'
const batchIds = process.argv.slice(2)
if (batchIds.length === 0) {
  throw new Error('Usage: npm run verify:actions -- <batch_id> [batch_id ...]')
}

async function loadResults(batchId) {
  const response = await fetch(`${API}/api/jobs/${encodeURIComponent(batchId)}/result`)
  if (!response.ok) throw new Error(`${batchId}: /result HTTP ${response.status}`)
  const payload = await response.json()
  assert.equal(payload.batch_id, batchId, 'batch_id 必须一致')
  assert.ok(Array.isArray(payload.results), 'results 必须是数组')
  return payload.results
}

function roundTripContext(context) {
  const url = buildActionCreateUrl(context)
  const params = new URL(url, 'http://localhost').searchParams
  const parsed = parseActionCreateParams(params)
  assert.ok(parsed, 'create=1 必须被识别')
  assert.equal(parsed.sourceType, context.sourceType)
  assert.equal(parsed.batchId, context.batchId)
  assert.equal(parsed.sourceAspect, context.sourceAspect)
  assert.deepEqual(parsed.reviewIds, context.reviewIds)
  return parsed
}

function formFor(title) {
  return {
    title,
    description: '人工填写的问题描述',
    actionPlan: '人工填写的处理方案',
    assignee: '',
    dueDate: '',
    priority: 'medium',
    status: 'todo',
    resolution: '',
  }
}

const batches = []
for (const batchId of batchIds) {
  batches.push({ batchId, results: await loadResults(batchId) })
}

// 选一个含 aspect 的真实批次作为主来源；另一个批次用于跨批次保留校验。
const primary = batches.find((batch) => batch.results.some((row) => row.aspects.length > 0))
assert.ok(primary, '至少需要一个含真实 aspect 的批次')
const results = primary.results

// A. Issue Alerts 来源：提醒来自真实 computeIssueAlerts，review_id 来自真实证据。
const alertSummary = computeIssueAlerts(results)
assert.ok(alertSummary.alerts.length > 0, '主批次必须至少有一个达到门槛的真实提醒')
const alert = alertSummary.alerts[0]
const issueContext = roundTripContext({
  sourceType: 'issue_alert',
  batchId: primary.batchId,
  sourceAspect: alert.aspect,
  reviewIds: alert.evidence.map((item) => item.review_id),
})
assert.equal(issueContext.sourceAspect, alert.aspect)
assert.ok(issueContext.reviewIds.length >= 2, 'Issue Alert 至少关联两条真实评论')
for (const reviewId of issueContext.reviewIds) {
  assert.ok(results.some((row) => row.review_id === reviewId), `${reviewId} 必须真实存在于 /result`)
}
const issueTask = createTask(formFor('Improve the reported issue'), issueContext)
assert.equal(isValidTask(issueTask), true, '来源任务必须是合法任务')
assert.equal(issueTask.priority, 'medium', 'Priority 不得由 Negative 数量自动生成')
assert.equal(issueTask.assignee, '', '负责人不得自动生成')
assert.equal(issueTask.resolution, '', '处理结果不得自动生成')
console.log(`[issue_alert] batch=${primary.batchId} aspect=${alert.aspect} review_ids=${issueContext.reviewIds.join(',')}`)

// B. Review 来源：评论与 aspect 均取模型真实输出，用户可选择关联哪个 aspect。
const reviewWithAspect = results.find((row) => row.aspects.length > 0)
assert.ok(reviewWithAspect, '必须存在含真实 aspect 的评论')
const chosenAspect = reviewWithAspect.aspects[0].aspect
const reviewContext = roundTripContext({
  sourceType: 'review',
  batchId: primary.batchId,
  sourceAspect: chosenAspect,
  reviewIds: [reviewWithAspect.review_id],
})
const realReview = results.find((row) => row.review_id === reviewContext.reviewIds[0])
assert.ok(realReview, 'Review 来源的 review_id 必须在 /result 中真实存在')
assert.ok(
  realReview.aspects.some((item) => item.aspect === reviewContext.sourceAspect),
  '关联 aspect 必须与真实模型输出一致',
)
console.log(`[review] batch=${primary.batchId} review_id=${realReview.review_id} aspect=${reviewContext.sourceAspect}`)

// C. Aspect 来源：aspect 取真实输出，可不关联评论。
const aspectContext = roundTripContext({
  sourceType: 'aspect',
  batchId: primary.batchId,
  sourceAspect: chosenAspect,
  reviewIds: [],
})
assert.ok(results.some((row) => row.aspects.some((item) => item.aspect === aspectContext.sourceAspect)))
const aspectTask = createTask(formFor('Follow up on aspect'), aspectContext)
assert.deepEqual(aspectTask.sourceReviewIds, [], '未选择评论时不得自动关联 review_id')
console.log(`[aspect] batch=${primary.batchId} aspect=${aspectContext.sourceAspect} review_ids=[]`)

// D. 不存在的 review_id 不得被当作有效证据。
const bogusReview = '__REVIEW_DOES_NOT_EXIST__'
assert.equal(results.some((row) => row.review_id === bogusReview), false)
const bogusTask = createTask(formFor('Broken source'), {
  sourceType: 'review', batchId: primary.batchId, sourceAspect: null, reviewIds: [bogusReview],
})
assert.equal(isValidTask(bogusTask), true, '任务本身仍合法，但证据不可用')
assert.equal(results.find((row) => row.review_id === bogusTask.sourceReviewIds[0]), undefined)
console.log(`[invalid review] ${bogusReview} => Linked review is unavailable.`)

// E. 来源批次不可用时任务仍保留；不伪造评论。
const missingBatch = 'csv_missing00000000'
const jobResponse = await fetch(`${API}/api/jobs/${missingBatch}`)
assert.equal(jobResponse.status, 404, '未登记批次必须由后端返回 404')
const orphanTask = createTask(formFor('Keep task when batch is gone'), {
  sourceType: 'aspect', batchId: missingBatch, sourceAspect: 'food', reviewIds: [],
})
assert.equal(isValidTask(orphanTask), true)
assert.equal(computeActionKpis([issueTask, aspectTask, orphanTask]).total, 3)
console.log(`[missing batch] ${missingBatch} => task retained, source unavailable`)

// F. URL 编码：aspect 含 & / / / 非 ASCII 字符时必须完整往返。
const tricky = roundTripContext({
  sourceType: 'aspect', batchId: 'csv_x', sourceAspect: 'food & service/é', reviewIds: ['R 1'],
})
assert.equal(tricky.sourceAspect, 'food & service/é')
assert.deepEqual(tricky.reviewIds, ['R 1'])

// G. 跨批次任务保留：第二批次的评论不会删除第一批次任务。
if (batches.length > 1) {
  const other = batches[1]
  const otherTask = createTask(formFor('Another batch task'), {
    sourceType: 'manual', batchId: other.batchId, sourceAspect: null, reviewIds: [],
  })
  assert.equal(computeActionKpis([issueTask, otherTask]).total, 2)
  console.log(`[cross batch] ${primary.batchId} + ${other.batchId} => 2 tasks retained`)
}

console.log('REAL SOURCE VERIFY PASS')
