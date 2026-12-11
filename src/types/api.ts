/**
 * 统一 TypeScript 类型定义 —— 严格对照 app/docs/phase3_api_contract.md。
 * 禁止在此加入 confidence 字段（模型无经认证的置信度输出）。
 */

export type Sentiment = 'positive' | 'negative' | 'neutral' | 'conflict'
export type JobStatus = 'pending' | 'running' | 'completed' | 'failed'
export type JobSource = 'csv' | 'inline'
export type ApproxCategory = 'food' | 'service' | 'ambience' | 'price' | 'other'

export interface AspectResult {
  aspect: string
  sentiment: Sentiment
  start_offset: number
  end_offset: number
}

export interface ReviewResult {
  review_id: string
  text: string
  aspects: AspectResult[]
}

export interface InferStats {
  total: number
  analyzed: number
  empty: number
  failed: number
  batches: number
  elapsed_seconds: number
}

export interface ParseStat {
  total_rows: number
  parsed: number
  skipped_empty: number
  skipped_long: number
  text_column: string
  id_column: string
}

export interface Job {
  batch_id: string
  status: JobStatus
  source: JobSource | null
  total: number | null
  parse: ParseStat | null
  inference_stats: InferStats | null
  error: string | null
  created_at: number | null
  started_at: number | null
  completed_at: number | null
}

export interface JobResult {
  batch_id: string
  results: ReviewResult[]
}

export interface SentimentStat {
  count: number
  ratio: number
}

export interface TopAspect {
  aspect: string
  count: number
  approx_category: ApproxCategory | string
  category_source: string
}

export interface AspectDistribution extends TopAspect {
  sentiments: Record<Sentiment, number>
}

export interface NegativeAspect {
  aspect: string
  negative_count: number
}

export interface StatBlob {
  basic: {
    total_reviews: number
    analyzed_reviews: number
    no_aspect_reviews: number
    total_aspects: number
  }
  sentiments: Record<Sentiment, SentimentStat>
  top_aspects: TopAspect[]
  aspect_distribution: AspectDistribution[]
  top_negative_aspects: NegativeAspect[]
  notes: string[]
}

export interface StatsResponse {
  batch_id: string
  stats: StatBlob
}

export interface ReviewsResponse {
  batch_id: string
  count: number
  reviews: ReviewResult[]
}

export interface HealthCheckpoint {
  path: string
  experiment: string
  sha256: string
  strict_load: boolean
  num_labels: number
}

export interface HealthResponse {
  status: 'ok' | 'degraded'
  model_loaded: boolean
  device?: string
  checkpoint?: HealthCheckpoint
  notes?: string[]
  error?: string
  checkpoint_path?: string
}

export interface UploadResponse {
  batch_id: string
  status: 'pending'
  parsed: ParseStat
}

export interface AnalyzeInlineResponse {
  batch_id: string
  status: 'completed'
  count: number
  inference_stats: InferStats
}

export interface AnalyzeCsvResponse {
  batch_id: string
  status: 'completed'
  count: number
}

export interface ExportResponse {
  batch_id: string
  format: 'csv'
  filename: string
  content: string
  note: string
}

/** 后端统一错误体：FastAPI {"detail": "..."} */
export interface ApiErrorBody {
  detail?: string
}

/** 前端本地任务记录（Action Tracking 为用户手动创建，非模型自动执行） */
export interface ManualAction {
  id: string
  title: string
  note?: string
  created_at: number
  status: 'open' | 'done'
}

/**
 * 前端本地批次记录（Phase 3B-1）。
 * 后端无批次列表接口，故用 localStorage 记录元数据；状态/评论数/创建时间均以
 * 后端 GET /api/jobs/{id} 的真实返回为准，文件名用前端保留的原始中文名。
 */
export interface BatchRecord {
  batch_id: string
  /** 用户上传时的原始文件名（含中文），不受后端安全文件名转换影响 */
  file_name: string
  /** 文件字节数（前端 File.size，真实值） */
  file_size: number
  /** 评论数量：优先用后端 job.total / parsed.parsed，不自行编造 */
  review_count: number | null
  /** 后端真实创建时间（Unix 秒）；未取得时为 null，前端显示占位符 */
  created_at: number | null
  /** 最近一次由后端复核的状态 */
  status: JobStatus | 'unknown'
  /** 后端返回的真实错误（失败时） */
  error: string | null
}

/** 上传—分析流程的本地阶段（不表示后端百分比进度） */
export type UploadPhase = 'idle' | 'uploading' | 'analyzing' | 'fetching' | 'done' | 'error'
