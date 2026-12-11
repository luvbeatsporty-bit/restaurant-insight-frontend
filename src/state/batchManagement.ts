/**
 * Data Management 批次管理纯函数（Phase 3B-9）。
 * 不引入新批次数据库：仍使用 ri.batches.v1 / ri.currentBatch.v1。
 * 统计口径直接复用已验收的 computeOverviewStats，不复制改写。
 */
import type { BatchRecord, Job, JobResult, ReviewResult } from '../types/api'
import { computeOverviewStats } from './overviewStats.ts'
import { mergeFromJob } from './batchStore.ts'

/**
 * 后端复核结果合并：成功时用真实 Job 覆盖状态；失败（404 / 网络异常）时
 * 原样返回本地最后一次可靠状态，绝不把 Completed 改成 Failed/Unknown。
 */
export function applyJobVerification(
  record: BatchRecord,
  job: Job | null,
  failure: 'missing' | 'unavailable' | null,
): BatchRecord {
  if (job) return mergeFromJob(record, job)
  if (failure === 'missing' || failure === 'unavailable') return record
  return record
}

/** 最近创建优先；缺失创建时间排最后；次级排序稳定，绝不伪造时间。 */
export function sortBatches(batches: BatchRecord[]): BatchRecord[] {
  return [...batches].sort((a, b) => {
    const at = typeof a.created_at === 'number' && Number.isFinite(a.created_at) ? a.created_at : null
    const bt = typeof b.created_at === 'number' && Number.isFinite(b.created_at) ? b.created_at : null
    if (at !== bt) {
      if (at === null) return 1
      if (bt === null) return -1
      return bt - at
    }
    const byName = a.file_name.localeCompare(b.file_name, 'zh-CN')
    if (byName !== 0) return byName
    return a.batch_id.localeCompare(b.batch_id, 'zh-CN')
  })
}

/** 仅从本地历史数组移除一条元数据，不接触后端文件、Action Task 或提醒状态。 */
export function removeBatchRecord(batches: BatchRecord[], batchId: string): BatchRecord[] {
  return batches.filter((batch) => batch.batch_id !== batchId)
}

/**
 * 移除当前批次后：若当前批次不是被移除项且仍存在则保持不变；
 * 否则切换到剩余批次中最近创建的一条；没有剩余批次时返回 null（清理 currentBatch）。
 */
export function nextCurrentBatchId(
  remaining: BatchRecord[],
  removedId: string,
  previousCurrentId: string | null,
): string | null {
  if (previousCurrentId && previousCurrentId !== removedId) {
    const stillThere = remaining.some((batch) => batch.batch_id === previousCurrentId)
    if (stillThere) return previousCurrentId
  }
  return sortBatches(remaining)[0]?.batch_id ?? null
}

export interface BatchDetailCounts {
  totalReviews: number
  withAspectReviews: number
  withoutAspectReviews: number
  aspectInstances: number
}

/** 从真实 /result 计算批次详情四项数量（与 Overview 口径一致）。 */
export function computeBatchDetailCounts(results: ReviewResult[]): BatchDetailCounts {
  const stats = computeOverviewStats(results)
  return {
    totalReviews: stats.totalReviews,
    withAspectReviews: stats.analyzedReviews,
    withoutAspectReviews: stats.noAspectReviews,
    aspectInstances: stats.totalAspects,
  }
}

export function extractResultReviews(result: JobResult | null): ReviewResult[] {
  if (!result || !Array.isArray(result.results)) return []
  return result.results
}

/** 后端 409/404 与网络错误语义不同：结果不可用不等于批次失败。 */
export type ResultAvailability = 'ready' | 'unavailable' | 'not_completed' | 'unknown'

export function classifyResultAvailability(
  jobStatus: BatchRecord['status'] | null,
  hasResult: boolean,
  error: string | null,
): ResultAvailability {
  if (hasResult) return 'ready'
  if (error) return 'unavailable'
  if (jobStatus === 'pending' || jobStatus === 'running') return 'not_completed'
  return 'unknown'
}
