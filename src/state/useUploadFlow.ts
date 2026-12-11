/**
 * CSV 上传—分析闭环状态机（Phase 3B-1）。
 * 严格按 phase3_api_contract.md 的同步阻塞式接口顺序调用：
 *   POST /upload-csv → POST /analyze-csv/{id} → GET /jobs/{id}/result → GET /jobs/{id}
 * 注意：/analyze-csv 响应不含 results（契约 2.4），必须从 /jobs/{id}/result 取真实结果。
 * 全程只显示阶段文字，不伪造百分比进度。
 */
import { useCallback, useState } from 'react'
import { endpoints, toErrorMessage } from '../api'
import type { JobResult, UploadPhase } from '../types/api'
import { mergeFromJob, upsertBatch } from './batchStore'

const MAX_FILE_BYTES = 10 * 1024 * 1024 // 与后端 10MB 限制一致

export interface UploadFlowState {
  phase: UploadPhase
  message: string
  error: string | null
  batchId: string | null
  result: JobResult | null
}

const INITIAL: UploadFlowState = {
  phase: 'idle',
  message: '',
  error: null,
  batchId: null,
  result: null,
}

/** 上传前的前端校验：文件类型 + 大小；返回 null 表示通过 */
export function validateCsvFile(file: File): string | null {
  const name = file.name.toLowerCase()
  if (!name.endsWith('.csv') && file.type !== 'text/csv') {
    return '仅支持 CSV 文件（扩展名 .csv 或类型 text/csv）'
  }
  if (file.size <= 0) return '文件为空，请选择包含评论数据的 CSV'
  if (file.size > MAX_FILE_BYTES) return '文件超过 10 MB 上限，请拆分后再上传'
  return null
}

export function useUploadFlow(onBatchChanged?: (batchId: string) => void) {
  const [state, setState] = useState<UploadFlowState>(INITIAL)

  const run = useCallback(async (file: File) => {
    const invalid = validateCsvFile(file)
    if (invalid) {
      setState({ ...INITIAL, phase: 'error', error: invalid, message: '上传前检查未通过' })
      return null
    }

    const originalName = file.name // 前端保留原始中文名，不随后端安全化文件名丢失
    setState({ ...INITIAL, phase: 'uploading', message: '正在上传 CSV 文件…' })

    let batchId: string | null = null
    try {
      // 1) 上传：后端解析并创建 pending 批次
      const uploaded = await endpoints.uploadCsv(file)
      const id = uploaded.batch_id
      batchId = id

      // 立即用真实文件名 + 后端解析数量落一条 pending 记录（created_at 稍后由 job 复核填）
      upsertBatch({
        batch_id: id,
        file_name: originalName,
        file_size: file.size,
        review_count: uploaded.parsed.parsed,
        created_at: null,
        status: 'pending',
        error: null,
      })
      onBatchChanged?.(id)

      // 2) 分析：同步阻塞，await 即等待推理完成；不伪造百分比
      setState({ ...INITIAL, phase: 'analyzing', message: '模型正在分析评论，请稍候…', batchId: id })
      const analyzed = await endpoints.analyzeCsv(id)

      // 3) 取真实结果：/analyze-csv 不含 results，必须单独取
      setState({ ...INITIAL, phase: 'fetching', message: '正在读取分析结果…', batchId: id })
      const result = await endpoints.getJobResult(id)

      // 4) 复核最终状态（created_at / total / error 全取后端真实值）
      const job = await endpoints.getJob(id)
      upsertBatch(
        mergeFromJob(
          {
            batch_id: id,
            file_name: originalName,
            file_size: file.size,
            review_count: analyzed.count,
            created_at: null,
            status: 'completed',
            error: null,
          },
          job,
        ),
      )
      onBatchChanged?.(id)

      setState({
        phase: 'done',
        message: `分析完成：共 ${job.total ?? analyzed.count} 条评论`,
        error: null,
        batchId: id,
        result,
      })
      return id
    } catch (error) {
      const detail = toErrorMessage(error)
      // 失败时尽量把后端真实错误写回批次记录（若 batchId 已产生）
      if (batchId) {
        try {
          const job = await endpoints.getJob(batchId)
          upsertBatch(
            mergeFromJob(
              {
                batch_id: batchId,
                file_name: originalName,
                file_size: file.size,
                review_count: null,
                created_at: null,
                status: 'failed',
                error: detail,
              },
              job,
            ),
          )
        } catch {
          upsertBatch({
            batch_id: batchId,
            file_name: originalName,
            file_size: file.size,
            review_count: null,
            created_at: null,
            status: 'failed',
            error: detail,
          })
        }
        if (batchId) onBatchChanged?.(batchId)
      }
      setState({ ...INITIAL, phase: 'error', error: detail, message: '分析失败', batchId: batchId ?? null })
      return null
    }
  }, [onBatchChanged])

  const reset = useCallback(() => setState(INITIAL), [])

  return { state, run, reset }
}
