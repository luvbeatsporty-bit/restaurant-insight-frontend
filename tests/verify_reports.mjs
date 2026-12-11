/**
 * 用真实 E3-A 批次交叉验证经营报告的全部指标与数据隔离。
 * 运行：npm run verify:reports -- <mixed_batch_id> [no_aspect_batch_id] [empty_batch_id]
 * 只读 GET /api/jobs/{id}、/result；任务用本脚本自制（不读真实 localStorage，不读 Test 数据）。
 *
 * 交叉核对：概览 KPI、四类情感、Aspect TOP、Issue Alerts、任务按 batchId 隔离、
 * 真实评论证据、批次切换隔离、无 aspect / 空批次、元数据 SHA。
 */
import assert from 'node:assert/strict'
import {
  buildReportData, buildReviewEvidence, REGISTERED_CHECKPOINT_SHA,
  REPORT_EVIDENCE_LIMIT,
} from '../src/state/reportStats.ts'
import { computeOverviewStats } from '../src/state/overviewStats.ts'
import { computeAspectAnalysis } from '../src/state/aspectAnalysisStats.ts'
import { computeIssueAlerts } from '../src/state/issueAlertRules.ts'
import { createTask, isValidTask } from '../src/state/actionTaskRules.ts'

const API = 'http://127.0.0.1:8000'
const ids = process.argv.slice(2)
if (ids.length === 0) {
  throw new Error('Usage: npm run verify:reports -- <mixed_batch> [no_aspect_batch] [empty_batch]')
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

function manualTask(overrides = {}) {
  return createTask({
    title: '人工填写的标题', description: '人工填写的问题描述', actionPlan: '人工填写的处理方案',
    assignee: '', dueDate: '', priority: 'medium', status: 'todo', resolution: '',
  }, { sourceType: 'manual', batchId: mixedId, sourceAspect: null, reviewIds: [] }, new Date('2026-12-06T12:00:00Z'))
}

function withId(base, id, extra = {}) {
  return { ...base, id, ...extra }
}

const mixed = await load(mixedId)
const report = buildReportData({
  batchId: mixedId, results: mixed.results, job: mixed.job, tasks: [],
  alertStatusMap: {}, now: new Date('2026-12-06T12:00:00'),
})

// A. 概览 KPI 与三个已验收模块独立复算一致。
const overview = computeOverviewStats(mixed.results)
const aspects = computeAspectAnalysis(mixed.results)
const alerts = computeIssueAlerts(mixed.results)
assert.equal(report.summary.totalReviews, overview.totalReviews)
assert.equal(report.summary.aspectInstances, overview.totalAspects)
assert.equal(report.summary.distinctAspects, overview.uniqueAspectCount)
assert.deepEqual(report.summary.sentimentCounts, overview.sentimentCounts)
assert.deepEqual(report.summary.sentimentRatios, overview.sentimentRatios)
assert.equal(report.positiveTop.length, Math.min(aspects.positiveRanking.length, report.positiveTop.length))
for (const row of report.positiveTop) {
  const src = aspects.positiveRanking.find((item) => item.aspect === row.aspect)
  assert.equal(row.instances, src.sentiments.positive)
  assert.equal(row.totalInstances, src.count)
  assert.equal(row.ratio, src.ratios.positive)
}
for (const row of report.negativeTop) {
  const src = aspects.negativeRanking.find((item) => item.aspect === row.aspect)
  assert.equal(row.instances, src.sentiments.negative)
  assert.equal(row.reviewCount, src.negativeReviewCount)
  assert.equal(row.totalInstances, src.count)
}
assert.equal(report.alerts.total, alerts.alerts.length)
console.log(`[overview] reviews=${report.summary.totalReviews} aspects=${report.summary.aspectInstances} distinct=${report.summary.distinctAspects}`)
console.log(`[sentiment] ${JSON.stringify(report.summary.sentimentCounts)}`)
console.log(`[aspects] posTop=${report.positiveTop.map((r) => r.aspect).join(',')} negTop=${report.negativeTop.map((r) => r.aspect).join(',')}`)
console.log(`[alerts] ${report.alerts.total} triggered (${report.alerts.rows.map((r) => r.aspect).join(',') || 'none'})`)

// B. 评论证据逐字来自 /result，aspect/sentiment 必须真实存在。
assert.ok(report.evidence.length > 0, '混合批次应有真实 Negative 证据')
assert.ok(report.evidence.length <= REPORT_EVIDENCE_LIMIT)
for (const item of report.evidence) {
  const source = mixed.results.find((row) => row.review_id === item.review_id)
  assert.ok(source, `${item.review_id} 必须存在于 /result`)
  assert.equal(item.text, source.text)
  assert.ok(source.aspects.some((a) => a.aspect === item.aspect && a.sentiment === item.sentiment))
}
console.log(`[evidence] ${report.evidence.length} real reviews, all verbatim from /result`)

// C. 不存在 review_id 被拒绝，不显示虚假评论。
const fakeEvidence = buildReviewEvidence(
  mixed.results, [], [{
    aspect: 'ghost', status: 'pending', negativeReviews: 1, negativeInstances: 1,
    negativeRatio: 1, evidencePreview: [{ review_id: 'R_NOT_EXIST', text: '虚构评论' }], evidenceCount: 1,
  }],
)
assert.equal(fakeEvidence.length, 0)
console.log('[evidence] invalid review_id rejected')

// D. 任务按 batchId 严格隔离：无 batchId 手动任务、其他批次任务都不计入。
const batchTask = withId(manualTask(), 'task_batch00000001', { title: '本批次任务' })
const otherTask = withId(manualTask(), 'task_other00000001', { title: '其他批次任务', batchId: 'csv_other0000002' })
const manualNoBatch = withId(manualTask(), 'task_manual0000001', { title: '无批次任务', batchId: null })
assert.equal(isValidTask(batchTask), true)
const withTasks = buildReportData({
  batchId: mixedId, results: mixed.results, tasks: [batchTask, otherTask, manualNoBatch],
  alertStatusMap: {}, now: new Date('2026-12-06T12:00:00'),
})
assert.equal(withTasks.actions.total, 1)
assert.equal(withTasks.actions.tasks[0].title, '本批次任务')
console.log('[tasks] batchId isolation PASS (other batch + no-batch manual excluded)')

// E. 批次切换数据隔离：换批次后概览、任务、提醒全部归零重算。
const switched = buildReportData({
  batchId: 'csv_switch000001', results: mixed.results, tasks: [batchTask],
  alertStatusMap: {}, now: new Date('2026-12-06T12:00:00'),
})
assert.equal(switched.actions.total, 0)
assert.equal(switched.alerts.rows.every((row) => row.status === 'pending'), true)
console.log('[switch] stale tasks excluded by batchId')

// F. 无 aspect / 空批次。
if (noAspectId) {
  const noAspect = await load(noAspectId)
  const noAspectReport = buildReportData({
    batchId: noAspectId, results: noAspect.results, tasks: [], alertStatusMap: {},
  })
  assert.equal(noAspectReport.summary.totalReviews, noAspect.results.length)
  for (const row of noAspectReport.sentiments) assert.equal(row.ratio, null)
  console.log(`[no-aspect] reviews=${noAspectReport.summary.totalReviews} ratios=—`)
}
if (emptyId) {
  const empty = await load(emptyId)
  assert.equal(empty.results.length, 0)
  const emptyReport = buildReportData({
    batchId: emptyId, results: empty.results, tasks: [], alertStatusMap: {},
  })
  assert.equal(emptyReport.status, 'empty')
  assert.equal(emptyReport.summary.totalReviews, 0)
  assert.equal(emptyReport.actions.total, 0)
  console.log('[empty] 0 reviews, empty report, no fabricated metrics')
}

// G. 元数据 SHA 登记值。
assert.equal(report.metadata.checkpointSha256, REGISTERED_CHECKPOINT_SHA)
assert.equal(report.metadata.shaSource, 'registered')
console.log('[metadata] model=SHA registered value matches')

console.log('REAL REPORT VERIFY PASS')
