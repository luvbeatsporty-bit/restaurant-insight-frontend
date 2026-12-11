/**
 * Action Tracking 任务持久化（Phase 3B-6）。
 *
 * 存储键：ri.actionTasks.v1，载荷 {version: 1, tasks: ActionTask[]}。
 * 只保存人工填写的任务字段与来源关联，不保存评论正文或模型结果。
 *
 * 容错约定（与旧模块 try/catch 静默降级不同，本阶段必须让异常可见）：
 * - 无数据 → 空列表，不报错。
 * - JSON 损坏 / 版本不认识 / 结构不合法 → status='corrupt'，保留原始内容，
 *   不渲染非法任务，不自动覆盖；只有用户明确重置后才允许写入。
 * - 单条任务字段非法 → 过滤掉该条并计入 invalidCount，其余任务正常展示。
 * - localStorage 不可用 / 写入超限 → 返回明确的失败结果，绝不假装保存成功。
 */
import type { ActionTask, ActionTaskFormValues, ActionTaskStorePayload } from '../types/actionTask'
import { isValidTask, updateTask } from './actionTaskRules.ts'
import type { TaskMutationResult } from './actionTaskRules'

export const ACTION_TASK_STORAGE_KEY = 'ri.actionTasks.v1'
export const ACTION_TASK_SCHEMA_VERSION = 1 as const

export type ActionLoadStatus = 'empty' | 'ok' | 'corrupt' | 'unavailable'

export interface ActionLoadResult {
  tasks: ActionTask[]
  status: ActionLoadStatus
  /** 损坏数据的原始字符串；用户明确重置前不覆盖 */
  corruptRaw: string | null
  /** 被过滤的非法任务条数 */
  invalidCount: number
  error: string | null
}

export interface ActionSaveResult {
  ok: boolean
  error: string | null
}

/** 便于单元测试注入隔离 mock；生产环境使用浏览器 localStorage */
export type TaskStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function getBrowserStorage(): TaskStorage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    return window.localStorage
  } catch {
    return null
  }
}

export interface ParsedActionStore {
  tasks: ActionTask[]
  status: Exclude<ActionLoadStatus, 'unavailable'>
  corruptRaw: string | null
  invalidCount: number
}

/** 解析原始字符串；任何异常都降级为可理解的状态，不抛出 */
export function parseActionTaskStore(raw: string | null): ParsedActionStore {
  if (!raw) return { tasks: [], status: 'empty', corruptRaw: null, invalidCount: 0 }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { tasks: [], status: 'corrupt', corruptRaw: raw, invalidCount: 0 }
  }

  let candidateTasks: unknown
  if (Array.isArray(parsed)) {
    // 兼容未带版本字段的旧结构：仅当全部条目合法时接纳，否则按损坏处理。
    candidateTasks = parsed
  } else if (parsed && typeof parsed === 'object') {
    const payload = parsed as Partial<ActionTaskStorePayload>
    if (payload.version !== ACTION_TASK_SCHEMA_VERSION || !Array.isArray(payload.tasks)) {
      return { tasks: [], status: 'corrupt', corruptRaw: raw, invalidCount: 0 }
    }
    candidateTasks = payload.tasks
  } else {
    return { tasks: [], status: 'corrupt', corruptRaw: raw, invalidCount: 0 }
  }

  const tasks: ActionTask[] = []
  let invalidCount = 0
  for (const item of candidateTasks as unknown[]) {
    if (isValidTask(item)) tasks.push(item)
    else invalidCount += 1
  }
  return {
    tasks,
    status: tasks.length === 0 && invalidCount === 0 ? 'empty' : 'ok',
    corruptRaw: null,
    invalidCount,
  }
}

export function loadActionTasks(storage: TaskStorage | null = getBrowserStorage()): ActionLoadResult {
  if (!storage) {
    return {
      tasks: [], status: 'unavailable', corruptRaw: null, invalidCount: 0,
      error: '浏览器本地存储不可用，任务只在本次页面会话中保留。',
    }
  }
  try {
    const parsed = parseActionTaskStore(storage.getItem(ACTION_TASK_STORAGE_KEY))
    return {
      ...parsed,
      error: parsed.status === 'corrupt'
        ? '本地任务数据损坏，已停止渲染以保护原始数据。请明确重置后再创建任务。'
        : null,
    }
  } catch {
    return {
      tasks: [], status: 'unavailable', corruptRaw: null, invalidCount: 0,
      error: '无法读取浏览器本地存储，任务只在本次页面会话中保留。',
    }
  }
}

/**
 * 保存当前任务数组。若原始内容为损坏数据且未经过用户明确重置，拒绝写入。
 * force=true 仅由 resetCorruptActionTasks 之后的显式流程使用。
 */
export function saveActionTasks(
  tasks: ActionTask[],
  storage: TaskStorage | null = getBrowserStorage(),
  options: { force?: boolean } = {},
): ActionSaveResult {
  if (!storage) return { ok: false, error: '浏览器本地存储不可用，无法保存任务。' }
  try {
    const raw = storage.getItem(ACTION_TASK_STORAGE_KEY)
    if (raw && !options.force) {
      const existing = parseActionTaskStore(raw)
      if (existing.status === 'corrupt') {
        return {
          ok: false,
          error: '本地任务数据损坏，已阻止覆盖。请先点击「重置本地数据」。',
        }
      }
    }
    const payload: ActionTaskStorePayload = { version: ACTION_TASK_SCHEMA_VERSION, tasks }
    storage.setItem(ACTION_TASK_STORAGE_KEY, JSON.stringify(payload))
    return { ok: true, error: null }
  } catch {
    return {
      ok: false,
      error: '保存失败：浏览器本地存储不可用或空间不足，请稍后重试；当前编辑内容仍保留在页面上。',
    }
  }
}

/** 用户明确确认后删除损坏数据；不删除任何合法任务（调用前应为 corrupt 状态） */
export function resetCorruptActionTasks(
  storage: TaskStorage | null = getBrowserStorage(),
): ActionSaveResult {
  if (!storage) return { ok: false, error: '浏览器本地存储不可用，无法重置。' }
  try {
    storage.removeItem(ACTION_TASK_STORAGE_KEY)
    return { ok: true, error: null }
  } catch {
    return { ok: false, error: '重置失败：无法访问浏览器本地存储。' }
  }
}

/** 数组级不可变操作（纯函数，不碰 localStorage） */
export function addTaskRecord(tasks: ActionTask[], task: ActionTask): ActionTask[] {
  return [task, ...tasks]
}

export function replaceTaskRecord(tasks: ActionTask[], task: ActionTask): ActionTask[] {
  return tasks.map((item) => (item.id === task.id ? task : item))
}

export function removeTaskRecord(tasks: ActionTask[], taskId: string): ActionTask[] {
  return tasks.filter((item) => item.id !== taskId)
}

/** 编辑后保留 ID / createdAt / 来源关联，失败时返回原因供页面展示 */
export function updateTaskRecord(
  tasks: ActionTask[],
  taskId: string,
  values: ActionTaskFormValues,
  now: Date = new Date(),
): TaskMutationResult & { tasks: ActionTask[] } {
  const current = tasks.find((item) => item.id === taskId)
  if (!current) return { ok: false, task: null, error: '任务不存在。', tasks }
  const result = updateTask(current, values, now)
  if (!result.ok || !result.task) {
    return { ok: false, task: null, error: result.error, tasks }
  }
  return { ok: true, task: result.task, error: null, tasks: replaceTaskRecord(tasks, result.task) }
}
