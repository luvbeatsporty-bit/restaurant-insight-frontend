/**
 * Review Explorer 数据加载：严格按批次状态获取真实评论。
 *
 * GET /api/jobs/{batch_id} → 仅 completed 时 GET /api/jobs/{batch_id}/result。
 * 评论正文只来自后端真实推理结果；pending/running/failed 不降级为本地缓存或 demo 数据。
 */
import { useCallback, useEffect, useState } from 'react'
import { endpoints, toErrorMessage } from '../api'
import type { Job, JobResult } from '../types/api'
import { STATUS_LABEL } from './batchStore'

export interface ReviewBatchData {
  loading: boolean
  job: Job | null
  result: JobResult | null
  error: string | null
  /** pending/running/failed 的真实状态说明；不是伪造进度 */
  notice: string | null
  reload: () => void
}

const INITIAL = {
  loading: false,
  job: null,
  result: null,
  error: null,
  notice: null,
} as Omit<ReviewBatchData, 'reload'>

export function useReviewData(batchId: string | null): ReviewBatchData {
  const [data, setData] = useState<Omit<ReviewBatchData, 'reload'>>(INITIAL)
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
            error: null,
            notice: job.status === 'failed'
              ? job.error || '后端标记该批次分析失败'
              : `批次状态：${STATUS_LABEL[job.status] ?? job.status}，尚未产生可浏览的真实评论`,
          })
          return
        }

        const result = await endpoints.getJobResult(batchId)
        if (!alive) return
        setData({
          loading: false,
          job,
          result,
          error: null,
          notice: null,
        })
      } catch (error) {
        if (!alive) return
        setData({ ...INITIAL, loading: false, error: toErrorMessage(error) })
      }
    })()

    return () => { alive = false }
  }, [batchId, reloadToken])

  return { ...data, reload }
}
