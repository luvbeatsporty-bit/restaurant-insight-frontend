/**
 * Action Tracking 任务类型（Phase 3B-6）。
 *
 * 所有任务内容（标题 / 问题描述 / 处理方案 / 负责人 / 优先级 / 截止日期 / 处理结果）
 * 均由餐厅人员人工填写。模型只提供问题线索（来源批次 / aspect / review_id），
 * 不生成任何处理内容，也不把任务完成解释为模型效果提升。
 * 任务状态与 Issue Alerts 的 pending/in_progress/resolved 完全独立。
 */

export type ActionTaskStatus = 'todo' | 'in_progress' | 'completed'
export type ActionTaskPriority = 'low' | 'medium' | 'high'
export type ActionTaskSourceType = 'issue_alert' | 'review' | 'aspect' | 'manual'
export type ActionDueState = 'no_due_date' | 'overdue' | 'due_soon' | 'scheduled' | 'completed'

export interface ActionTask {
  /** 系统生成的唯一任务 ID，不允许为空 */
  id: string
  /** 任务标题（人工填写，必填） */
  title: string
  /** 问题描述（人工填写，必填） */
  description: string
  /** 计划采取的处理措施（人工填写，必填） */
  actionPlan: string
  /** 负责人（人工填写，可为空） */
  assignee: string
  /** 本地日期 YYYY-MM-DD，空字符串表示未设置；不使用 UTC 换算 */
  dueDate: string
  /** 人工维护的任务状态 */
  status: ActionTaskStatus
  /** 人工设置的优先级，不依据 Negative 数量自动生成 */
  priority: ActionTaskPriority
  /** 任务来源类型 */
  sourceType: ActionTaskSourceType
  /** 来源批次 ID；手动任务可为 null */
  batchId: string | null
  /** 来源原始 aspect（精确保留，不合并大小写/同义词）；可为空 */
  sourceAspect: string | null
  /** 来源真实 review_id 列表；编辑任务不得无意清除 */
  sourceReviewIds: string[]
  /** ISO 本地时间戳，创建时生成，编辑时保留 */
  createdAt: string
  /** ISO 本地时间戳，每次保存时更新 */
  updatedAt: string
  /** 完成时的 ISO 本地时间戳；重新打开任务时清空 */
  completedAt: string | null
  /** 最终处理结果（人工填写，完成时必填） */
  resolution: string
}

/** 创建/编辑表单的可编辑字段；来源关联不允许表单覆盖 */
export interface ActionTaskFormValues {
  title: string
  description: string
  actionPlan: string
  assignee: string
  dueDate: string
  priority: ActionTaskPriority
  status: ActionTaskStatus
  resolution: string
}

/** 从分析页跳转创建任务时的 URL 上下文（不使用全局临时变量） */
export interface ActionTaskCreateContext {
  sourceType: ActionTaskSourceType
  batchId: string | null
  sourceAspect: string | null
  reviewIds: string[]
}

export const ACTION_TASK_STATUS_VALUES: ActionTaskStatus[] = ['todo', 'in_progress', 'completed']
export const ACTION_TASK_PRIORITY_VALUES: ActionTaskPriority[] = ['low', 'medium', 'high']
export const ACTION_TASK_SOURCE_VALUES: ActionTaskSourceType[] = [
  'issue_alert', 'review', 'aspect', 'manual',
]

export const ACTION_TASK_STATUS_LABEL: Record<ActionTaskStatus, string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  completed: 'Completed',
}

export const ACTION_TASK_PRIORITY_LABEL: Record<ActionTaskPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
}

export const ACTION_TASK_SOURCE_LABEL: Record<ActionTaskSourceType, string> = {
  issue_alert: 'Issue Alert',
  review: 'Review',
  aspect: 'Aspect',
  manual: 'Manual',
}

/** localStorage 版本化载荷：{version: 1, tasks: ActionTask[]} */
export interface ActionTaskStorePayload {
  version: 1
  tasks: ActionTask[]
}
