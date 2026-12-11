/**
 * Reports 页面状态管理（Phase 3B-7）。
 *
 * 复用 useBatches（批次元数据与后端复核）与 useOverviewData（job→result/stats 加载，
 * 已按 completed 状态门控），本 Hook 只负责：
 * - 选中批次持久化（复用 ri.currentBatch.v1，刷新恢复）。
 * - 报告生成状态机：No Report / Loading / Ready / Error / Pending / Empty。
 * - 点击 Generate 才加载；批次切换清空报告数据，杜绝旧批次残留。
 * - 生成时读取本地任务与提醒状态，交给 buildReportData 聚合。
 *
 * 不重新推理、不缓存报告结果、不读 Test 数据。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApp } from './AppContext'
import { loadActionTasks } from './actionTaskStore'
import { loadAlertStatusMap } from './alertStatusStore'
import { loadSelectedBatchId, saveSelectedBatchId, STATUS_LABEL } from './batchStore'
import { buildReportData } from './reportStats.ts'
import type { RestaurantReport } from './reportStats'
import { useBatches } from './useBatches'
import { useOverviewData } from './useOverviewData'

export type ReportPhase = 'no_report' | 'loading' | 'ready' | 'error' | 'pending' | 'empty'

export interface UseReportData {
  batches: ReturnType<typeof useBatches>['batches']
  refreshing: boolean
  selectedBatchId: string | null
  setSelectedBatchId: (id: string | null) => void
  reportPhase: ReportPhase
  report: RestaurantReport | null
  loadError: string | null
  notice: string | null
  currentBatch: ReturnType<typeof useBatches>['batches'][number] | null
  reviewCount: number | null
  currentStatus: string
  generate: () => void
  retry: () => void
}

export function useReportData(): UseReportData {
  const { health } = useApp()
  const { batches, refreshing } = useBatches()
  const [selectedBatchId, setSelectedBatchIdState] = useState<string | null>(() => loadSelectedBatchId())
  /** 只有点击 Generate 后才把批次提升为 activeBatchId，驱动 useOverviewData 真正取数 */
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null)
  const data = useOverviewData(activeBatchId)

  const setSelectedBatchId = useCallback((id: string | null) => {
    setSelectedBatchIdState(id)
    if (id) saveSelectedBatchId(id)
    // 批次切换立即清空报告与 active 批次，防止上一个批次数据残留。
    setActiveBatchId(null)
  }, [])

  // 首次加载批次列表后，若本地选中项失效则落到首个真实批次；不自动触发生成。
  useEffect(() => {
    if (batches.length === 0) {
      if (selectedBatchId !== null) setSelectedBatchIdState(null)
      return
    }
    if (!selectedBatchId || !batches.some((batch) => batch.batch_id === selectedBatchId)) {
      setSelectedBatchIdState(batches[0].batch_id)
    }
  }, [batches, selectedBatchId])

  const generate = useCallback(() => {
    if (!selectedBatchId) return
    if (activeBatchId === selectedBatchId) {
      data.reload()
    } else {
      setActiveBatchId(selectedBatchId)
    }
  }, [selectedBatchId, activeBatchId, data])

  const retry = useCallback(() => {
    if (activeBatchId) data.reload()
    else generate()
  }, [activeBatchId, data, generate])

  const report = useMemo(() => {
    if (!activeBatchId || !data.result || data.loading) return null
    return buildReportData({
      batchId: activeBatchId,
      results: data.result.results,
      stats: data.stats?.stats ?? null,
      job: data.job,
      tasks: loadActionTasks().tasks,
      alertStatusMap: loadAlertStatusMap(),
      health,
      now: new Date(),
    })
  }, [activeBatchId, data.result, data.stats, data.job, data.loading, health])

  const currentBatch = batches.find((batch) => batch.batch_id === (activeBatchId ?? selectedBatchId)) ?? null
  const reviewCount = data.result?.results.length ?? currentBatch?.review_count ?? null
  const currentStatus = data.job?.status ?? currentBatch?.status ?? 'unknown'

  let reportPhase: ReportPhase = 'no_report'
  if (activeBatchId) {
    if (data.loading) reportPhase = 'loading'
    else if (data.error) reportPhase = 'error'
    else if (data.job && data.job.status !== 'completed') reportPhase = 'pending'
    else if (report && report.status === 'empty') reportPhase = 'empty'
    else if (report) reportPhase = 'ready'
  }

  const notice = data.notice
    ? `${data.notice}${currentStatus !== 'unknown' ? `（${STATUS_LABEL[currentStatus] ?? currentStatus}）` : ''}`
    : null

  return {
    batches,
    refreshing,
    selectedBatchId,
    setSelectedBatchId,
    reportPhase,
    report,
    loadError: data.error,
    notice,
    currentBatch,
    reviewCount,
    currentStatus,
    generate,
    retry,
  }
}
