/**
 * 批次管理与本地存储纯函数单元测试（Phase 3B-9）。
 * 使用隔离 mock storage，不触碰真实浏览器 localStorage、不读 Test 数据。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import type { BatchRecord, Job } from '../src/types/api.ts'
import type { BatchStorageLike } from '../src/state/batchStore.ts'
import {
  clearSelectedBatchIdWithResult, loadBatchesDetailed, loadSelectedBatchId,
  saveBatchesWithResult, saveSelectedBatchIdWithResult,
} from '../src/state/batchStore.ts'
import {
  applyJobVerification, classifyResultAvailability, computeBatchDetailCounts,
  extractResultReviews, nextCurrentBatchId, removeBatchRecord, sortBatches,
} from '../src/state/batchManagement.ts'

function mockStorage(initial: Record<string, string> = {}): BatchStorageLike & { map: Map<string, string>; failWrites: boolean } {
  const map = new Map(Object.entries(initial))
  return {
    map,
    failWrites: false,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      if (map.get('__fail__') === '1') throw new Error('QuotaExceededError')
      map.set(key, value)
    },
    removeItem: (key) => { map.delete(key) },
  }
}

function rec(id: string, createdAt: number | null, status: BatchRecord['status'] = 'completed'): BatchRecord {
  return { batch_id: id, file_name: `${id}.csv`, file_size: 100, review_count: 3, created_at: createdAt, status, error: null }
}

// ---------------------------------------------------------------------------

test('批次列表读取：空存储返回空数组且未标记损坏', () => {
  const loaded = loadBatchesDetailed(mockStorage())
  assert.deepEqual(loaded.batches, [])
  assert.equal(loaded.corrupt, false)
  assert.equal(loaded.invalidCount, 0)
  assert.equal(loaded.available, true)
})

test('创建新批次后记录可写回并重新读取', () => {
  const storage = mockStorage()
  const saved = saveBatchesWithResult([rec('csv_a', 1000)], storage)
  assert.equal(saved.ok, true)
  assert.deepEqual(loadBatchesDetailed(storage).batches.map((item) => item.batch_id), ['csv_a'])
})

test('批次排序：最近创建优先，缺失时间排最后，次级排序稳定', () => {
  const sorted = sortBatches([
    rec('csv_old', 100), rec('csv_unknown', null), rec('csv_new', 900),
    rec('csv_same_a', 500), rec('csv_same_b', 500),
  ])
  assert.deepEqual(sorted.map((item) => item.batch_id), [
    'csv_new', 'csv_same_a', 'csv_same_b', 'csv_old', 'csv_unknown',
  ])
})

test('当前批次选择、保存与刷新恢复', () => {
  const storage = mockStorage()
  assert.equal(saveSelectedBatchIdWithResult('csv_a', storage).ok, true)
  assert.equal(loadSelectedBatchId(storage), 'csv_a')
  assert.equal(saveSelectedBatchIdWithResult('csv_b', storage).ok, true)
  assert.equal(loadSelectedBatchId(storage), 'csv_b')
})

test('批次切换只改变当前批次，不改变其它批次元数据', () => {
  const storage = mockStorage()
  const records = [rec('csv_a', 100), rec('csv_b', 200)]
  saveBatchesWithResult(records, storage)
  saveSelectedBatchIdWithResult('csv_a', storage)
  saveSelectedBatchIdWithResult('csv_b', storage)
  assert.deepEqual(loadBatchesDetailed(storage).batches.map((item) => item.batch_id), ['csv_a', 'csv_b'])
  assert.equal(loadSelectedBatchId(storage), 'csv_b')
})

test('删除本地历史记录只移除指定批次', () => {
  const records = [rec('csv_a', 100), rec('csv_b', 200), rec('csv_c', 300)]
  const remaining = removeBatchRecord(records, 'csv_b')
  assert.deepEqual(remaining.map((item) => item.batch_id), ['csv_a', 'csv_c'])
  assert.equal(records.length, 3, '原数组不被修改')
})

test('删除当前批次后切换到剩余最近批次', () => {
  const remaining = [rec('csv_a', 100), rec('csv_c', 300)]
  assert.equal(nextCurrentBatchId(remaining, 'csv_b', 'csv_b'), 'csv_c')
})

test('删除非当前批次时保持当前批次不变', () => {
  const remaining = [rec('csv_a', 100), rec('csv_c', 300)]
  assert.equal(nextCurrentBatchId(remaining, 'csv_b', 'csv_a'), 'csv_a')
})

test('删除最后一条批次后清理 currentBatch', () => {
  assert.equal(nextCurrentBatchId([], 'csv_a', 'csv_a'), null)
  const storage = mockStorage({ 'ri.currentBatch.v1': 'csv_a' })
  assert.equal(clearSelectedBatchIdWithResult(storage).ok, true)
  assert.equal(loadSelectedBatchId(storage), null)
})

test('localStorage JSON 损坏时保留原始内容，不自动覆盖', () => {
  const raw = '{broken json'
  const storage = mockStorage({ 'ri.batches.v1': raw })
  const loaded = loadBatchesDetailed(storage)
  assert.equal(loaded.corrupt, true)
  assert.equal(loaded.raw, raw)
  assert.deepEqual(loaded.batches, [])
  assert.equal(storage.getItem('ri.batches.v1'), raw)
})

test('部分批次记录无效时统计 invalidCount 并保留其余记录', () => {
  const storage = mockStorage({
    'ri.batches.v1': JSON.stringify([rec('csv_a', 100), { batch_id: 'csv_bad' }, null]),
  })
  const loaded = loadBatchesDetailed(storage)
  assert.equal(loaded.invalidCount, 2)
  assert.deepEqual(loaded.batches.map((item) => item.batch_id), ['csv_a'])
  assert.equal(loaded.corrupt, false)
})

test('localStorage 写入失败时返回真实错误，不伪装成功', () => {
  const storage = mockStorage({ '__fail__': '1' })
  const saved = saveBatchesWithResult([rec('csv_a', 100)], storage)
  assert.equal(saved.ok, false)
  assert.match(saved.error ?? '', /保存失败/)
  const selected = saveSelectedBatchIdWithResult('csv_a', storage)
  assert.equal(selected.ok, false)
})

test('后端不可用 / 404 时保留最后一次可靠状态', () => {
  const reliable = rec('csv_a', 100, 'completed')
  assert.deepEqual(applyJobVerification(reliable, null, 'unavailable'), reliable)
  assert.deepEqual(applyJobVerification(reliable, null, 'missing'), reliable)
  assert.equal(applyJobVerification(reliable, null, 'unavailable').status, 'completed')
})

test('后端成功复核时用真实 Job 覆盖状态、评论数与时间', () => {
  const local = rec('csv_a', null, 'pending')
  const job: Job = {
    batch_id: 'csv_a', status: 'completed', source: 'csv', total: 12,
    parse: null, inference_stats: null, error: null, created_at: 1234,
    started_at: 1235, completed_at: 1236,
  }
  const merged = applyJobVerification(local, job, null)
  assert.equal(merged.status, 'completed')
  assert.equal(merged.review_count, 12)
  assert.equal(merged.created_at, 1234)
})

test('本地历史移除不触碰 Action Tasks 与 Alert Status 存储键', () => {
  const storage = mockStorage({
    'ri.batches.v1': JSON.stringify([rec('csv_a', 100), rec('csv_b', 200)]),
    'ri.currentBatch.v1': 'csv_a',
    'ri.actionTasks.v1': JSON.stringify({ version: 1, tasks: [{ id: 'task_1' }] }),
    'ri.alertStatus.v1': JSON.stringify({ csv_a: { service: 'in_progress' } }),
  })
  const remaining = removeBatchRecord(loadBatchesDetailed(storage).batches, 'csv_a')
  saveBatchesWithResult(remaining, storage)
  saveSelectedBatchIdWithResult(nextCurrentBatchId(remaining, 'csv_a', 'csv_a') ?? '', storage)
  assert.equal(storage.getItem('ri.actionTasks.v1'), JSON.stringify({ version: 1, tasks: [{ id: 'task_1' }] }))
  assert.equal(storage.getItem('ri.alertStatus.v1'), JSON.stringify({ csv_a: { service: 'in_progress' } }))
  assert.deepEqual(loadBatchesDetailed(storage).batches.map((item) => item.batch_id), ['csv_b'])
})

test('批次详情数量口径：results.length 与 analyzed_reviews 严格区分', () => {
  const counts = computeBatchDetailCounts([
    { review_id: 'R1', text: 'Good food.', aspects: [{ aspect: 'food', sentiment: 'positive', start_offset: 4, end_offset: 8 }] },
    { review_id: 'R2', text: 'Nothing special.', aspects: [] },
  ])
  assert.deepEqual(counts, {
    totalReviews: 2, withAspectReviews: 1, withoutAspectReviews: 1, aspectInstances: 1,
  })
})

test('结果可用性分类：结果不存在不等于批次失败', () => {
  assert.equal(classifyResultAvailability('completed', true, null), 'ready')
  assert.equal(classifyResultAvailability('completed', false, 'batch_id 不存在'), 'unavailable')
  assert.equal(classifyResultAvailability('pending', false, null), 'not_completed')
  assert.equal(classifyResultAvailability('running', false, null), 'not_completed')
  assert.equal(classifyResultAvailability('failed', false, null), 'unknown')
  assert.deepEqual(extractResultReviews(null), [])
})
