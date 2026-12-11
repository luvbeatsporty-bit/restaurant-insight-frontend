/**
 * Action Tracking 页面状态管理（Phase 3B-6）。
 *
 * 负责把纯规则与 localStorage store 连接起来：初次加载、创建、编辑、
 * 状态转换、删除、损坏数据重置与保存失败重试。
 * 保存失败时保留当前内存任务与表单内容，并明确展示失败原因，不伪装成功。
 */
import { useCallback, useRef, useState } from 'react'
import type { ActionTask, ActionTaskCreateContext, ActionTaskFormValues, ActionTaskStatus } from '../types/actionTask'
import {
  addTaskRecord, getBrowserStorage, loadActionTasks, removeTaskRecord,
  resetCorruptActionTasks, saveActionTasks, updateTaskRecord,
} from './actionTaskStore'
import type { ActionLoadStatus, ActionSaveResult, TaskStorage } from './actionTaskStore'
import type { TaskMutationResult } from './actionTaskRules'
import { changeTaskStatus, createTask, validateTaskForm } from './actionTaskRules'

export interface UseActionTasks {
  tasks: ActionTask[]
  loadStatus: ActionLoadStatus
  loadError: string | null
  corruptRaw: string | null
  invalidCount: number
  saveError: string | null
  saveNotice: string | null
  create: (values: ActionTaskFormValues, context: ActionTaskCreateContext | null) => TaskMutationResult
  edit: (taskId: string, values: ActionTaskFormValues) => TaskMutationResult
  setStatus: (taskId: string, status: ActionTaskStatus, resolution: string) => TaskMutationResult
  remove: (taskId: string) => { ok: boolean; error: string | null }
  resetCorrupt: () => void
  retrySave: () => void
  dismissNotice: () => void
  reload: () => void
}

export function useActionTasks(): UseActionTasks {
  const storageRef = useRef<TaskStorage | null>(getBrowserStorage())
  const initial = useRef(loadActionTasks(storageRef.current))

  const [tasks, setTasks] = useState<ActionTask[]>(initial.current.tasks)
  const [loadStatus, setLoadStatus] = useState<ActionLoadStatus>(initial.current.status)
  const [loadError, setLoadError] = useState<string | null>(initial.current.error)
  const [corruptRaw, setCorruptRaw] = useState<string | null>(initial.current.corruptRaw)
  const [invalidCount, setInvalidCount] = useState(initial.current.invalidCount)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveNotice, setSaveNotice] = useState<string | null>(null)

  const commit = useCallback((nextTasks: ActionTask[]): ActionSaveResult => {
    setTasks(nextTasks)
    const result = saveActionTasks(nextTasks, storageRef.current)
    if (result.ok) {
      setSaveError(null)
      setSaveNotice('任务已保存到当前浏览器。')
    } else {
      // 内存中保留最新任务供重试，但绝不标记为已保存；调用方需返回失败让表单保持打开。
      setSaveError(result.error)
      setSaveNotice(null)
    }
    return result
  }, [])

  const blockedByCorrupt = useCallback((): string | null => (
    loadStatus === 'corrupt'
      ? '本地任务数据损坏，已阻止写入。请先明确重置本地数据。'
      : null
  ), [loadStatus])

  const create = useCallback((values: ActionTaskFormValues, context: ActionTaskCreateContext | null): TaskMutationResult => {
    const blocked = blockedByCorrupt()
    if (blocked) return { ok: false, task: null, error: blocked }
    const errors = validateTaskForm(values)
    if (Object.keys(errors).length > 0) {
      return { ok: false, task: null, error: Object.values(errors)[0] ?? '表单校验失败。' }
    }
    const task = createTask(values, context)
    const saved = commit(addTaskRecord(tasks, task))
    if (!saved.ok) return { ok: false, task: null, error: saved.error }
    return { ok: true, task, error: null }
  }, [blockedByCorrupt, commit, tasks])

  const edit = useCallback((taskId: string, values: ActionTaskFormValues): TaskMutationResult => {
    const blocked = blockedByCorrupt()
    if (blocked) return { ok: false, task: null, error: blocked }
    const errors = validateTaskForm(values)
    if (Object.keys(errors).length > 0) {
      return { ok: false, task: null, error: Object.values(errors)[0] ?? '表单校验失败。' }
    }
    const result = updateTaskRecord(tasks, taskId, values)
    if (!result.ok || !result.task) return { ok: false, task: null, error: result.error }
    const saved = commit(result.tasks)
    if (!saved.ok) return { ok: false, task: null, error: saved.error }
    return { ok: true, task: result.task, error: null }
  }, [blockedByCorrupt, commit, tasks])

  const setStatus = useCallback((
    taskId: string, status: ActionTaskStatus, resolution: string,
  ): TaskMutationResult => {
    const blocked = blockedByCorrupt()
    if (blocked) return { ok: false, task: null, error: blocked }
    const current = tasks.find((item) => item.id === taskId)
    if (!current) return { ok: false, task: null, error: '任务不存在。' }
    const result = changeTaskStatus(current, status, resolution)
    if (!result.ok || !result.task) return { ok: false, task: null, error: result.error }
    const saved = commit(tasks.map((item) => (item.id === taskId ? result.task! : item)))
    if (!saved.ok) return { ok: false, task: null, error: saved.error }
    return { ok: true, task: result.task, error: null }
  }, [blockedByCorrupt, commit, tasks])

  const remove = useCallback((taskId: string): { ok: boolean; error: string | null } => {
    const blocked = blockedByCorrupt()
    if (blocked) return { ok: false, error: blocked }
    const saved = commit(removeTaskRecord(tasks, taskId))
    if (!saved.ok) return { ok: false, error: saved.error }
    return { ok: true, error: null }
  }, [blockedByCorrupt, commit, tasks])

  const resetCorrupt = useCallback(() => {
    const result = resetCorruptActionTasks(storageRef.current)
    if (!result.ok) {
      setSaveError(result.error)
      return
    }
    setTasks([])
    setCorruptRaw(null)
    setInvalidCount(0)
    setLoadStatus('empty')
    setLoadError(null)
    setSaveError(null)
    setSaveNotice('损坏的本地数据已重置，现在可以创建任务。')
  }, [])

  const retrySave = useCallback(() => {
    const result = saveActionTasks(tasks, storageRef.current)
    if (result.ok) {
      setSaveError(null)
      setSaveNotice('任务已保存到当前浏览器。')
    } else {
      setSaveError(result.error)
      setSaveNotice(null)
    }
  }, [tasks])

  const reload = useCallback(() => {
    const next = loadActionTasks(storageRef.current)
    setTasks(next.tasks)
    setLoadStatus(next.status)
    setLoadError(next.error)
    setCorruptRaw(next.corruptRaw)
    setInvalidCount(next.invalidCount)
    setSaveError(null)
    setSaveNotice(null)
  }, [])

  const dismissNotice = useCallback(() => {
    setSaveError(null)
    setSaveNotice(null)
  }, [])

  return {
    tasks, loadStatus, loadError, corruptRaw, invalidCount, saveError, saveNotice,
    create, edit, setStatus, remove, resetCorrupt, retrySave, dismissNotice, reload,
  }
}
