/**
 * 经营分析报告聚合纯函数（Phase 3B-7）。
 *
 * 本模块不重新实现任何统计口径，而是复用已验收的纯函数：
 * - computeOverviewStats（Phase 3B-2）：评论总数、aspect 实例、四类情感与占比
 * - computeAspectAnalysis（Phase 3B-5）：Positive/Negative TOP 排序、实例数 vs 评论数去重
 * - computeIssueAlerts（Phase 3B-4）：Negative-only、≥2 条不同评论、Conflict 不触发
 * - computeActionKpis / getDueState（Phase 3B-6）：人工任务 KPI 与本地日期状态
 * - getAlertStatus（Phase 3B-4）：提醒处理状态，缺失默认 pending
 *
 * 唯一业务数据来源：GET /api/jobs/{batch_id}/result 的 results 数组（真实 E3-A 输出）；
 * 任务来自本地 ri.actionTasks.v1，提醒状态来自 ri.alertStatus.v1，均由调用方读入后传入。
 *
 * 禁止：重新推理、confidence、静态 demo、虚构评论/任务/指标、把 Conflict 并入 Negative、
 * 把任务完成解释为问题被顾客验证解决、把 Negative 占比解释为严重程度。
 */
import {
  computeOverviewStats, formatPercent,
} from './overviewStats.ts'
import {
  computeAspectAnalysis,
} from './aspectAnalysisStats.ts'
import type { AspectRow } from './aspectAnalysisStats'
import {
  computeIssueAlerts,
} from './issueAlertRules.ts'
import {
  computeActionKpis, getDueState,
} from './actionTaskRules.ts'
import type { AlertStatus, AlertStatusMap } from './alertStatusStore'
import { getAlertStatus } from './alertStatusStore.ts'
import type {
  ActionDueState, ActionTask, ActionTaskPriority, ActionTaskSourceType, ActionTaskStatus,
} from '../types/actionTask'
import type { HealthResponse, Job, ReviewResult, Sentiment, StatBlob } from '../types/api'

/** 报告登记的模型标识与冻结 checkpoint 校验值（来自 docs/frozen_assets.md 与后端 health 契约） */
export const REPORT_MODEL_NAME = 'TAG-BERT E3-A'
export const REGISTERED_CHECKPOINT_SHA =
  '953772f8dc5aa82cda3d72ba128e3ab8f8c5df5d33d890c8bcb3a2a71a91bc83'

/** 报告预览中最多展示的真实评论证据条数 */
export const REPORT_EVIDENCE_LIMIT = 5
/** 提醒概览最多展示条数 */
export const REPORT_ALERT_LIMIT = 5
/** 两组 aspect 排名各最多展示条数 */
export const REPORT_RANK_LIMIT = 10

export const SENTIMENT_LABEL: Record<Sentiment, string> = {
  positive: 'Positive',
  negative: 'Negative',
  neutral: 'Neutral',
  conflict: 'Conflict',
}

export const SENTIMENT_COLOR: Record<Sentiment, string> = {
  positive: '#16a34a',
  negative: '#dc2626',
  neutral: '#94a3b8',
  conflict: '#7c3aed',
}

export interface ReportSentimentRow {
  key: Sentiment
  label: string
  count: number
  ratio: number | null
  color: string
}

export interface ReportAspectRankRow {
  aspect: string
  /** 目标情感（Positive 或 Negative）的实例数 */
  instances: number
  /** 该 aspect 全部四类情感实例数（分母） */
  totalInstances: number
  /** 含该情感实例的不同评论数（review_id 去重） */
  reviewCount: number
  /** instances / totalInstances */
  ratio: number | null
}

export interface ReportIssueAlertRow {
  aspect: string
  status: AlertStatus
  negativeReviews: number
  negativeInstances: number
  negativeRatio: number | null
  /** 真实评论证据（原文不改写），最多 preview 条 */
  evidencePreview: Array<{ review_id: string; text: string }>
  evidenceCount: number
}

export interface ReportTaskRow {
  id: string
  title: string
  priority: ActionTaskPriority
  assignee: string
  status: ActionTaskStatus
  dueDate: string
  dueState: ActionDueState
  sourceType: ActionTaskSourceType
  sourceAspect: string | null
  /** 仅 completed 且确实填写时展示，其余为空 */
  resolution: string
}

export interface ReportActionSummary {
  total: number
  todo: number
  inProgress: number
  completed: number
  overdue: number
  dueSoon: number
  tasks: ReportTaskRow[]
}

export interface ReportEvidenceRow {
  review_id: string
  text: string
  aspect: string
  sentiment: Sentiment
}

export interface ReportMetadata {
  title: string
  batchId: string
  batchCreatedAt: string
  generatedAt: string
  totalReviews: number
  modelName: string
  checkpointSha256: string
  /** sha 来源：后端 health 实时返回 / 项目登记值（health 不可用时） */
  shaSource: 'health' | 'registered'
  notes: string[]
}

export interface RestaurantReport {
  status: 'ready' | 'empty'
  batchId: string
  summary: {
    totalReviews: number
    aspectInstances: number
    distinctAspects: number
    sentimentCounts: Record<Sentiment, number>
    sentimentRatios: Record<Sentiment, number | null>
    autoSummary: string
  }
  sentiments: ReportSentimentRow[]
  positiveTop: ReportAspectRankRow[]
  negativeTop: ReportAspectRankRow[]
  alerts: {
    total: number
    pending: number
    inProgress: number
    resolved: number
    rows: ReportIssueAlertRow[]
  }
  actions: ReportActionSummary
  evidence: ReportEvidenceRow[]
  metadata: ReportMetadata
}

export interface BuildReportInput {
  batchId: string
  results: ReviewResult[]
  stats?: StatBlob | null
  job?: Job | null
  tasks: ActionTask[]
  alertStatusMap: AlertStatusMap
  health?: HealthResponse | null
  now?: Date
  createdAtText?: string
}

function formatLocalDateTime(date: Date): string {
  try {
    return date.toLocaleString('zh-CN', { hour12: false })
  } catch {
    return date.toISOString()
  }
}

/** 批次创建时间只使用后端 Job.created_at（Unix 秒），不伪造 */
export function formatBatchCreatedAt(job: Job | null | undefined): string {
  if (!job || typeof job.created_at !== 'number' || !Number.isFinite(job.created_at)) {
    return '时间未知（后端未提供）'
  }
  const date = new Date(job.created_at * 1000)
  if (Number.isNaN(date.getTime())) return '时间未知（后端未提供）'
  return formatLocalDateTime(date)
}

function toSentimentRows(
  counts: Record<Sentiment, number>,
  ratios: Record<Sentiment, number | null>,
): ReportSentimentRow[] {
  const keys: Sentiment[] = ['positive', 'negative', 'neutral', 'conflict']
  return keys.map((key) => ({
    key,
    label: SENTIMENT_LABEL[key],
    count: counts[key],
    ratio: ratios[key],
    color: SENTIMENT_COLOR[key],
  }))
}

function toRankRows(
  rows: AspectRow[],
  sentiment: 'positive' | 'negative',
  limit: number,
): ReportAspectRankRow[] {
  return rows
    .filter((row) => row.sentiments[sentiment] > 0)
    .slice(0, Math.max(0, limit))
    .map((row) => ({
      aspect: row.aspect,
      instances: row.sentiments[sentiment],
      totalInstances: row.count,
      reviewCount: sentiment === 'negative' ? row.negativeReviewCount : row.reviewCount,
      ratio: row.ratios[sentiment],
    }))
}

function buildAutoSummary(
  totalReviews: number,
  aspectInstances: number,
  sentimentRatios: Record<Sentiment, number | null>,
): string {
  if (aspectInstances === 0) {
    return `This batch contains ${totalReviews} reviews, but no aspect-level feedback was identified.`
  }
  return `This batch contains ${totalReviews} reviews and ${aspectInstances} aspect instances. ` +
    `Positive feedback accounts for ${formatPercent(sentimentRatios.positive)} of aspect instances, ` +
    `while Negative feedback accounts for ${formatPercent(sentimentRatios.negative)}. ` +
    `The remaining feedback is Neutral or Conflict.`
}

/**
 * 从真实评论证据中挑选与 Negative TOP / Issue Alerts 相关的评论，最多 limit 条。
 * 每条证据必须能在 results 中逐字找到，且 aspect / sentiment 为该评论的真实模型输出。
 */
export function buildReviewEvidence(
  results: ReviewResult[],
  negativeTop: ReportAspectRankRow[],
  alerts: ReportIssueAlertRow[],
  limit = REPORT_EVIDENCE_LIMIT,
): ReportEvidenceRow[] {
  const byId = new Map<string, ReviewResult>()
  for (const review of results) byId.set(String(review.review_id ?? ''), review)

  const picked: ReportEvidenceRow[] = []
  const seen = new Set<string>()

  const consider = (reviewId: string, aspect: string, sentiment: Sentiment) => {
    const key = `${reviewId}\u0000${aspect}\u0000${sentiment}`
    if (seen.has(key)) return
    const review = byId.get(reviewId)
    if (!review) return
    const match = (review.aspects ?? []).find((item) =>
      String(item.aspect ?? '') === aspect && item.sentiment === sentiment,
    )
    if (!match) return
    seen.add(key)
    picked.push({
      review_id: reviewId,
      text: String(review.text ?? ''),
      aspect,
      sentiment,
    })
  }

  // Issue Alerts 优先（真实 Negative 提醒的评论证据）
  for (const alert of alerts) {
    for (const item of alert.evidencePreview) consider(item.review_id, alert.aspect, 'negative')
    if (picked.length >= limit) break
  }
  // 补足 Negative TOP 的真实评论证据
  if (picked.length < limit) {
    const aspectSet = new Set(negativeTop.map((row) => row.aspect))
    for (const review of results) {
      for (const item of review.aspects ?? []) {
        if (item.sentiment === 'negative' && aspectSet.has(String(item.aspect ?? ''))) {
          consider(String(review.review_id ?? ''), String(item.aspect ?? ''), 'negative')
          if (picked.length >= limit) break
        }
      }
      if (picked.length >= limit) break
    }
  }
  return picked.slice(0, Math.max(0, limit))
}

function buildMetadata(
  input: BuildReportInput,
  summary: RestaurantReport['summary'],
  now: Date,
): ReportMetadata {
  const healthSha = input.health?.checkpoint?.sha256
  const shaSource: 'health' | 'registered' = healthSha ? 'health' : 'registered'
  const checkpointSha256 = healthSha || REGISTERED_CHECKPOINT_SHA
  return {
    title: 'Restaurant Insight Report',
    batchId: input.batchId,
    batchCreatedAt: createdAtText(input),
    generatedAt: formatLocalDateTime(now),
    totalReviews: summary.totalReviews,
    modelName: REPORT_MODEL_NAME,
    checkpointSha256,
    shaSource,
    notes: [
      'Results come from the reviews uploaded in this batch; sentiment labels and raw aspects are model predictions/extractions, not verified facts.',
      'Issue Alerts are generated by system rules; Action Tracking records are manually maintained and independent from alert status.',
      'Conflict detection is limited and must not be used as a reliable risk indicator.',
      'The English model is primarily suited to English reviews; long reviews may be truncated at max_length=128.',
      'This report is not a statistical survey of all customers or overall business performance.',
    ],
  }
}

function createdAtText(input: BuildReportInput): string {
  return input.createdAtText ?? formatBatchCreatedAt(input.job)
}

/**
 * 组装完整报告。纯函数：不改输入、不发请求、不读 localStorage、不缓存。
 * 批次切换时调用方传入新批次数据即可完全重算，不存在旧批次残留。
 */
export function buildReportData(input: BuildReportInput): RestaurantReport {
  const results = Array.isArray(input.results) ? input.results : []
  const overview = computeOverviewStats(results, input.stats ?? null)
  const aspects = computeAspectAnalysis(results, input.stats ?? null)
  const alertSummary = computeIssueAlerts(results)
  const now = input.now ?? new Date()

  const summary = {
    totalReviews: overview.totalReviews,
    aspectInstances: overview.totalAspects,
    distinctAspects: overview.uniqueAspectCount,
    sentimentCounts: { ...overview.sentimentCounts },
    sentimentRatios: { ...overview.sentimentRatios },
    autoSummary: buildAutoSummary(
      overview.totalReviews,
      overview.totalAspects,
      overview.sentimentRatios,
    ),
  }

  const positiveTop = toRankRows(aspects.positiveRanking, 'positive', REPORT_RANK_LIMIT)
  const negativeTop = toRankRows(aspects.negativeRanking, 'negative', REPORT_RANK_LIMIT)

  const alertRows: ReportIssueAlertRow[] = alertSummary.alerts
    .slice(0, REPORT_ALERT_LIMIT)
    .map((alert) => ({
      aspect: alert.aspect,
      status: getAlertStatus(input.alertStatusMap ?? {}, input.batchId, alert.aspect),
      negativeReviews: alert.negativeReviewCount,
      negativeInstances: alert.negativeInstances,
      negativeRatio: alert.negativeRatio,
      evidencePreview: alert.evidence.slice(0, 2).map((item) => ({
        review_id: item.review_id,
        text: item.text,
      })),
      evidenceCount: alert.evidence.length,
    }))
  const statusCount = (status: AlertStatus) =>
    alertRows.filter((row) => row.status === status).length

  // 任务严格按 batchId 隔离：无 batchId 的手动任务不得混入本批次
  const batchTasks = (Array.isArray(input.tasks) ? input.tasks : [])
    .filter((task) => task.batchId === input.batchId)
  const kpis = computeActionKpis(batchTasks)
  const taskRows: ReportTaskRow[] = batchTasks
    .map((task) => ({
      id: task.id,
      title: task.title,
      priority: task.priority,
      assignee: task.assignee,
      status: task.status,
      dueDate: task.dueDate,
      dueState: getDueState(task, now),
      sourceType: task.sourceType,
      sourceAspect: task.sourceAspect,
      resolution: task.status === 'completed' && task.resolution.trim() ? task.resolution : '',
    }))
    .sort((a, b) => {
      const stateOrder: Record<string, number> = {
        overdue: 0, due_soon: 1, scheduled: 2, no_due_date: 3, completed: 4,
      }
      return (stateOrder[a.dueState] ?? 5) - (stateOrder[b.dueState] ?? 5)
    })

  const evidence = buildReviewEvidence(results, negativeTop, alertRows)

  return {
    status: aspects.isEmpty ? 'empty' : 'ready',
    batchId: input.batchId,
    summary,
    sentiments: toSentimentRows(overview.sentimentCounts, overview.sentimentRatios),
    positiveTop,
    negativeTop,
    alerts: {
      total: alertSummary.alerts.length,
      pending: statusCount('pending'),
      inProgress: statusCount('in_progress'),
      resolved: statusCount('resolved'),
      rows: alertRows,
    },
    actions: {
      total: kpis.total,
      todo: kpis.todo,
      inProgress: kpis.inProgress,
      completed: kpis.completed,
      overdue: taskRows.filter((row) => row.dueState === 'overdue').length,
      dueSoon: taskRows.filter((row) => row.dueState === 'due_soon').length,
      tasks: taskRows,
    },
    evidence,
    metadata: buildMetadata(input, summary, now),
  }
}
