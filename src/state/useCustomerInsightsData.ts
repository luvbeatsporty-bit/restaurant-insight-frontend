/**
 * Customer Insights 页面状态管理（Phase 3B-8）。
 *
 * 复用 useBatches（批次元数据与后端复核）与 useOverviewData（job→result 加载，
 * 已按 completed 状态门控），本 Hook 只负责：
 * - 选中批次持久化（复用 ri.currentBatch.v1，刷新恢复）。
 * - 洞察生成状态机：No Insights / Loading / Ready / Error / Pending / Empty。
 * - 点击 Generate 才加载；批次切换清空洞察数据，杜绝旧批次残留。
 * - 用 buildCustomerInsights 从真实 /result 纯函数计算洞察，不缓存结果。
 *
 * 不重新推理、不读 Test 数据、不生成顾客画像。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  buildCustomerInsights,
} from './customerInsightsStats.ts'
import type { CustomerInsights } from './customerInsightsStats'
import {
  loadSelectedBatchId, saveSelectedBatchId, STATUS_LABEL,
} from './batchStore'
import { useBatches } from './useBatches'
import { useOverviewData } from './useOverviewData'

export type InsightsPhase =
  | 'no_insights' | 'loading' | 'ready' | 'error' | 'pending' | 'empty'

export interface UseCustomerInsightsData {
  batches: ReturnType<typeof useBatches>['batches']
  refreshing: boolean
  selectedBatchId: string | null
  setSelectedBatchId: (id: string | null) => void
  insightsPhase: InsightsPhase
  insights: CustomerInsights | null
  loadError: string | null
  notice: string | null
  currentBatch: ReturnType<typeof useBatches>['batches'][number] | null
  reviewCount: number | null
  currentStatus: string
  generate: () => void
  retry: () => void
}

export function useCustomerInsightsData(): UseCustomerInsightsData {
  const { batches, refreshing } = useBatches()
  const [selectedBatchId, setSelectedBatchIdState] = useState<string | null>(
    () => loadSelectedBatchId(),
  )
  /** 点击 Generate 后才提升为 activeBatchId，驱动 useOverviewData 真正取数 */
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null)
  const data = useOverviewData(activeBatchId)

  const setSelectedBatchId = useCallback((id: string | null) => {
    setSelectedBatchIdState(id)
    if (id) saveSelectedBatchId(id)
    // 批次切换立即清空洞察与 active，防止上一个批次数据残留。
    setActiveBatchId(null)
  }, [])

  // 批次列表加载后，若本地选中项失效则落到首个真实批次；不自动触发生成。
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

  const insights = useMemo(() => {
    if (!activeBatchId || !data.result || data.loading) return null
    return buildCustomerInsights(activeBatchId, data.result.results)
  }, [activeBatchId, data.result, data.loading])

  const currentBatch = batches.find(
    (batch) => batch.batch_id === (activeBatchId ?? selectedBatchId),
  ) ?? null
  const reviewCount = data.result?.results.length ?? currentBatch?.review_count ?? null
  const currentStatus = data.job?.status ?? currentBatch?.status ?? 'unknown'

  let insightsPhase: InsightsPhase = 'no_insights'
  if (activeBatchId) {
    if (data.loading) insightsPhase = 'loading'
    else if (data.error) insightsPhase = 'error'
    else if (data.job && data.job.status !== 'completed') insightsPhase = 'pending'
    else if (insights && insights.isEmpty) insightsPhase = 'empty'
    else if (insights) insightsPhase = 'ready'
  }

  const notice = data.notice
    ? `${data.notice}${currentStatus !== 'unknown' ? `（${STATUS_LABEL[currentStatus] ?? currentStatus}）` : ''}`
    : null

  return {
    batches,
    refreshing,
    selectedBatchId,
    setSelectedBatchId,
    insightsPhase,
    insights,
    loadError: data.error,
    notice,
    currentBatch,
    reviewCount,
    currentStatus,
    generate,
    retry,
  }
}
