/**
 * Phase 3B-6 Action Tracking 纯函数规则单元测试。
 * 运行：npm run test:actions
 * 用例均为手工构造的任务数据与自制英文评论线索，不读取 Test 数据或静态 demo。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  allowedNextStatuses, buildActionCreateUrl, canTransition, changeTaskStatus,
  clearCreateParams, collectBatchOptions, computeActionKpis, createTask, createTaskId,
  filterActionTasks, formatTaskTimestamp, getDueState, isValidDueDate, isValidTask,
  isValidTaskId, NO_BATCH_FILTER, parseActionCreateParams, sortActionTasks, updateTask,
  validateTaskForm,
} from '../src/state/actionTaskRules.ts'
import type { ActionTaskFilters } from '../src/state/actionTaskRules.ts'
import type {
  ActionTask, ActionTaskCreateContext, ActionTaskFormValues,
} from '../src/types/actionTask.ts'

const NOW = new Date(2026, 11, 6, 12, 0, 0)

function form(patch: Partial<ActionTaskFormValues> = {}): ActionTaskFormValues {
  return {
    title: 'Improve slow service',
    description: 'Several guests mentioned slow service.',
    actionPlan: 'Review the service process with the floor team.',
    assignee: '',
    dueDate: '',
    priority: 'medium',
    status: 'todo',
    resolution: '',
    ...patch,
  }
}

function context(patch: Partial<ActionTaskCreateContext> = {}): ActionTaskCreateContext {
  return { sourceType: 'manual', batchId: null, sourceAspect: null, reviewIds: [], ...patch }
}

function task(patch: Partial<ActionTask> = {}): ActionTask {
  return {
    id: 'task_abcdefgh1234',
    title: 'Improve slow service',
    description: 'Several guests mentioned slow service.',
    actionPlan: 'Review the service process with the floor team.',
    assignee: '',
    dueDate: '',
    status: 'todo',
    priority: 'medium',
    sourceType: 'manual',
    batchId: null,
    sourceAspect: null,
    sourceReviewIds: [],
    createdAt: '2026-12-01T02:00:00.000Z',
    updatedAt: '2026-12-01T02:00:00.000Z',
    completedAt: null,
    resolution: '',
    ...patch,
  }
}

test('01 KPI：三种状态分别计数', () => {
  const kpis = computeActionKpis([
    task({ id: 'task_a000000001' }),
    task({ id: 'task_b000000002', status: 'in_progress' }),
    task({ id: 'task_c000000003', status: 'completed', resolution: 'Done' }),
  ])
  assert.deepEqual(kpis, { total: 3, todo: 1, inProgress: 1, completed: 1 })
})

test('02 空任务列表：KPI 全为 0', () => {
  assert.deepEqual(computeActionKpis([]), { total: 0, todo: 0, inProgress: 0, completed: 0 })
})

test('03 todo 计数', () => {
  assert.equal(computeActionKpis([task(), task({ id: 'task_d000000004' })]).todo, 2)
})

test('04 in_progress 计数', () => {
  assert.equal(computeActionKpis([task({ status: 'in_progress' })]).inProgress, 1)
})

test('05 completed 计数', () => {
  assert.equal(computeActionKpis([task({ status: 'completed', resolution: 'Resolved' })]).completed, 1)
})

test('06 状态筛选', () => {
  const rows = [task(), task({ id: 'task_e000000005', status: 'in_progress' })]
  assert.deepEqual(filterActionTasks(rows, { ...emptyFilters(), status: 'todo' }).map((t) => t.id), [rows[0].id])
  assert.deepEqual(filterActionTasks(rows, { ...emptyFilters(), status: 'all' }), rows)
})

test('07 优先级筛选', () => {
  const rows = [
    task({ priority: 'low' }), task({ id: 'task_f000000006', priority: 'high' }),
  ]
  assert.deepEqual(filterActionTasks(rows, { ...emptyFilters(), priority: 'high' }).map((t) => t.priority), ['high'])
})

test('08 关键词搜索覆盖五个字段', () => {
  const rows = [
    task({ title: 'UniqueTitleAlpha' }),
    task({ id: 'task_g000000007', description: 'UniqueDescriptionAlpha' }),
    task({ id: 'task_h000000008', actionPlan: 'UniquePlanAlpha' }),
    task({ id: 'task_i000000009', assignee: 'UniqueAssigneeAlpha' }),
    task({ id: 'task_j000000010', sourceAspect: 'UniqueAspectAlpha' }),
    task({ id: 'task_k000000011' }),
  ]
  const matched = filterActionTasks(rows, { ...emptyFilters(), keyword: 'alpha' })
  assert.equal(matched.length, 5)
})

test('09 搜索大小写不敏感', () => {
  const rows = [task({ title: 'IMPROVE Slow Service' })]
  assert.equal(filterActionTasks(rows, { ...emptyFilters(), keyword: 'slow service' }).length, 1)
  assert.equal(filterActionTasks(rows, { ...emptyFilters(), keyword: 'SLOW' }).length, 1)
})

test('10 多条件组合筛选：状态 + 优先级 + 批次 + 关键词', () => {
  const rows = [
    task({ id: 'task_100000000001', status: 'in_progress', priority: 'high', batchId: 'csv_a', assignee: 'Alice' }),
    task({ id: 'task_100000000002', status: 'in_progress', priority: 'low', batchId: 'csv_a', assignee: 'Alice' }),
    task({ id: 'task_100000000003', status: 'todo', priority: 'high', batchId: 'csv_a', assignee: 'Alice' }),
    task({ id: 'task_100000000004', status: 'in_progress', priority: 'high', batchId: 'csv_b', assignee: 'Alice' }),
  ]
  const filters: ActionTaskFilters = {
    ...emptyFilters(), status: 'in_progress', priority: 'high', batchId: 'csv_a', keyword: 'alice',
  }
  assert.deepEqual(filterActionTasks(rows, filters).map((t) => t.id), ['task_100000000001'])
})

test('11 最近更新时间排序', () => {
  const rows = [
    task({ id: 'task_200000000001', updatedAt: '2026-12-01T00:00:00.000Z' }),
    task({ id: 'task_200000000002', updatedAt: '2026-12-05T00:00:00.000Z' }),
  ]
  assert.deepEqual(sortActionTasks(rows, 'updated_desc').map((t) => t.id), [
    'task_200000000002', 'task_200000000001',
  ])
  assert.equal(rows[0].id, 'task_200000000001', '排序不得修改原数组')
})

test('12 截止日期排序', () => {
  const rows = [
    task({ id: 'task_300000000001', dueDate: '2026-12-20' }),
    task({ id: 'task_300000000002', dueDate: '2026-12-08' }),
  ]
  assert.deepEqual(sortActionTasks(rows, 'due_asc').map((t) => t.id), [
    'task_300000000002', 'task_300000000001',
  ])
})

test('13 无截止日期排在最后', () => {
  const rows = [
    task({ id: 'task_400000000001', dueDate: '' }),
    task({ id: 'task_400000000002', dueDate: '2026-12-31' }),
    task({ id: 'task_400000000003', dueDate: '' }),
  ]
  assert.deepEqual(sortActionTasks(rows, 'due_asc').map((t) => t.id), [
    'task_400000000002', 'task_400000000001', 'task_400000000003',
  ])
})

test('14 标题为空校验', () => {
  assert.ok(validateTaskForm(form({ title: '   ' })).title)
})

test('15 问题描述为空校验', () => {
  assert.ok(validateTaskForm(form({ description: '' })).description)
})

test('16 处理方案为空校验', () => {
  assert.ok(validateTaskForm(form({ actionPlan: '  ' })).actionPlan)
})

test('17 唯一任务 ID 且非空', () => {
  const ids = new Set(Array.from({ length: 200 }, () => createTaskId()))
  assert.equal(ids.size, 200)
  for (const id of ids) assert.ok(isValidTaskId(id) && id.length > 0)
})

test('18 状态转换：允许的转换通过，未授权的被拒绝', () => {
  assert.equal(canTransition('todo', 'in_progress'), true)
  assert.equal(canTransition('todo', 'completed'), true)
  assert.equal(canTransition('in_progress', 'completed'), true)
  assert.equal(canTransition('completed', 'todo'), true)
  assert.equal(canTransition('completed', 'in_progress'), true)
  assert.equal(canTransition('in_progress', 'todo'), false)
  assert.deepEqual(allowedNextStatuses('in_progress'), ['in_progress', 'completed'])
})

test('19 Completed 必须有 Resolution', () => {
  const result = changeTaskStatus(task(), 'completed', '', NOW)
  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /Resolution is required/)
  const ok = changeTaskStatus(task(), 'completed', 'Checked and retrained the team.', NOW)
  assert.equal(ok.ok, true)
  assert.equal(ok.task?.status, 'completed')
})

test('20 completedAt 正确设置', () => {
  const result = changeTaskStatus(task(), 'completed', 'Done', NOW)
  assert.equal(result.task?.completedAt, NOW.toISOString())
  assert.equal(result.task?.updatedAt, NOW.toISOString())
})

test('21 重新打开已完成任务时 completedAt 清空，Resolution 保留草稿', () => {
  const done = task({ status: 'completed', resolution: 'Done', completedAt: '2026-12-03T00:00:00.000Z' })
  const reopened = changeTaskStatus(done, 'in_progress', 'Done', NOW)
  assert.equal(reopened.ok, true)
  assert.equal(reopened.task?.completedAt, null)
  assert.equal(reopened.task?.resolution, 'Done')
  assert.equal(computeActionKpis([reopened.task!]).completed, 0)
})

test('22 Overdue 判断', () => {
  assert.equal(getDueState(task({ dueDate: '2026-12-05' }), NOW), 'overdue')
  assert.equal(getDueState(task({ dueDate: '2026-11-01' }), NOW), 'overdue')
})

test('23 Due Soon 判断（今天或未来 3 天内）', () => {
  assert.equal(getDueState(task({ dueDate: '2026-12-06' }), NOW), 'due_soon')
  assert.equal(getDueState(task({ dueDate: '2026-12-09' }), NOW), 'due_soon')
  assert.equal(getDueState(task({ dueDate: '2026-12-10' }), NOW), 'scheduled')
})

test('24 No Due Date 判断', () => {
  assert.equal(getDueState(task({ dueDate: '' }), NOW), 'no_due_date')
  assert.equal(isValidDueDate('2026-02-30'), false)
})

test('25 已完成任务不显示 Overdue', () => {
  assert.equal(getDueState(task({
    status: 'completed', dueDate: '2026-01-01', resolution: 'Done',
  }), NOW), 'completed')
})

test('26 Manual 来源任务', () => {
  const created = createTask(form(), null, NOW)
  assert.equal(created.sourceType, 'manual')
  assert.equal(created.batchId, null)
  assert.equal(created.sourceAspect, null)
  assert.deepEqual(created.sourceReviewIds, [])
  assert.equal(created.status, 'todo')
  assert.equal(created.priority, 'medium')
})

test('27 Issue Alert 来源任务', () => {
  const created = createTask(form(), context({
    sourceType: 'issue_alert', batchId: 'csv_abcd1234ef56', sourceAspect: 'service',
    reviewIds: ['R001', 'R002'],
  }), NOW)
  assert.equal(created.sourceType, 'issue_alert')
  assert.equal(created.batchId, 'csv_abcd1234ef56')
  assert.equal(created.sourceAspect, 'service')
  assert.deepEqual(created.sourceReviewIds, ['R001', 'R002'])
  assert.equal(created.title, 'Improve slow service', '标题不得自动生成')
})

test('28 Review 来源任务', () => {
  const created = createTask(form(), context({
    sourceType: 'review', batchId: 'csv_abcd1234ef56', reviewIds: ['R007'],
  }), NOW)
  assert.equal(created.sourceType, 'review')
  assert.deepEqual(created.sourceReviewIds, ['R007'])
  assert.equal(created.sourceAspect, null, '未选择 aspect 时不得自动推断')
})

test('29 Aspect 来源任务', () => {
  const created = createTask(form(), context({
    sourceType: 'aspect', batchId: 'csv_abcd1234ef56', sourceAspect: 'food',
  }), NOW)
  assert.equal(created.sourceType, 'aspect')
  assert.equal(created.sourceAspect, 'food')
  assert.deepEqual(created.sourceReviewIds, [])
})

test('30 编辑保留来源 review_id 与 createdAt / ID', () => {
  const original = createTask(form(), context({
    sourceType: 'review', batchId: 'csv_x', sourceAspect: 'food', reviewIds: ['R001', 'R002'],
  }), NOW)
  const updated = updateTask(original, form({ assignee: 'Alice', priority: 'high' }), NOW)
  assert.equal(updated.ok, true)
  assert.equal(updated.task?.id, original.id)
  assert.equal(updated.task?.createdAt, original.createdAt)
  assert.equal(updated.task?.batchId, 'csv_x')
  assert.equal(updated.task?.sourceAspect, 'food')
  assert.deepEqual(updated.task?.sourceReviewIds, ['R001', 'R002'])
})

test('31 非法任务数据校验', () => {
  assert.equal(isValidTask(task()), true)
  assert.equal(isValidTask({ ...task(), id: '' }), false)
  assert.equal(isValidTask({ ...task(), status: 'resolved' }), false)
  assert.equal(isValidTask({ ...task(), priority: 'critical' }), false)
  assert.equal(isValidTask({ ...task(), sourceReviewIds: [3] }), false)
  assert.equal(isValidTask({ ...task(), status: 'completed', resolution: '' }), false)
  assert.equal(isValidTask({ ...task(), dueDate: '2026-13-01' }), false)
})

test('32 URL 创建上下文往返（含特殊字符编码）', () => {
  const url = buildActionCreateUrl({
    sourceType: 'aspect', batchId: 'csv_a1b2', sourceAspect: 'food & service/é',
    reviewIds: ['R001', 'R 002'],
  })
  assert.match(url, /^\/actions\?create=1/)
  const parsed = parseActionCreateParams(new URL(url, 'http://localhost').searchParams)
  assert.deepEqual(parsed, {
    sourceType: 'aspect', batchId: 'csv_a1b2', sourceAspect: 'food & service/é',
    reviewIds: ['R001', 'R 002'],
  })
  assert.equal(parseActionCreateParams(new URLSearchParams()), null)
  assert.deepEqual([...clearCreateParams(new URLSearchParams(url.split('?')[1])).keys()], ['batch_id', 'aspect'])
})

test('33 批次筛选与批次选项', () => {
  const rows = [
    task({ id: 'task_500000000001', batchId: 'csv_b' }),
    task({ id: 'task_500000000002', batchId: null }),
    task({ id: 'task_500000000003', batchId: 'csv_a' }),
  ]
  assert.deepEqual(collectBatchOptions(rows), ['csv_a', 'csv_b'])
  assert.deepEqual(filterActionTasks(rows, { ...emptyFilters(), batchId: NO_BATCH_FILTER }).map((t) => t.id), [
    'task_500000000002',
  ])
  assert.deepEqual(filterActionTasks(rows, { ...emptyFilters(), batchId: 'csv_b' }).map((t) => t.id), [
    'task_500000000001',
  ])
})

test('34 时间戳展示按本地时区恢复', () => {
  assert.equal(formatTaskTimestamp(null), '—')
  assert.notEqual(formatTaskTimestamp('2026-12-01T02:00:00.000Z'), '—')
})

function emptyFilters(): ActionTaskFilters {
  return { status: 'all', priority: 'all', keyword: '', batchId: 'all' }
}
