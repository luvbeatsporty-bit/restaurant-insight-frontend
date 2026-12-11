/**
 * Overview 数据加载：严格按批次状态决定后续调用。
 * GET /api/jobs/{id} →（completed 时）并行 GET /api/jobs/{id}/result 与 /api/stats/{id}。
 * 所有数字来自后端真实推理结果；未完成/失败状态如实呈现，不降级为旧 demo 静态数据。
 */
import { useCallback, useEffect, useState } from 'react'
import { endpoints, toErrorMessage } from '../api'
import type { Job, JobResult, StatsResponse } from '../types/api'
import { STATUS_LABEL } from './batchStore'

export interface OverviewBatchData {
  loading: boolean
  job: Job | null
  result: JobResult | null
  stats: StatsResponse | null
  error: string | null
  /** pending/running 状态说明，不是伪造进度 */
  notice: string | null
  reload: () => void
}

const INITIAL = {
  loading: false,
  job: null,
  result: null,
  stats: null,
  error: null,
  notice: null,
} as Omit<OverviewBatchData, 'reload'>

export function useOverviewData(batchId: string | null): OverviewBatchData {
  const [data, setData] = useState<Omit<OverviewBatchData, 'reload'>>(INITIAL)
  const [reloadToken, setReloadToken] = useState(0)

  const reload = useCallback(() => setReloadToken((value) => value + 1), [])

  useEffect(() => {
    if (!batchId) {
      setData(INITIAL)
      return
    }

    let alive = true
    setData({ ...INITIAL, loading: true })

    void (async () => {
      try {
        const job = await endpoints.getJob(batchId)
        if (!alive) return

        if (job.status !== 'completed') {
          setData({
            loading: false,
            job,
            result: null,
            stats: null,
            error: null,
            notice: job.status === 'failed'
              ? job.error || '后端标记该批次分析失败'
              : `批次状态：${STATUS_LABEL[job.status] ?? job.status}，尚未产生可展示统计`,
          })
          return
        }

        const [result, stats] = await Promise.all([
          endpoints.getJobResult(batchId),
          endpoints.getStats(batchId),
        ])
        if (!alive) return
        setData({
          loading: false,
          job,
          result,
          stats,
          error: null,
          notice: null,
        })
      } catch (error) {
        if (!alive) return
        setData({
          ...INITIAL,
          loading: false,
          error: toErrorMessage(error),
        })
      }
    })()

    return () => { alive = false }
  }, [batchId, reloadToken])

  return { ...data, reload }
}
