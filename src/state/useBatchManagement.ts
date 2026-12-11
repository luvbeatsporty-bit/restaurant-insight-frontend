/**
 * Data Management 专用批次状态（Phase 3B-9）。
 *
 * 不新增批次数据库：沿用 ri.batches.v1 + ri.currentBatch.v1，复用 batchStore 的
 * mergeFromJob 与 GET /api/jobs/{id} 复核机制。与 useBatches 的差别只在错误处理：
 * 后端不可用时保留最后一次可靠状态，单独标记 Unavailable，绝不把 Completed 改成 Failed，
 * 也绝不在本地数据损坏时自动覆盖原始内容。
 *
 * 本 Hook 不做后台轮询：后端 analyze-csv 为同步阻塞接口，只在挂载、手动 Retry 与
 * 上传/分析状态变化后复核一次，离开页面不会有残留请求。
 */
import { useCallback, useEffect, useState } from 'react'
import { ApiError, endpoints } from '../api'
import type { BatchRecord } from '../types/api'
import {
  clearSelectedBatchIdWithResult, loadBatchesDetailed, loadSelectedBatchId,
  saveBatchesWithResult, saveSelectedBatchIdWithResult,
} from './batchStore'
import {
  applyJobVerification, nextCurrentBatchId, removeBatchRecord, sortBatches,
} from './batchManagement'

export interface BatchManagementState {
  unavailableIds: string[]
  missingIds: string[]
  lastSyncAt: number | null
  corruptRaw: string | null
  invalidCount: number
  storageAvailable: boolean
  saveError: string | null
  currentBatchId: string | null
}

export interface BatchRemovalResult {
  ok: boolean
  error: string | null
}

export function useBatchManagement() {
  const [batches, setBatches] = useState<BatchRecord[]>(() => sortBatches(loadBatchesDetailed().batches))
  const [state, setState] = useState<BatchManagementState>(() => {
    const loaded = loadBatchesDetailed()
    return {
      unavailableIds: [],
      missingIds: [],
      lastSyncAt: null,
      corruptRaw: loaded.corrupt ? loaded.raw : null,
      invalidCount: loaded.invalidCount,
      storageAvailable: loaded.available,
      saveError: null,
      currentBatchId: loadSelectedBatchId(),
    }
  })
  const [refreshing, setRefreshing] = useState(false)

  const refresh = useCallback(async () => {
    const loaded = loadBatchesDetailed()
    setBatches(sortBatches(loaded.batches))
    setState((prev) => ({
      ...prev,
      corruptRaw: loaded.corrupt ? loaded.raw : prev.corruptRaw,
      invalidCount: loaded.invalidCount,
      storageAvailable: loaded.available,
    }))
    if (loaded.batches.length === 0) return

    setRefreshing(true)
    const unavailableIds: string[] = []
    const missingIds: string[] = []
    let synced = false

    const verified = await Promise.all(loaded.batches.map(async (record) => {
      try {
        const job = await endpoints.getJob(record.batch_id)
        synced = true
        return applyJobVerification(record, job, null)
      } catch (error) {
        const failure = error instanceof ApiError && error.status === 404 ? 'missing' : 'unavailable'
        if (failure === 'missing') missingIds.push(record.batch_id)
        else unavailableIds.push(record.batch_id)
        // 关键：保留 record 原状态，不把 Completed 改成 Failed/Unknown
        return applyJobVerification(record, null, failure)
      }
    }))

    const sorted = sortBatches(verified)
    setBatches(sorted)
    let saveError: string | null = null
    if (!loaded.corrupt && loaded.invalidCount === 0 && loaded.available) {
      const saved = saveBatchesWithResult(sorted)
      if (!saved.ok) saveError = saved.error
    }
    setState((prev) => ({
      ...prev,
      unavailableIds,
      missingIds,
      lastSyncAt: synced ? Date.now() : prev.lastSyncAt,
      saveError: saveError ?? prev.saveError,
    }))
    setRefreshing(false)
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const setCurrentBatch = useCallback((batchId: string): BatchRemovalResult => {
    const saved = saveSelectedBatchIdWithResult(batchId)
    setState((prev) => ({
      ...prev,
      currentBatchId: batchId,
      saveError: saved.ok ? prev.saveError : saved.error,
    }))
    return { ok: saved.ok, error: saved.error }
  }, [])

  /** 只移除当前浏览器的批次元数据；不触碰后端文件、Action Task 与提醒状态。 */
  const removeLocalBatch = useCallback((batchId: string): BatchRemovalResult => {
    const remaining = removeBatchRecord(batches, batchId)
    const next = nextCurrentBatchId(remaining, batchId, state.currentBatchId)
    const removed = saveBatchesWithResult(remaining)
    const selected = next
      ? saveSelectedBatchIdWithResult(next)
      : clearSelectedBatchIdWithResult()
    const error = removed.error ?? selected.error
    setBatches(remaining)
    setState((prev) => ({
      ...prev,
      currentBatchId: next,
      unavailableIds: prev.unavailableIds.filter((id) => id !== batchId),
      missingIds: prev.missingIds.filter((id) => id !== batchId),
      saveError: error,
    }))
    return { ok: !error, error }
  }, [batches, state.currentBatchId])

  /** 显式重置损坏的本地批次记录；只有用户确认后才调用。 */
  const resetCorruptLocalData = useCallback((): BatchRemovalResult => {
    const cleared = saveBatchesWithResult([])
    const selected = clearSelectedBatchIdWithResult()
    const error = cleared.error ?? selected.error
    setBatches([])
    setState((prev) => ({
      ...prev,
      corruptRaw: null,
      invalidCount: 0,
      currentBatchId: null,
      unavailableIds: [],
      missingIds: [],
      saveError: error,
    }))
    return { ok: !error, error }
  }, [])

  const retrySave = useCallback((): BatchRemovalResult => {
    const saved = saveBatchesWithResult(batches)
    const selected = state.currentBatchId
      ? saveSelectedBatchIdWithResult(state.currentBatchId)
      : clearSelectedBatchIdWithResult()
    const error = saved.error ?? selected.error
    setState((prev) => ({ ...prev, saveError: error }))
    return { ok: !error, error }
  }, [batches, state.currentBatchId])

  return {
    batches,
    refreshing,
    refresh,
    ...state,
    setCurrentBatch,
    removeLocalBatch,
    resetCorruptLocalData,
    retrySave,
  }
}
