/**
 * Action Tracking 纯函数规则（Phase 3B-6）。
 *
 * 只处理人工任务对象，不读 localStorage、不发请求、不修改输入数组。
 * 任务内容全部由餐厅人员填写；本文件仅负责类型校验、KPI、筛选、排序、
 * 表单校验、状态转换与来源上下文的 URL 编解码。
 * 不根据 Negative 数量自动生成 priority，不自动编造负责人/方案/处理结果。
 */
import {
  ACTION_TASK_PRIORITY_VALUES, ACTION_TASK_SOURCE_VALUES, ACTION_TASK_STATUS_VALUES,
} from '../types/actionTask.ts'
import type {
  ActionDueState, ActionTask, ActionTaskCreateContext, ActionTaskFormValues,
  ActionTaskPriority, ActionTaskSourceType, ActionTaskStatus,
} from '../types/actionTask'

/** 批次筛选中代表「无批次 / 手动任务」的哨兵值 */
export const NO_BATCH_FILTER = '__no_batch__'

export interface ActionKpis {
  total: number
  todo: number
  inProgress: number
  completed: number
}

export interface ActionTaskFilters {
  status: ActionTaskStatus | 'all'
  priority: ActionTaskPriority | 'all'
  /** 大小写不敏感，匹配 title/description/actionPlan/assignee/sourceAspect */
  keyword: string
  /** 'all' | NO_BATCH_FILTER | 具体 batch_id */
  batchId: string
}

export type ActionSortKey = 'updated_desc' | 'created_desc' | 'due_asc'

export interface FormErrors {
  title?: string
  description?: string
  actionPlan?: string
  dueDate?: string
  resolution?: string
}

export interface TaskMutationResult {
  ok: boolean
  task: ActionTask | null
  error: string | null
}

export const DEFAULT_ACTION_FILTERS: ActionTaskFilters = {
  status: 'all',
  priority: 'all',
  keyword: '',
  batchId: 'all',
}

/** 本地时间戳：Date 对象由调用方给出，输出 ISO 字符串供展示时按本地时区恢复 */
export function nowIso(now: Date = new Date()): string {
  return now.toISOString()
}

/** 唯一 ID：优先使用 crypto.randomUUID，降级时用时间戳 + 随机数 */
export function createTaskId(now: Date = new Date()): string {
  const cryptoRef = globalThis.crypto as Crypto | undefined
  if (cryptoRef && typeof cryptoRef.randomUUID === 'function') {
    return `task_${cryptoRef.randomUUID()}`
  }
  const rand = Math.random().toString(36).slice(2, 10)
  return `task_${now.getTime().toString(36)}_${rand}`
}

export function isValidTaskId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(value)
}

/** 截止日期只允许本地日历日期 YYYY-MM-DD，不接受 UTC 时间戳或非法日期 */
export function isValidDueDate(value: unknown): value is string {
  if (value === '') return true
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !Number.isNaN(Date.parse(value))
}

function includesValue(values: string[], value: unknown): boolean {
  return typeof value === 'string' && values.includes(value)
}

/** 严格校验单条任务；非法数据不得进入页面渲染 */
export function isValidTask(value: unknown): value is ActionTask {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const task = value as Record<string, unknown>
  return isValidTaskId(task.id) &&
    typeof task.title === 'string' && task.title.trim().length > 0 &&
    typeof task.description === 'string' && task.description.trim().length > 0 &&
    typeof task.actionPlan === 'string' && task.actionPlan.trim().length > 0 &&
    typeof task.assignee === 'string' &&
    isValidDueDate(task.dueDate) &&
    includesValue(ACTION_TASK_STATUS_VALUES, task.status) &&
    includesValue(ACTION_TASK_PRIORITY_VALUES, task.priority) &&
    includesValue(ACTION_TASK_SOURCE_VALUES, task.sourceType) &&
    (task.batchId === null || typeof task.batchId === 'string') &&
    (task.sourceAspect === null || typeof task.sourceAspect === 'string') &&
    Array.isArray(task.sourceReviewIds) &&
    task.sourceReviewIds.every((id) => typeof id === 'string') &&
    isIsoTimestamp(task.createdAt) &&
    isIsoTimestamp(task.updatedAt) &&
    (task.completedAt === null || isIsoTimestamp(task.completedAt)) &&
    typeof task.resolution === 'string' &&
    !(task.status === 'completed' && task.resolution.trim().length === 0)
}

/** 表单必填校验；Priority 默认 medium，这里只校验已选值合法性 */
export function validateTaskForm(values: ActionTaskFormValues): FormErrors {
  const errors: FormErrors = {}
  if (!values.title || values.title.trim().length === 0) errors.title = 'Task title is required.'
  if (!values.description || values.description.trim().length === 0) {
    errors.description = 'Problem description is required.'
  }
  if (!values.actionPlan || values.actionPlan.trim().length === 0) {
    errors.actionPlan = 'Action plan is required.'
  }
  if (!isValidDueDate(values.dueDate)) errors.dueDate = 'Use a valid local date (YYYY-MM-DD).'
  if (values.status === 'completed' && (!values.resolution || values.resolution.trim().length === 0)) {
    errors.resolution = 'Resolution is required when completing a task.'
  }
  return errors
}

export function hasFormErrors(errors: FormErrors): boolean {
  return Object.keys(errors).length > 0
}

/** 创建任务：状态固定 todo，Resolution 为空；来源上下文原样保留 */
export function createTask(
  values: ActionTaskFormValues,
  context: ActionTaskCreateContext | null,
  now: Date = new Date(),
): ActionTask {
  const timestamp = nowIso(now)
  return {
    id: createTaskId(now),
    title: values.title.trim(),
    description: values.description.trim(),
    actionPlan: values.actionPlan.trim(),
    assignee: values.assignee.trim(),
    dueDate: isValidDueDate(values.dueDate) ? values.dueDate : '',
    status: 'todo',
    priority: includesValue(ACTION_TASK_PRIORITY_VALUES, values.priority) ? values.priority : 'medium',
    sourceType: context?.sourceType ?? 'manual',
    batchId: context?.batchId ?? null,
    sourceAspect: context?.sourceAspect ?? null,
    sourceReviewIds: context ? [...context.reviewIds] : [],
    createdAt: timestamp,
    updatedAt: timestamp,
    completedAt: null,
    resolution: '',
  }
}

/** 允许的状态转换（与业务规则一致，不额外放开） */
export function canTransition(from: ActionTaskStatus, to: ActionTaskStatus): boolean {
  if (from === to) return true
  if (from === 'todo') return to === 'in_progress' || to === 'completed'
  if (from === 'in_progress') return to === 'completed'
  return to === 'todo' || to === 'in_progress' // completed → todo / in_progress
}

export function allowedNextStatuses(current: ActionTaskStatus): ActionTaskStatus[] {
  return ACTION_TASK_STATUS_VALUES.filter((status) => canTransition(current, status))
}

/**
 * 编辑任务：保留 ID / createdAt / 来源关联；状态变更必须通过转换与 Resolution 校验。
 * 重新打开已完成任务时清空 completedAt，Resolution 作为历史草稿保留但不再计入 Completed。
 */
export function updateTask(
  task: ActionTask,
  values: ActionTaskFormValues,
  now: Date = new Date(),
): TaskMutationResult {
  if (!canTransition(task.status, values.status)) {
    return {
      ok: false,
      task: null,
      error: `Cannot change status from ${task.status} to ${values.status}.`,
    }
  }
  if (values.status === 'completed' && (!values.resolution || values.resolution.trim().length === 0)) {
    return {
      ok: false,
      task: null,
      error: 'Resolution is required when completing a task.',
    }
  }
  const timestamp = nowIso(now)
  const completedAt = values.status === 'completed'
    ? (task.status === 'completed' ? task.completedAt ?? timestamp : timestamp)
    : null
  return {
    ok: true,
    error: null,
    task: {
      ...task,
      title: values.title.trim(),
      description: values.description.trim(),
      actionPlan: values.actionPlan.trim(),
      assignee: values.assignee.trim(),
      dueDate: isValidDueDate(values.dueDate) ? values.dueDate : '',
      priority: includesValue(ACTION_TASK_PRIORITY_VALUES, values.priority) ? values.priority : 'medium',
      status: values.status,
      resolution: values.resolution.trim(),
      updatedAt: timestamp,
      completedAt,
    },
  }
}

/** 仅修改状态：复用编辑规则，避免两套完成校验口径 */
export function changeTaskStatus(
  task: ActionTask,
  nextStatus: ActionTaskStatus,
  resolution: string,
  now: Date = new Date(),
): TaskMutationResult {
  return updateTask(task, {
    title: task.title,
    description: task.description,
    actionPlan: task.actionPlan,
    assignee: task.assignee,
    dueDate: task.dueDate,
    priority: task.priority,
    status: nextStatus,
    resolution,
  }, now)
}

/** KPI：全部来自真实保存的任务数组，空数组返回全 0 */
export function computeActionKpis(tasks: ActionTask[]): ActionKpis {
  const rows = Array.isArray(tasks) ? tasks : []
  return {
    total: rows.length,
    todo: rows.filter((task) => task.status === 'todo').length,
    inProgress: rows.filter((task) => task.status === 'in_progress').length,
    completed: rows.filter((task) => task.status === 'completed').length,
  }
}

function searchableText(task: ActionTask): string {
  return [
    task.title, task.description, task.actionPlan, task.assignee, task.sourceAspect ?? '',
  ].join('\n').toLowerCase()
}

/** 多条件组合筛选；不修改原数组 */
export function filterActionTasks(tasks: ActionTask[], filters: ActionTaskFilters): ActionTask[] {
  const rows = Array.isArray(tasks) ? tasks : []
  const keyword = (filters.keyword ?? '').trim().toLowerCase()
  return rows.filter((task) => {
    if (filters.status !== 'all' && task.status !== filters.status) return false
    if (filters.priority !== 'all' && task.priority !== filters.priority) return false
    if (filters.batchId !== 'all') {
      const taskBatch = task.batchId && task.batchId.length > 0 ? task.batchId : NO_BATCH_FILTER
      if (taskBatch !== filters.batchId) return false
    }
    if (keyword && !searchableText(task).includes(keyword)) return false
    return true
  })
}

/** 稳定排序：不修改输入；截止日期升序时无日期任务排在最后 */
export function sortActionTasks(tasks: ActionTask[], sortBy: ActionSortKey): ActionTask[] {
  const rows = Array.isArray(tasks) ? tasks : []
  return [...rows].sort((left, right) => {
    let primary = 0
    if (sortBy === 'updated_desc') {
      primary = Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
    } else if (sortBy === 'created_desc') {
      primary = Date.parse(right.createdAt) - Date.parse(left.createdAt)
    } else {
      const leftDue = left.dueDate || '9999-12-31'
      const rightDue = right.dueDate || '9999-12-31'
      primary = leftDue.localeCompare(rightDue)
    }
    return primary ||
      Date.parse(right.updatedAt) - Date.parse(left.updatedAt) ||
      left.id.localeCompare(right.id)
  })
}

/** 本地日期差：Overdue / Due Soon 是日期提醒，不是模型严重程度，也不改变 priority */
export function getDueState(task: ActionTask, now: Date = new Date()): ActionDueState {
  if (!task.dueDate || !isValidDueDate(task.dueDate)) return 'no_due_date'
  if (task.status === 'completed') return 'completed'
  const [year, month, day] = task.dueDate.split('-').map(Number)
  const due = new Date(year, month - 1, day)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const diffDays = Math.round((due.getTime() - today.getTime()) / 86_400_000)
  if (diffDays < 0) return 'overdue'
  if (diffDays <= 3) return 'due_soon'
  return 'scheduled'
}

/** 批次筛选项：来自真实任务，不因当前选中批次变化而自动增删任务 */
export function collectBatchOptions(tasks: ActionTask[]): string[] {
  const ids = new Set<string>()
  for (const task of tasks) {
    if (task.batchId) ids.add(task.batchId)
  }
  return [...ids].sort((a, b) => a.localeCompare(b))
}

/** 读取 /actions?create=1&source=... 的创建上下文；URLSearchParams 已处理编码 */
export function parseActionCreateParams(params: URLSearchParams): ActionTaskCreateContext | null {
  if (params.get('create') !== '1') return null
  const rawSource = params.get('source') ?? 'manual'
  const sourceType: ActionTaskSourceType = includesValue(ACTION_TASK_SOURCE_VALUES, rawSource)
    ? rawSource as ActionTaskSourceType
    : 'manual'
  const batchId = params.get('batch_id')?.trim() || null
  const rawAspect = params.get('aspect')
  const sourceAspect = rawAspect && rawAspect.length > 0 ? rawAspect : null
  const reviewIds = params.getAll('review_id').filter((id) => id.length > 0)
  return { sourceType, batchId, sourceAspect, reviewIds }
}

/** 供三个来源页生成跳转 URL；所有动态参数均由 URLSearchParams 编码 */
export function buildActionCreateUrl(context: ActionTaskCreateContext): string {
  const params = new URLSearchParams()
  params.set('create', '1')
  params.set('source', context.sourceType)
  if (context.batchId) params.set('batch_id', context.batchId)
  if (context.sourceAspect) params.set('aspect', context.sourceAspect)
  for (const reviewId of context.reviewIds) {
    if (reviewId) params.append('review_id', reviewId)
  }
  return `/actions?${params.toString()}`
}

/** 去掉 create 临时参数，保留其他查询参数（刷新后不再重复打开表单） */
export function clearCreateParams(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params)
  next.delete('create')
  next.delete('source')
  next.delete('review_id')
  return next
}

/** 日期展示：截止日期直接显示本地 YYYY-MM-DD；时间戳按本地时区格式化 */
export function formatTaskTimestamp(iso: string | null): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return '—'
  try {
    return new Date(iso).toLocaleString('zh-CN', { hour12: false })
  } catch {
    return '—'
  }
}
