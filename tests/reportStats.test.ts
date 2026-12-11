/**
 * Reports 统计聚合单元测试（Phase 3B-7）。
 * 全部使用本阶段自制任务数据，不发请求、不读 Test 数据、不碰真实 localStorage。
 * 运行：npm run test:reports
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildReportData, buildReviewEvidence, formatBatchCreatedAt,
  REGISTERED_CHECKPOINT_SHA, REPORT_EVIDENCE_LIMIT,
} from '../src/state/reportStats.ts'
import { computeActionKpis, getDueState } from '../src/state/actionTaskRules.ts'
import type { ActionTask } from '../src/types/actionTask'
import type { Job, ReviewResult, Sentiment } from '../src/types/api'

const BATCH = 'csv_test00000001'
const NOW = new Date('2026-12-06T12:00:00')

function result(review_id: string, text: string, aspects: Array<[string, Sentiment]>): ReviewResult {
  return {
    review_id,
    text,
    aspects: aspects.map(([aspect, sentiment], index) => ({
      aspect, sentiment, start_offset: index * 5, end_offset: index * 5 + aspect.length,
    })),
  }
}

const RESULTS: ReviewResult[] = [
  result('R1', 'Food was great but service was slow.', [['food', 'positive'], ['service', 'negative']]),
  result('R2', 'Service was slow again.', [['service', 'negative'], ['service', 'negative']]),
  result('R3', 'Quiet ambience.', [['ambience', 'positive']]),
  result('R4', 'Nothing specific to mention.', []),
  result('R5', 'Food was good.', [['food', 'positive']]),
  result('R6', 'Service slow and food bad.', [['service', 'negative'], ['food', 'negative']]),
]

function task(overrides: Partial<ActionTask> = {}): ActionTask {
  return {
    id: 'task_test00000001',
    title: 'Improve service speed',
    description: '人工填写的问题描述',
    actionPlan: '人工填写的处理方案',
    assignee: 'Manager',
    dueDate: '2026-12-05',
    status: 'todo',
    priority: 'high',
    sourceType: 'issue_alert',
    batchId: BATCH,
    sourceAspect: 'service',
    sourceReviewIds: ['R1', 'R2'],
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
    completedAt: null,
    resolution: '',
    ...overrides,
  }
}

function build(tasks: ActionTask[] = [], results: ReviewResult[] = RESULTS, now: Date = NOW) {
  return buildReportData({
    batchId: BATCH,
    results,
    tasks,
    alertStatusMap: {},
    now,
  })
}

test('评论总数 = results.length，含无 aspect 评论', () => {
  assert.equal(build().summary.totalReviews, 6)
})

test('aspect 实例总数 = Σ aspects.length', () => {
  // R1=2, R2=2, R3=1, R4=0, R5=1, R6=2 → 8
  assert.equal(build().summary.aspectInstances, 8)
})

test('原始 aspect 精确去重种类数', () => {
  assert.equal(build().summary.distinctAspects, 3) // food / service / ambience
})

test('四类情感计数独立统计', () => {
  const counts = build().summary.sentimentCounts
  assert.deepEqual(counts, { positive: 3, negative: 5, neutral: 0, conflict: 0 })
})

test('四类情感比例分母为 aspect 实例数', () => {
  const ratios = build().summary.sentimentRatios
  assert.equal(ratios.positive, 0.375)
  assert.equal(ratios.negative, 0.625)
  assert.equal(ratios.neutral, 0)
  assert.equal(ratios.conflict, 0)
})

test('同一评论多个 Negative aspect 实例按实例计、评论按 review_id 去重', () => {
  const report = build()
  const service = report.negativeTop.find((row) => row.aspect === 'service')!
  assert.equal(service.instances, 4) // R1 + R2 两个 + R6 一个
  assert.equal(service.reviewCount, 3) // R1 / R2 / R6 三条不同评论
})

test('同一评论重复 aspect 实例数计 2', () => {
  const report = build()
  const service = report.positiveTop.concat(report.negativeTop).filter((row) => row.aspect === 'service')
  assert.equal(service.length, 1)
  assert.equal(report.negativeTop.find((row) => row.aspect === 'service')!.totalInstances, 4)
})

test('Positive TOP 排序：Positive 实例降序 → 总实例降序 → aspect 字母序', () => {
  const rows = build().positiveTop
  assert.deepEqual(rows.map((row) => row.aspect), ['food', 'ambience'])
  assert.equal(rows[0].instances, 2)
  assert.equal(rows[1].instances, 1)
})

test('Negative TOP 排序：Negative 实例降序 → 不同评论数降序', () => {
  const rows = build().negativeTop
  assert.deepEqual(rows.map((row) => row.aspect), ['service', 'food'])
  assert.equal(rows[0].reviewCount, 3)
  assert.equal(rows[1].reviewCount, 1)
})

test('Conflict-only aspect 不进入 Negative TOP', () => {
  const results = [result('C1', 'Mixed feelings.', [['food', 'conflict']])]
  const report = build([], results)
  assert.equal(report.negativeTop.length, 0)
  assert.equal(report.summary.sentimentCounts.conflict, 1)
  assert.equal(report.summary.sentimentRatios.conflict, 1)
})

test('Issue Alerts 沿用 Negative-only 且 ≥2 条不同评论规则', () => {
  const report = build()
  assert.equal(report.alerts.total, 1)
  assert.equal(report.alerts.rows[0].aspect, 'service')
  assert.equal(report.alerts.rows[0].negativeReviews, 3)
})

test('Issue Alerts 状态来自 alertStatusMap，缺失默认 pending', () => {
  const withStatus = buildReportData({
    batchId: BATCH,
    results: RESULTS,
    tasks: [],
    alertStatusMap: { [BATCH]: { service: 'resolved' } },
  })
  assert.equal(withStatus.alerts.rows[0].status, 'resolved')
  assert.equal(withStatus.alerts.resolved, 1)
  assert.equal(build().alerts.pending, 1)
})

test('Action Tasks 按 batchId 隔离，无 batchId 手动任务排除', () => {
  const withOther = build([
    task(),
    task({ id: 'task_other0000001', batchId: 'csv_other0000002' }),
    task({ id: 'task_manual000001', batchId: null }),
  ])
  assert.equal(withOther.actions.total, 1)
  assert.equal(withOther.actions.tasks[0].id, 'task_test00000001')
})

test('Completed Tasks 统计仅当前批次', () => {
  const report = build([
    task(),
    task({ id: 'task_done00000001', status: 'completed', completedAt: NOW.toISOString(), resolution: '已记录处理结果' }),
  ])
  assert.equal(report.actions.completed, 1)
  assert.equal(report.actions.todo, 1)
})

test('Overdue / Due Soon 沿用 getDueState 本地日期规则', () => {
  const overdue = task({ id: 'task_overdue0001', dueDate: '2026-12-01' })
  const soon = task({ id: 'task_soon0000001', dueDate: '2026-12-08' })
  const later = task({ id: 'task_later0000001', dueDate: '2027-01-01' })
  const report = build([overdue, soon, later])
  assert.equal(report.actions.overdue, 1)
  assert.equal(report.actions.dueSoon, 1)
  assert.equal(report.actions.tasks.find((row) => row.id === overdue.id)!.dueState, 'overdue')
  assert.equal(getDueState(overdue, NOW), 'overdue')
  assert.equal(getDueState(soon, NOW), 'due_soon')
})

test('已完成任务不显示 Overdue', () => {
  const done = task({
    status: 'completed', completedAt: NOW.toISOString(), resolution: 'done',
    dueDate: '2026-12-01',
  })
  const report = build([done])
  assert.equal(report.actions.overdue, 0)
  assert.equal(report.actions.tasks[0].dueState, 'completed')
})

test('Resolution 仅 completed 且确实填写时展示', () => {
  const done = task({ status: 'completed', completedAt: NOW.toISOString(), resolution: '已记录处理结果' })
  const todoWithDraft = task({ id: 'task_draft00000001', resolution: '草稿', status: 'todo' })
  const report = build([done, todoWithDraft])
  assert.equal(report.actions.tasks.find((row) => row.id === done.id)!.resolution, '已记录处理结果')
  assert.equal(report.actions.tasks.find((row) => row.id === todoWithDraft.id)!.resolution, '')
})

test('无 aspect 批次：占比为 null，报告标记 empty', () => {
  const report = build([], [result('N1', 'No aspect here.', [])])
  assert.equal(report.status, 'empty')
  assert.equal(report.summary.aspectInstances, 0)
  for (const row of report.sentiments) assert.equal(row.ratio, null)
  assert.match(report.summary.autoSummary, /no aspect-level feedback/)
})

test('空批次：评论数 0，KPI 全 0', () => {
  const report = build([], [])
  assert.equal(report.summary.totalReviews, 0)
  assert.equal(report.summary.aspectInstances, 0)
  assert.deepEqual(computeActionKpis([]), { total: 0, todo: 0, inProgress: 0, completed: 0 })
})

test('无任务批次：任务区为空但报告仍可生成', () => {
  const report = build([])
  assert.equal(report.actions.total, 0)
  assert.equal(report.actions.tasks.length, 0)
})

test('无提醒批次：提醒区为空', () => {
  const results = [result('P1', 'Great food.', [['food', 'positive']])]
  const report = build([], results)
  assert.equal(report.alerts.total, 0)
  assert.equal(report.alerts.rows.length, 0)
})

test('真实证据与原始结果逐字一致，且最多展示 limit 条', () => {
  const report = build()
  assert.ok(report.evidence.length > 0)
  assert.ok(report.evidence.length <= REPORT_EVIDENCE_LIMIT)
  for (const item of report.evidence) {
    const source = RESULTS.find((row) => row.review_id === item.review_id)!
    assert.equal(item.text, source.text)
    assert.ok(source.aspects.some((a) => a.aspect === item.aspect && a.sentiment === item.sentiment))
  }
})

test('buildReviewEvidence 拒绝不存在的 review_id', () => {
  const fake = [{
    aspect: 'service', status: 'pending' as const, negativeReviews: 1,
    negativeInstances: 1, negativeRatio: 1,
    evidencePreview: [{ review_id: 'R_NOT_EXIST', text: '虚构评论' }],
    evidenceCount: 1,
  }]
  assert.equal(buildReviewEvidence(RESULTS, [], fake).length, 0)
})

test('批次切换后数据完全重算，不残留旧批次', () => {
  const first = build()
  const second = buildReportData({
    batchId: 'csv_test00000002',
    results: [result('X1', 'Nice staff.', [['staff', 'positive']])],
    tasks: [],
    alertStatusMap: {},
  })
  assert.equal(second.batchId, 'csv_test00000002')
  assert.equal(second.summary.totalReviews, 1)
  assert.equal(second.summary.distinctAspects, 1)
  assert.equal(second.alerts.total, 0)
  assert.equal(second.actions.total, 0)
  assert.notEqual(first.summary.totalReviews, second.summary.totalReviews)
})

test('metadata 模型名与 SHA 登记值一致；health 可用时优先取 health sha', () => {
  const fallback = build()
  assert.equal(fallback.metadata.modelName, 'TAG-BERT E3-A')
  assert.equal(fallback.metadata.checkpointSha256, REGISTERED_CHECKPOINT_SHA)
  assert.equal(fallback.metadata.shaSource, 'registered')
  const withHealth = buildReportData({
    batchId: BATCH, results: RESULTS, tasks: [], alertStatusMap: {},
    health: {
      status: 'ok', model_loaded: true,
      checkpoint: {
        path: '/x', experiment: 'E3-A', sha256: REGISTERED_CHECKPOINT_SHA,
        strict_load: true, num_labels: 9,
      },
    },
  })
  assert.equal(withHealth.metadata.shaSource, 'health')
  assert.equal(withHealth.metadata.checkpointSha256, REGISTERED_CHECKPOINT_SHA)
})

test('批次创建时间只取后端 created_at，无则显示占位', () => {
  const job = { created_at: 1765000000 } as Job
  assert.notEqual(formatBatchCreatedAt(job), '时间未知（后端未提供）')
  assert.equal(formatBatchCreatedAt(null), '时间未知（后端未提供）')
})

test('报告免责声明包含能力边界说明', () => {
  const notes = build().metadata.notes.join(' ')
  assert.match(notes, /Conflict detection is limited/)
  assert.match(notes, /max_length=128/)
  assert.match(notes, /not a statistical survey/)
})
