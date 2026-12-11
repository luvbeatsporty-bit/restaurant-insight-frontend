/**
 * 批次列表状态：刷新后从 localStorage 读回元数据，再逐条调用 GET /api/jobs/{id}
 * 从后端复核真实状态/评论数/创建时间。后端状态存于磁盘 JSON，服务重启后仍可查。
 */
import { useCallback, useEffect, useState } from 'react'
import { endpoints } from '../api'
import type { BatchRecord } from '../types/api'
import { loadBatches, mergeFromJob, saveBatches } from './batchStore'

export function useBatches() {
  const [batches, setBatches] = useState<BatchRecord[]>(() => loadBatches())
  const [refreshing, setRefreshing] = useState(false)

  const refresh = useCallback(async () => {
    const local = loadBatches()
    if (local.length === 0) {
      setBatches([])
      return
    }
    setRefreshing(true)
    // 逐条后端复核；单条失败（如 batch_id 不存在）如实降级为 unknown，不影响其他批次
    const verified = await Promise.all(
      local.map(async (record) => {
        try {
          const job = await endpoints.getJob(record.batch_id)
          return mergeFromJob(record, job)
        } catch {
          return { ...record, status: 'unknown' as const }
        }
      }),
    )
    saveBatches(verified)
    setBatches(verified)
    setRefreshing(false)
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  return { batches, refreshing, refresh, setBatches }
}
