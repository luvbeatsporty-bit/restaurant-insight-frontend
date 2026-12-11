/**
 * 全部后端接口方法（一对一映射 phase3_api_contract.md 的 9 个路由）。
 * 页面只调用本模块，不直接拼接 URL。
 */
import { apiClient } from './client'
import type {
  AnalyzeCsvResponse,
  AnalyzeInlineResponse,
  ExportResponse,
  HealthResponse,
  Job,
  JobResult,
  ReviewsResponse,
  Sentiment,
  StatsResponse,
  UploadResponse,
} from '../types/api'

export const endpoints = {
  health: () => apiClient.get<HealthResponse>('/health'),

  analyzeInline: (reviews: Array<{ review_id?: string; text: string }>, batchId?: string) =>
    apiClient.postJson<AnalyzeInlineResponse>('/analyze', {
      reviews,
      ...(batchId ? { batch_id: batchId } : {}),
    }),

  uploadCsv: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return apiClient.post<UploadResponse>('/upload-csv', form, { timeoutMs: 120_000 })
  },

  analyzeCsv: (batchId: string) =>
    apiClient.post<AnalyzeCsvResponse>(`/analyze-csv/${encodeURIComponent(batchId)}`, undefined, {
      timeoutMs: 300_000, // 同步推理，长批次可能耗时
    }),

  getJob: (batchId: string) =>
    apiClient.get<Job>(`/jobs/${encodeURIComponent(batchId)}`),

  getJobResult: (batchId: string) =>
    apiClient.get<JobResult>(`/jobs/${encodeURIComponent(batchId)}/result`),

  getStats: (batchId: string) =>
    apiClient.get<StatsResponse>(`/stats/${encodeURIComponent(batchId)}`),

  getReviews: (batchId: string, filters?: { sentiment?: Sentiment; aspect?: string }) => {
    const params = new URLSearchParams()
    if (filters?.sentiment) params.set('sentiment', filters.sentiment)
    if (filters?.aspect) params.set('aspect', filters.aspect)
    const query = params.toString()
    return apiClient.get<ReviewsResponse>(
      `/reviews/${encodeURIComponent(batchId)}${query ? `?${query}` : ''}`,
    )
  },

  exportReport: (batchId: string) =>
    apiClient.get<ExportResponse>(`/report/export/${encodeURIComponent(batchId)}`),
}
