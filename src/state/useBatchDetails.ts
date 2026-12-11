/**
 * Batch Details 真实取数（Phase 3B-9）。
 * 只从 GET /api/jobs/{id} 与 GET /api/jobs/{id}/result 读取；
 * 结果不可用时明确显示 unavailable，不把 job.total 冒充 results.length。
 */
import { useCallback, useEffect, useState } from 'react'
import { endpoints, toErrorMessage } from '../api'
import type { Job, JobResult } from '../types/api'

export interface BatchDetailsState {
  phase: 'idle' | 'loading' | 'ready' | 'error'
  job: Job | null
  result: JobResult | null
  /** 结果读取失败的真实原因（例如批次尚未完成 / 结果不存在） */
  resultError: string | null
  error: string | null
}

const INITIAL: BatchDetailsState = {
  phase: 'idle', job: null, result: null, resultError: null, error: null,
}

export function useBatchDetails(batchId: string | null) {
  const [state, setState] = useState<BatchDetailsState>(INITIAL)
  const [epoch, setEpoch] = useState(0)

  useEffect(() => {
    if (!batchId) {
      setState(INITIAL)
      return
    }
    let alive = true
    setState({ ...INITIAL, phase: 'loading' })
    ;(async () => {
      try {
        const job = await endpoints.getJob(batchId)
        let result: JobResult | null = null
        let resultError: string | null = null
        if (job.status === 'completed') {
          try {
            result = await endpoints.getJobResult(batchId)
          } catch (error) {
            resultError = toErrorMessage(error)
          }
        }
        if (alive) setState({ phase: 'ready', job, result, resultError, error: null })
      } catch (error) {
        if (alive) setState({ ...INITIAL, phase: 'error', error: toErrorMessage(error) })
      }
    })()
    return () => { alive = false }
  }, [batchId, epoch])

  const reload = useCallback(() => setEpoch((value) => value + 1), [])

  return { ...state, reload }
}
