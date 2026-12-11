/**
 * Phase 3B-6 Action Task Store 单元测试。
 * 运行：npm run test:actions:store
 * 使用隔离 mock storage，绝不触碰真实浏览器 localStorage 或已有任务。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ACTION_TASK_SCHEMA_VERSION, ACTION_TASK_STORAGE_KEY, addTaskRecord, loadActionTasks,
  parseActionTaskStore, removeTaskRecord, resetCorruptActionTasks, saveActionTasks,
  updateTaskRecord,
} from '../src/state/actionTaskStore.ts'
import type { TaskStorage } from '../src/state/actionTaskStore.ts'
import type { ActionTask, ActionTaskFormValues } from '../src/types/actionTask.ts'

function mockStorage(initial: string | null = null): TaskStorage & { raw: () => string | null } {
  const map = new Map<string, string>()
  if (initial !== null) map.set(ACTION_TASK_STORAGE_KEY, initial)
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value) },
    removeItem: (key) => { map.delete(key) },
    raw: () => map.get(ACTION_TASK_STORAGE_KEY) ?? null,
  }
}

const NOW = new Date(2026, 11, 6, 15, 0, 0)

function makeTask(id = 'task_store0000001'): ActionTask {
  return {
    id,
    title: 'Fix slow service',
    description: 'Guests mentioned slow service.',
    actionPlan: 'Retrain the floor team.',
    assignee: '',
    dueDate: '',
    status: 'todo',
    priority: 'medium',
    sourceType: 'review',
    batchId: 'csv_store123456',
    sourceAspect: 'service',
    sourceReviewIds: ['R001', 'R002'],
    createdAt: '2026-12-01T02:00:00.000Z',
    updatedAt: '2026-12-01T02:00:00.000Z',
    completedAt: null,
    resolution: '',
  }
}

function makeForm(patch: Partial<ActionTaskFormValues> = {}): ActionTaskFormValues {
  return {
    title: 'Fix slow service',
    description: 'Guests mentioned slow service.',
    actionPlan: 'Retrain the floor team.',
    assignee: 'Alice',
    dueDate: '2026-12-20',
    priority: 'high',
    status: 'todo',
    resolution: '',
    ...patch,
  }
}

function stored(tasks: ActionTask[]): string {
  return JSON.stringify({ version: ACTION_TASK_SCHEMA_VERSION, tasks })
}

test('01 空存储读取：正常空列表，不报错', () => {
  const loaded = loadActionTasks(mockStorage())
  assert.equal(loaded.status, 'empty')
  assert.deepEqual(loaded.tasks, [])
  assert.equal(loaded.error, null)
})

test('02 正常任务读取', () => {
  const loaded = loadActionTasks(mockStorage(stored([makeTask()])))
  assert.equal(loaded.status, 'ok')
  assert.equal(loaded.tasks.length, 1)
  assert.equal(loaded.tasks[0].sourceAspect, 'service')
})

test('03 新建任务保存', () => {
  const storage = mockStorage()
  const saved = saveActionTasks(addTaskRecord([], makeTask()), storage)
  assert.equal(saved.ok, true)
  assert.equal(loadActionTasks(storage).tasks.length, 1)
})

test('04 编辑任务保存', () => {
  const storage = mockStorage(stored([makeTask()]))
  const result = updateTaskRecord(loadActionTasks(storage).tasks, makeTask().id, makeForm(), NOW)
  assert.equal(result.ok, true)
  assert.equal(saveActionTasks(result.tasks, storage).ok, true)
  const loaded = loadActionTasks(storage).tasks[0]
  assert.equal(loaded.assignee, 'Alice')
  assert.equal(loaded.priority, 'high')
})

test('05 删除任务', () => {
  const storage = mockStorage(stored([makeTask(), makeTask('task_store0000002')]))
  const next = removeTaskRecord(loadActionTasks(storage).tasks, 'task_store0000002')
  assert.equal(saveActionTasks(next, storage).ok, true)
  assert.deepEqual(loadActionTasks(storage).tasks.map((t) => t.id), ['task_store0000001'])
})

test('06 损坏 JSON 容错：不崩溃、不覆盖原始内容', () => {
  const broken = '{not valid json'
  const storage = mockStorage(broken)
  const loaded = loadActionTasks(storage)
  assert.equal(loaded.status, 'corrupt')
  assert.equal(loaded.corruptRaw, broken)
  assert.deepEqual(loaded.tasks, [])
  const refused = saveActionTasks([makeTask()], storage)
  assert.equal(refused.ok, false)
  assert.equal(storage.raw(), broken, '未经过用户明确重置不得覆盖原始数据')
})

test('07 非法字段校验：逐条过滤并计数', () => {
  const raw = stored([makeTask(), { ...makeTask('bad'), status: 'resolved' }])
  const parsed = parseActionTaskStore(raw)
  assert.equal(parsed.status, 'ok')
  assert.equal(parsed.tasks.length, 1)
  assert.equal(parsed.invalidCount, 1)
})

test('08 localStorage 保存异常', () => {
  const storage = mockStorage()
  storage.setItem = () => { throw new Error('QuotaExceededError') }
  const result = saveActionTasks([makeTask()], storage)
  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /保存失败/)
})

test('09 数据版本字段', () => {
  const storage = mockStorage()
  saveActionTasks([], storage)
  assert.deepEqual(JSON.parse(storage.raw()!), { version: ACTION_TASK_SCHEMA_VERSION, tasks: [] })
})

test('10 保存失败时不伪造成功', () => {
  const storage = mockStorage()
  storage.setItem = () => { throw new Error('denied') }
  assert.equal(saveActionTasks([makeTask()], storage).ok, false)
  assert.equal(storage.raw(), null)
  assert.equal(loadActionTasks(mockStorage()).status, 'empty')
})

test('11 更新任务保留 createdAt', () => {
  const result = updateTaskRecord([makeTask()], makeTask().id, makeForm(), NOW)
  assert.equal(result.task?.createdAt, '2026-12-01T02:00:00.000Z')
  assert.equal(result.task?.updatedAt, NOW.toISOString())
})

test('12 更新任务保留 task ID', () => {
  const result = updateTaskRecord([makeTask()], makeTask().id, makeForm(), NOW)
  assert.equal(result.task?.id, 'task_store0000001')
})

test('13 更新任务保留来源关联', () => {
  const result = updateTaskRecord([makeTask()], makeTask().id, makeForm(), NOW)
  assert.equal(result.task?.batchId, 'csv_store123456')
  assert.equal(result.task?.sourceAspect, 'service')
  assert.deepEqual(result.task?.sourceReviewIds, ['R001', 'R002'])
})

test('14 未知版本按损坏处理', () => {
  const parsed = parseActionTaskStore(JSON.stringify({ version: 99, tasks: [] }))
  assert.equal(parsed.status, 'corrupt')
  assert.deepEqual(parsed.tasks, [])
})

test('15 用户明确重置后再写入', () => {
  const storage = mockStorage('{broken')
  assert.equal(resetCorruptActionTasks(storage).ok, true)
  assert.equal(storage.raw(), null)
  assert.equal(saveActionTasks([makeTask()], storage).ok, true)
  assert.equal(loadActionTasks(storage).tasks.length, 1)
})

test('16 未携带版本号的旧数组兼容', () => {
  const parsed = parseActionTaskStore(JSON.stringify([makeTask()]))
  assert.equal(parsed.status, 'ok')
  assert.equal(parsed.tasks.length, 1)
})
