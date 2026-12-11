/**
 * 批次记录本地存储（Phase 3B-1）。
 *
 * 背景：后端只有单 batch 查询接口，无“列出所有批次”接口（见 phase3_api_contract.md 第 7 节）。
 * 因此前端用 localStorage 记录批次元数据（含原始中文文件名），刷新后逐条调用
 * GET /api/jobs/{id} 从后端复核真实状态/评论数/创建时间——状态永远来自后端，不来自本地缓存。
 *
 * 约束：
 * - 不写历史研究目录；localStorage 仅存轻量元数据，不存评论正文或模型结果。
 * - 不伪造时间：created_at 仅取后端 Job.created_at。
 */
import type { BatchRecord } from '../types/api'

const STORAGE_KEY = 'ri.batches.v1'
/** Phase 3B-2：Overview 当前选中批次，刷新后恢复 */
const SELECTED_BATCH_KEY = 'ri.currentBatch.v1'

/**
 * Phase 3B-9：可注入的最小存储接口，便于单元测试隔离。
 * 既有导出函数签名保持不变，只新增带详细结果的函数。
 */
export interface BatchStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function defaultStorage(): BatchStorageLike | null {
  if (typeof window === 'undefined' || !window.localStorage) return null
  return window.localStorage
}

export interface BatchStoreLoad {
  batches: BatchRecord[]
  /** 数组结构合法但字段非法的记录数（不会静默删除原始内容） */
  invalidCount: number
  /** JSON 损坏或顶层不是数组 */
  corrupt: boolean
  raw: string | null
  available: boolean
}

function isBatchRecord(value: unknown): value is BatchRecord {
  if (!value || typeof value !== 'object') return false
  const r = value as Record<string, unknown>
  return typeof r.batch_id === 'string' && typeof r.file_name === 'string'
}

/**
 * Phase 3B-9：区分“空 / 正常 / 部分损坏 / 完全损坏 / 存储不可用”。
 * 调用方据此展示提示，且在数据损坏时不自动覆盖原始内容。
 */
export function loadBatchesDetailed(storage: BatchStorageLike | null = defaultStorage()): BatchStoreLoad {
  if (!storage) {
    return { batches: [], invalidCount: 0, corrupt: false, raw: null, available: false }
  }
  let raw: string | null = null
  try {
    raw = storage.getItem(STORAGE_KEY)
  } catch {
    return { batches: [], invalidCount: 0, corrupt: false, raw: null, available: false }
  }
  if (!raw) return { batches: [], invalidCount: 0, corrupt: false, raw: null, available: true }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { batches: [], invalidCount: 0, corrupt: true, raw, available: true }
  }
  if (!Array.isArray(parsed)) {
    return { batches: [], invalidCount: 0, corrupt: true, raw, available: true }
  }
  const valid = parsed.filter(isBatchRecord)
  const batches = valid.map((r) => ({
    batch_id: r.batch_id,
    file_name: r.file_name,
    file_size: typeof r.file_size === 'number' ? r.file_size : 0,
    review_count: typeof r.review_count === 'number' ? r.review_count : null,
    created_at: typeof r.created_at === 'number' ? r.created_at : null,
    status: r.status ?? 'unknown',
    error: typeof r.error === 'string' ? r.error : null,
  }))
  return {
    batches,
    invalidCount: parsed.length - valid.length,
    corrupt: false,
    raw,
    available: true,
  }
}

export function loadBatches(): BatchRecord[] {
  return loadBatchesDetailed().batches
}

/** Phase 3B-9：返回真实写入结果，让页面能提示 localStorage 保存失败。 */
export function saveBatchesWithResult(
  batches: BatchRecord[],
  storage: BatchStorageLike | null = defaultStorage(),
): { ok: boolean; error: string | null } {
  if (!storage) return { ok: false, error: '浏览器存储不可用，批次元数据仅保留在当前页面内存中' }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(batches))
    return { ok: true, error: null }
  } catch (error) {
    return { ok: false, error: `批次元数据保存失败：${(error as Error).message || '浏览器存储不可用'}` }
  }
}

export function saveBatches(batches: BatchRecord[]): void {
  // 旧调用方（useBatches / useUploadFlow）行为不变：静默降级，仅内存保留
  saveBatchesWithResult(batches)
}

/** 读取上次选中的 batch_id；只存 id，不存统计结果 */
export function loadSelectedBatchId(storage: BatchStorageLike | null = defaultStorage()): string | null {
  if (!storage) return null
  try {
    return storage.getItem(SELECTED_BATCH_KEY)
  } catch {
    return null
  }
}

export function saveSelectedBatchIdWithResult(
  batchId: string,
  storage: BatchStorageLike | null = defaultStorage(),
): { ok: boolean; error: string | null } {
  if (!storage) return { ok: false, error: '浏览器存储不可用，当前批次仅在本页面生效' }
  try {
    storage.setItem(SELECTED_BATCH_KEY, batchId)
    return { ok: true, error: null }
  } catch (error) {
    return { ok: false, error: `当前批次保存失败：${(error as Error).message || '浏览器存储不可用'}` }
  }
}

export function saveSelectedBatchId(batchId: string): void {
  saveSelectedBatchIdWithResult(batchId)
}

export function clearSelectedBatchIdWithResult(
  storage: BatchStorageLike | null = defaultStorage(),
): { ok: boolean; error: string | null } {
  if (!storage) return { ok: false, error: '浏览器存储不可用' }
  try {
    storage.removeItem(SELECTED_BATCH_KEY)
    return { ok: true, error: null }
  } catch (error) {
    return { ok: false, error: `当前批次清理失败：${(error as Error).message || '浏览器存储不可用'}` }
  }
}

export function clearSelectedBatchId(): void {
  clearSelectedBatchIdWithResult()
}

export function upsertBatch(record: BatchRecord): BatchRecord[] {
  const batches = loadBatches()
  const idx = batches.findIndex((b) => b.batch_id === record.batch_id)
  if (idx >= 0) batches[idx] = { ...batches[idx], ...record }
  else batches.unshift(record)
  saveBatches(batches)
  return batches
}

/** 用后端 Job 的真实字段刷新本地记录（状态/数量/时间/错误均来自后端） */
export function mergeFromJob(
  record: BatchRecord,
  job: { status: BatchRecord['status']; total: number | null; created_at: number | null; error: string | null },
): BatchRecord {
  return {
    ...record,
    status: job.status,
    review_count: job.total ?? record.review_count,
    created_at: job.created_at ?? record.created_at,
    error: job.error,
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

/** created_at 为 Unix 秒；仅格式化后端真实提供的时间 */
export function formatCreatedAt(unixSeconds: number | null): string {
  if (unixSeconds === null || !Number.isFinite(unixSeconds)) return '时间未知（后端未提供）'
  try {
    const d = new Date(unixSeconds * 1000)
    if (Number.isNaN(d.getTime())) return '时间未知（后端未提供）'
    return d.toLocaleString('zh-CN', { hour12: false })
  } catch {
    return '时间未知（后端未提供）'
  }
}

export const STATUS_LABEL: Record<string, string> = {
  pending: '待分析',
  running: '分析中',
  completed: '已完成',
  failed: '失败',
  unknown: '状态未知',
}
