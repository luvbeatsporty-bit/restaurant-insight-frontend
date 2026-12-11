/**
 * Action Tracking（Phase 3B-6）：人工任务管理与本地持久化。
 *
 * 任务内容（标题/描述/方案/负责人/优先级/截止日期/处理结果）全部人工填写。
 * 模型只提供来源线索（batch_id / 原始 aspect / review_id）；证据每次从后端
 * /api/jobs/{batch_id}/result 读取，不存在的 review_id 不展示为有效证据。
 * 任务状态与 Issue Alerts 的 pending/in_progress/resolved 完全独立，不自动同步。
 * 本地存储：ri.actionTasks.v1；不宣称云端同步、多用户协作或权限管理。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle, CalendarDays, CheckCircle2, ClipboardList, ExternalLink, Link2,
  Pencil, Plus, RotateCcw, Search, Trash2, X,
} from 'lucide-react'
import { PageHeader } from '../components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '../components/common/States'
import {
  allowedNextStatuses, clearCreateParams, collectBatchOptions, computeActionKpis,
  DEFAULT_ACTION_FILTERS, filterActionTasks, formatTaskTimestamp, getDueState,
  NO_BATCH_FILTER, parseActionCreateParams, sortActionTasks, validateTaskForm,
} from '../state/actionTaskRules'
import type { ActionSortKey, ActionTaskFilters, FormErrors } from '../state/actionTaskRules'
import { useActionTasks } from '../state/useActionTasks'
import { useReviewData } from '../state/useReviewData'
import { SENTIMENT_LABEL } from '../state/reviewFilters'
import {
  ACTION_TASK_PRIORITY_LABEL, ACTION_TASK_PRIORITY_VALUES,
  ACTION_TASK_SOURCE_LABEL, ACTION_TASK_STATUS_LABEL, ACTION_TASK_STATUS_VALUES,
} from '../types/actionTask'
import type {
  ActionTask, ActionTaskCreateContext, ActionTaskFormValues, ActionTaskStatus,
} from '../types/actionTask'

function emptyForm(): ActionTaskFormValues {
  return {
    title: '', description: '', actionPlan: '', assignee: '', dueDate: '',
    priority: 'medium', status: 'todo', resolution: '',
  }
}

function toFormValues(task: ActionTask): ActionTaskFormValues {
  return {
    title: task.title,
    description: task.description,
    actionPlan: task.actionPlan,
    assignee: task.assignee,
    dueDate: task.dueDate,
    priority: task.priority,
    status: task.status,
    resolution: task.resolution,
  }
}

interface MetricCardProps {
  label: string
  value: string | number
  accent?: boolean
}

function MetricCard({ label, value, accent = false }: MetricCardProps) {
  return (
    <div className={`metric-card card${accent ? ' metric-card--accent' : ''}`}>
      <div className="metric-card__label">{label}</div>
      <div className="metric-card__value">{value}</div>
    </div>
  )
}

export default function ActionTracking() {
  const [searchParams, setSearchParams] = useSearchParams()
  const context = useMemo(() => parseActionCreateParams(searchParams), [searchParams])
  const contextKey = context ? JSON.stringify(context) : ''
  const contextKeyRef = useRef('')

  const store = useActionTasks()
  const [filters, setFilters] = useState<ActionTaskFilters>({ ...DEFAULT_ACTION_FILTERS })
  const [sortBy, setSortBy] = useState<ActionSortKey>('updated_desc')

  const [formOpen, setFormOpen] = useState(false)
  const [formMode, setFormMode] = useState<'create' | 'edit'>('create')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<ActionTaskFormValues>(emptyForm)
  const [formContext, setFormContext] = useState<ActionTaskCreateContext | null>(null)
  const [formErrors, setFormErrors] = useState<FormErrors>({})
  const [formError, setFormError] = useState<string | null>(null)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [resolutionDraft, setResolutionDraft] = useState('')
  const [drawerError, setDrawerError] = useState<string | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const clearCreateContext = useCallback(() => {
    setSearchParams(clearCreateParams(searchParams), { replace: true })
  }, [searchParams, setSearchParams])

  const openCreate = useCallback((incoming: ActionTaskCreateContext | null) => {
    setFormMode('create')
    setEditingId(null)
    setFormContext(incoming)
    setForm(emptyForm())
    setFormErrors({})
    setFormError(null)
    setFormOpen(true)
    setSelectedId(null)
  }, [])

  // 从三个分析页跳转并携带 create=1 时自动打开表单；清理参数后不会重复打开。
  useEffect(() => {
    if (context && contextKey !== contextKeyRef.current) {
      contextKeyRef.current = contextKey
      openCreate(context)
    } else if (!context) {
      contextKeyRef.current = ''
    }
  }, [context, contextKey, openCreate])

  const kpis = useMemo(() => computeActionKpis(store.tasks), [store.tasks])
  const visibleTasks = useMemo(
    () => sortActionTasks(filterActionTasks(store.tasks, filters), sortBy),
    [store.tasks, filters, sortBy],
  )
  const batchOptions = useMemo(() => collectBatchOptions(store.tasks), [store.tasks])
  const selectedTask = store.tasks.find((task) => task.id === selectedId) ?? null
  const deleteTask = store.tasks.find((task) => task.id === deleteId) ?? null

  useEffect(() => {
    setResolutionDraft(selectedTask?.resolution ?? '')
    setDrawerError(null)
  }, [selectedTask?.id, selectedTask?.resolution])

  useEffect(() => {
    if (selectedId && !selectedTask) setSelectedId(null)
  }, [selectedId, selectedTask])

  const closeForm = useCallback(() => {
    setFormOpen(false)
    setFormErrors({})
    setFormError(null)
    if (formMode === 'create' && formContext) clearCreateContext()
    setFormContext(null)
  }, [formMode, formContext, clearCreateContext])

  function updateForm(patch: Partial<ActionTaskFormValues>) {
    setForm((current) => ({ ...current, ...patch }))
    setFormError(null)
  }

  function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const errors = validateTaskForm(form)
    setFormErrors(errors)
    if (Object.keys(errors).length > 0) {
      setFormError('请填写全部必填字段后再保存。')
      return
    }
    const result = formMode === 'create'
      ? store.create(form, formContext)
      : store.edit(editingId ?? '', form)
    if (!result.ok) {
      setFormError(result.error)
      return
    }
    closeForm()
  }

  function openEdit(task: ActionTask) {
    setFormMode('edit')
    setEditingId(task.id)
    setForm(toFormValues(task))
    setFormContext(null)
    setFormErrors({})
    setFormError(null)
    setFormOpen(true)
    if (context) clearCreateContext()
  }

  function applyStatus(next: ActionTaskStatus) {
    if (!selectedTask) return
    const result = store.setStatus(selectedTask.id, next, resolutionDraft)
    if (!result.ok) {
      setDrawerError(result.error)
      return
    }
    setDrawerError(null)
  }

  function confirmDelete() {
    if (!deleteId) return
    const result = store.remove(deleteId)
    if (!result.ok) {
      setDeleteError(result.error)
      return
    }
    setDeleteId(null)
    setSelectedId(null)
    setDeleteError(null)
  }

  function resetFilters() {
    setFilters({ ...DEFAULT_ACTION_FILTERS })
  }

  const activeFilters = filters.status !== 'all' || filters.priority !== 'all' ||
    filters.keyword.trim() !== '' || filters.batchId !== 'all'

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="ACTIONS"
        title="Action Tracking"
        description="Turn restaurant customer feedback into trackable improvement actions. 任务由餐厅管理人员人工创建与维护。"
        actions={(
          <button type="button" className="btn btn--primary" onClick={() => openCreate(null)}>
            <Plus size={15} /> Create Task
          </button>
        )}
      />

      <div className="notice card">
        <b>Local storage notice：</b>Tasks are stored locally in this browser.
        刷新或关闭浏览器后任务仍在本机；不保证跨浏览器、跨设备同步。清理浏览器数据可能丢失任务。
        本页不提供云端同步、员工账号权限或多人协作。
      </div>

      {store.loadStatus === 'corrupt' && (
        <section className="card section-card">
          <ErrorState
            title="本地任务数据损坏"
            description={store.loadError ?? '已停止渲染非法数据，原始内容未被覆盖。'}
            action={(
              <button type="button" className="btn btn--primary" onClick={store.resetCorrupt}>
                <RotateCcw size={14} /> 重置本地数据
              </button>
            )}
          />
        </section>
      )}

      {store.saveError && (
        <div className="notice notice--warn card" role="alert">
          <div>{store.saveError}</div>
          <button type="button" className="btn btn--secondary" onClick={store.retrySave}>
            <RotateCcw size={13} /> 重试保存
          </button>
        </div>
      )}
      {store.saveNotice && !store.saveError && (
        <div className="notice card" role="status">{store.saveNotice}</div>
      )}
      {store.invalidCount > 0 && (
        <div className="notice notice--warn card" role="status">
          已跳过 {store.invalidCount} 条字段非法的本地任务记录，其余任务正常展示；原始存储内容未被自动覆盖。
        </div>
      )}
      {store.loadStatus === 'unavailable' && (
        <div className="notice notice--warn card" role="status">
          {store.loadError} 任务仅保留在本次页面会话中。
        </div>
      )}

      <section className="metric-grid" aria-label="任务概览">
        <MetricCard label="Total Tasks" value={kpis.total} accent />
        <MetricCard label="To Do" value={kpis.todo} />
        <MetricCard label="In Progress" value={kpis.inProgress} />
        <MetricCard label="Completed" value={kpis.completed} />
      </section>

      <section className="card section-card">
        <div className="section-card__head">
          <div>
            <h2 className="section-card__title">任务列表</h2>
          </div>
          <button type="button" className="btn btn--secondary" onClick={resetFilters} disabled={!activeFilters}>
            <X size={14} /> 清除筛选
          </button>
        </div>
        <div className="action-filter-grid">
          <label className="action-filter-field">
            <span>关键词搜索</span>
            <div className="action-search-input">
              <Search size={15} />
              <input
                type="search"
                value={filters.keyword}
                placeholder="Title / Description / Plan / Assignee / Aspect"
                onChange={(event) => setFilters((current) => ({ ...current, keyword: event.target.value }))}
              />
            </div>
          </label>
          <label className="action-filter-field">
            <span>Status</span>
            <select
              value={filters.status}
              onChange={(event) => setFilters((current) => ({
                ...current, status: event.target.value as ActionTaskFilters['status'],
              }))}
            >
              <option value="all">All</option>
              {ACTION_TASK_STATUS_VALUES.map((value) => (
                <option key={value} value={value}>{ACTION_TASK_STATUS_LABEL[value]}</option>
              ))}
            </select>
          </label>
          <label className="action-filter-field">
            <span>Priority</span>
            <select
              value={filters.priority}
              onChange={(event) => setFilters((current) => ({
                ...current, priority: event.target.value as ActionTaskFilters['priority'],
              }))}
            >
              <option value="all">All</option>
              {ACTION_TASK_PRIORITY_VALUES.map((value) => (
                <option key={value} value={value}>{ACTION_TASK_PRIORITY_LABEL[value]}</option>
              ))}
            </select>
          </label>
          <label className="action-filter-field">
            <span>Batch Filter</span>
            <select
              value={filters.batchId}
              onChange={(event) => setFilters((current) => ({
                ...current, batchId: event.target.value,
              }))}
            >
              <option value="all">All Batches</option>
              {batchOptions.map((batchId) => (
                <option key={batchId} value={batchId}>{batchId}</option>
              ))}
              <option value={NO_BATCH_FILTER}>Manual / No Batch</option>
            </select>
          </label>
          <label className="action-filter-field">
            <span>Sort</span>
            <select value={sortBy} onChange={(event) => setSortBy(event.target.value as ActionSortKey)}>
              <option value="updated_desc">最近更新</option>
              <option value="created_desc">创建时间</option>
              <option value="due_asc">截止日期（无日期在后）</option>
            </select>
          </label>
        </div>

        {store.tasks.length === 0 ? (
          <EmptyState
            title="No actions yet"
            description="可以从 Issue Alerts、Review Explorer 或 Aspect Analysis 创建任务，也可以直接手动创建第一个任务。"
            action={(
              <button type="button" className="btn btn--primary" onClick={() => openCreate(null)}>
                <Plus size={14} /> Create First Task
              </button>
            )}
          />
        ) : visibleTasks.length === 0 ? (
          <EmptyState
            title="没有符合当前条件的任务"
            description="清除搜索或筛选即可恢复；任务本身没有被删除。"
            action={<button type="button" className="btn btn--secondary" onClick={resetFilters}>清除筛选</button>}
          />
        ) : (
          <>
            <div className="action-list-summary">
              显示 {visibleTasks.length} / {store.tasks.length} 条任务
            </div>
            <div className="task-list">
              {visibleTasks.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  onOpen={() => setSelectedId(task.id)}
                  onEdit={() => openEdit(task)}
                  onDelete={() => { setDeleteId(task.id); setDeleteError(null) }}
                />
              ))}
            </div>
          </>
        )}
      </section>


      {formOpen && (
        <TaskFormModal
          mode={formMode}
          values={form}
          errors={formErrors}
          generalError={formError}
          context={formContext}
          onChange={updateForm}
          onSubmit={submitForm}
          onClose={closeForm}
        />
      )}

      {selectedTask && (
        <TaskDetailDrawer
          task={selectedTask}
          resolutionDraft={resolutionDraft}
          error={drawerError}
          onResolutionChange={setResolutionDraft}
          onApplyStatus={applyStatus}
          onEdit={() => openEdit(selectedTask)}
          onDelete={() => { setDeleteId(selectedTask.id); setDeleteError(null) }}
          onClose={() => setSelectedId(null)}
        />
      )}

      {deleteTask && (
        <div className="modal-backdrop" role="presentation">
          <div className="modal card modal--confirm" role="dialog" aria-modal="true" aria-label="确认删除任务">
            <div className="modal__head">
              <h2 className="modal__title"><AlertTriangle size={16} /> 删除任务确认</h2>
              <button type="button" className="icon-btn" onClick={() => setDeleteId(null)} aria-label="关闭">
                <X size={16} />
              </button>
            </div>
            <div className="modal__body">
              <p>确认删除任务「<b>{deleteTask.title}</b>」？删除后无法恢复。</p>
              {deleteError && <div className="form-error" role="alert">{deleteError}</div>}
            </div>
            <div className="modal__foot">
              <button type="button" className="btn btn--secondary" onClick={() => setDeleteId(null)}>取消</button>
              <button type="button" className="btn btn--danger" onClick={confirmDelete}>
                <Trash2 size={14} /> 确认删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

interface TaskRowProps {
  task: ActionTask
  onOpen: () => void
  onEdit: () => void
  onDelete: () => void
}

function TaskRow({ task, onOpen, onEdit, onDelete }: TaskRowProps) {
  const dueState = getDueState(task)
  const dueLabel = task.dueDate || 'No due date'
  return (
    <article
      className="task-row"
      data-task-id={task.id}
      data-task-status={task.status}
      data-task-priority={task.priority}
      onClick={onOpen}
    >
      <div className="task-row__main">
        <div className="task-row__title">{task.title}</div>
        <div className="task-row__meta">
          <span>Source: {ACTION_TASK_SOURCE_LABEL[task.sourceType]}</span>
          <span>Aspect: {task.sourceAspect || '—'}</span>
          <span>Assignee: {task.assignee || 'Unassigned'}</span>
          <span>Updated: {formatTaskTimestamp(task.updatedAt)}</span>
        </div>
      </div>
      <div className="task-row__tags">
        <span className={`task-chip task-chip--${task.status}`}>{ACTION_TASK_STATUS_LABEL[task.status]}</span>
        <span className={`task-chip task-chip--priority-${task.priority}`}>
          {ACTION_TASK_PRIORITY_LABEL[task.priority]}
        </span>
        <span className={`task-chip task-chip--due-${dueState}`}>
          <CalendarDays size={11} /> {dueLabel}
          {dueState === 'overdue' ? ' · Overdue' : dueState === 'due_soon' ? ' · Due Soon' : ''}
        </span>
      </div>
      <div className="task-row__actions">
        <button
          type="button"
          className="btn btn--ghost"
          onClick={(event) => { event.stopPropagation(); onEdit() }}
          aria-label={`编辑任务 ${task.title}`}
        >
          <Pencil size={14} /> Edit
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--danger-ghost"
          onClick={(event) => { event.stopPropagation(); onDelete() }}
          aria-label={`删除任务 ${task.title}`}
        >
          <Trash2 size={14} />
        </button>
      </div>
    </article>
  )
}

interface TaskFormModalProps {
  mode: 'create' | 'edit'
  values: ActionTaskFormValues
  errors: FormErrors
  generalError: string | null
  context: ActionTaskCreateContext | null
  onChange: (patch: Partial<ActionTaskFormValues>) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onClose: () => void
}

function TaskFormModal({
  mode, values, errors, generalError, context, onChange, onSubmit, onClose,
}: TaskFormModalProps) {
  return (
    <div className="modal-backdrop" role="presentation">
      <div className="modal card" role="dialog" aria-modal="true" aria-label={mode === 'create' ? '创建任务' : '编辑任务'}>
        <div className="modal__head">
          <h2 className="modal__title">
            <ClipboardList size={16} /> {mode === 'create' ? 'Create Task' : 'Edit Task'}
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭表单">
            <X size={16} />
          </button>
        </div>
        <form onSubmit={onSubmit} noValidate>
          <div className="modal__body">
            {context && (
              <div className="task-source-box">
                <div className="task-source-box__title"><Link2 size={13} /> 已关联的真实来源</div>
                <div className="task-source-box__row">
                  <span className="chip">Source: {ACTION_TASK_SOURCE_LABEL[context.sourceType]}</span>
                  {context.batchId && <span className="chip">batch_id: {context.batchId}</span>}
                  {context.sourceAspect && <span className="chip">Aspect: {context.sourceAspect}</span>}
                  {context.reviewIds.map((id) => <span key={id} className="chip">review_id: {id}</span>)}
                </div>
              </div>
            )}

            <div className="form-grid">
              <label className="form-field form-field--full">
                <span>Task Title <b>*</b></span>
                <input
                  value={values.title}
                  onChange={(event) => onChange({ title: event.target.value })}
                  placeholder="例如：改善上菜速度"
                  aria-label="Task Title"
                />
                {errors.title && <small className="form-error">{errors.title}</small>}
              </label>

              <label className="form-field form-field--full">
                <span>Problem Description <b>*</b></span>
                <textarea
                  rows={3}
                  value={values.description}
                  onChange={(event) => onChange({ description: event.target.value })}
                  placeholder="描述餐厅顾客反馈的问题；可引用真实评论线索，但不要编造内容。"
                  aria-label="Problem Description"
                />
                {errors.description && <small className="form-error">{errors.description}</small>}
              </label>

              <label className="form-field form-field--full">
                <span>Action Plan <b>*</b></span>
                <textarea
                  rows={3}
                  value={values.actionPlan}
                  onChange={(event) => onChange({ actionPlan: event.target.value })}
                  placeholder="由餐厅人员填写准备采取的处理措施。"
                  aria-label="Action Plan"
                />
                {errors.actionPlan && <small className="form-error">{errors.actionPlan}</small>}
              </label>

              <label className="form-field">
                <span>Assignee</span>
                <input
                  value={values.assignee}
                  onChange={(event) => onChange({ assignee: event.target.value })}
                  placeholder="负责人（人工输入）"
                  aria-label="Assignee"
                />
              </label>

              <label className="form-field">
                <span>Due Date</span>
                <input
                  type="date"
                  value={values.dueDate}
                  onChange={(event) => onChange({ dueDate: event.target.value })}
                  aria-label="Due Date"
                />
                {errors.dueDate && <small className="form-error">{errors.dueDate}</small>}
              </label>

              <label className="form-field">
                <span>Priority</span>
                <select
                  value={values.priority}
                  onChange={(event) => onChange({
                    priority: event.target.value as ActionTaskFormValues['priority'],
                  })}
                  aria-label="Priority"
                >
                  {ACTION_TASK_PRIORITY_VALUES.map((value) => (
                    <option key={value} value={value}>{ACTION_TASK_PRIORITY_LABEL[value]}</option>
                  ))}
                </select>
              </label>

              <label className="form-field">
                <span>Status</span>
                {mode === 'create' ? (
                  <>
                    <select value="todo" disabled aria-label="Status">
                      <option value="todo">To Do</option>
                    </select>
                  </>
                ) : (
                  <select
                    value={values.status}
                    onChange={(event) => onChange({
                      status: event.target.value as ActionTaskStatus,
                    })}
                    aria-label="Status"
                  >
                    {ACTION_TASK_STATUS_VALUES.map((value) => (
                      <option key={value} value={value}>{ACTION_TASK_STATUS_LABEL[value]}</option>
                    ))}
                  </select>
                )}
              </label>

              {values.status === 'completed' && mode === 'edit' && (
                <label className="form-field form-field--full">
                  <span>Resolution <b>*</b></span>
                  <textarea
                    rows={3}
                    value={values.resolution}
                    onChange={(event) => onChange({ resolution: event.target.value })}
                    placeholder="最终采取了什么措施、问题是否改善、是否仍需跟进。"
                    aria-label="Resolution"
                  />
                  {errors.resolution && <small className="form-error">{errors.resolution}</small>}
                </label>
              )}
            </div>

            {generalError && <div className="form-error form-error--banner" role="alert">{generalError}</div>}
          </div>
          <div className="modal__foot">
            <button type="button" className="btn btn--secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn--primary">Save Task</button>
          </div>
        </form>
      </div>
    </div>
  )
}

interface TaskDetailDrawerProps {
  task: ActionTask
  resolutionDraft: string
  error: string | null
  onResolutionChange: (value: string) => void
  onApplyStatus: (status: ActionTaskStatus) => void
  onEdit: () => void
  onDelete: () => void
  onClose: () => void
}

function TaskDetailDrawer({
  task, resolutionDraft, error, onResolutionChange, onApplyStatus, onEdit, onDelete, onClose,
}: TaskDetailDrawerProps) {
  const allowed = allowedNextStatuses(task.status)
  return (
    <div className="drawer-backdrop" role="presentation" onClick={onClose}>
      <aside
        className="drawer card"
        role="dialog"
        aria-modal="true"
        aria-label="任务详情"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="drawer__head">
          <div>
            <div className="drawer__eyebrow">TASK DETAIL</div>
            <h2 className="drawer__title">{task.title}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭详情">
            <X size={16} />
          </button>
        </div>

        <div className="drawer__body">
          <div className="drawer__chips">
            <span className={`task-chip task-chip--${task.status}`}>{ACTION_TASK_STATUS_LABEL[task.status]}</span>
            <span className={`task-chip task-chip--priority-${task.priority}`}>
              {ACTION_TASK_PRIORITY_LABEL[task.priority]}
            </span>
            <span className="chip">{ACTION_TASK_SOURCE_LABEL[task.sourceType]}</span>
          </div>

          <section className="drawer-section">
            <h3 className="drawer-section__title">基础信息</h3>
            <div className="kv-list">
              <div className="kv-row"><span>Task ID</span><b><code>{task.id}</code></b></div>
              <div className="kv-row"><span>Status</span><b>{ACTION_TASK_STATUS_LABEL[task.status]}</b></div>
              <div className="kv-row"><span>Priority</span><b>{ACTION_TASK_PRIORITY_LABEL[task.priority]}</b></div>
              <div className="kv-row"><span>Assignee</span><b>{task.assignee || 'Unassigned'}</b></div>
              <div className="kv-row"><span>Due Date</span><b>{task.dueDate || 'No due date'}</b></div>
              <div className="kv-row"><span>Created At</span><b>{formatTaskTimestamp(task.createdAt)}</b></div>
              <div className="kv-row"><span>Updated At</span><b>{formatTaskTimestamp(task.updatedAt)}</b></div>
              <div className="kv-row"><span>Completed At</span><b>{formatTaskTimestamp(task.completedAt)}</b></div>
            </div>
          </section>

          <section className="drawer-section">
            <h3 className="drawer-section__title">问题描述</h3>
            <p className="drawer-text">{task.description}</p>
          </section>

          <section className="drawer-section">
            <h3 className="drawer-section__title">处理方案</h3>
            <p className="drawer-text">{task.actionPlan}</p>
          </section>

          <section className="drawer-section">
            <h3 className="drawer-section__title">来源信息</h3>
            <div className="kv-list">
              <div className="kv-row"><span>Source Type</span><b>{ACTION_TASK_SOURCE_LABEL[task.sourceType]}</b></div>
              <div className="kv-row"><span>Batch ID</span><b>{task.batchId ? <code>{task.batchId}</code> : '—'}</b></div>
              <div className="kv-row"><span>Source Aspect</span><b>{task.sourceAspect || '—'}</b></div>
              <div className="kv-row">
                <span>Related Review IDs</span>
                <b>{task.sourceReviewIds.length > 0 ? task.sourceReviewIds.join(', ') : '—'}</b>
              </div>
            </div>
          </section>

          <section className="drawer-section">
            <h3 className="drawer-section__title">原始评论证据</h3>
            <TaskEvidence task={task} />
          </section>

          <section className="drawer-section">
            <h3 className="drawer-section__title">任务完成与处理结果</h3>
            <label className="form-field">
              <span>Resolution</span>
              <textarea
                rows={3}
                value={resolutionDraft}
                onChange={(event) => onResolutionChange(event.target.value)}
                placeholder="由人工填写最终措施与后续跟进说明。"
                aria-label="Resolution"
              />
            </label>
            <label className="form-field">
              <span>Change Status</span>
              <select
                value={task.status}
                onChange={(event) => onApplyStatus(event.target.value as ActionTaskStatus)}
                aria-label="Change Status"
              >
                {ACTION_TASK_STATUS_VALUES.map((value) => (
                  <option key={value} value={value} disabled={!allowed.includes(value)}>
                    {ACTION_TASK_STATUS_LABEL[value]}
                  </option>
                ))}
              </select>
              <small>完成时必须先填写 Resolution；重新打开任务会清空 completedAt，但保留 Resolution 草稿。</small>
            </label>
            {error && <div className="form-error form-error--banner" role="alert">{error}</div>}
            {task.status === 'completed' && (
              <div className="drawer-complete-note">
                <CheckCircle2 size={14} /> 当前任务已由人工标记为 Completed
              </div>
            )}
          </section>
        </div>

        <div className="drawer__foot">
          <button type="button" className="btn btn--secondary" onClick={onEdit}>
            <Pencil size={14} /> Edit Task
          </button>
          <button type="button" className="btn btn--ghost btn--danger-ghost" onClick={onDelete}>
            <Trash2 size={14} /> Delete Task
          </button>
        </div>
      </aside>
    </div>
  )
}

/** 证据只从真实批次结果读取；不存在的 review_id / aspect 不展示为有效证据 */
function TaskEvidence({ task }: { task: ActionTask }) {
  if (!task.batchId) {
    return <div className="batch-hint">No linked review evidence.</div>
  }
  return <TaskEvidenceFromBatch task={task} batchId={task.batchId} />
}

function TaskEvidenceFromBatch({ task, batchId }: { task: ActionTask; batchId: string }) {
  const data = useReviewData(batchId)

  if (data.loading) {
    return <LoadingState title="正在读取来源评论" description="证据来自后端真实批次结果，不使用本地缓存正文。" />
  }
  if (data.error || !data.result) {
    return <div className="notice notice--warn card">Source review is currently unavailable.</div>
  }
  if (task.sourceReviewIds.length === 0) {
    return <div className="batch-hint">No linked review evidence.</div>
  }

  const results = data.result.results
  return (
    <div className="task-evidence">
      {task.sourceReviewIds.map((reviewId) => {
        const review = results.find((item) => item.review_id === reviewId)
        if (!review) {
          return (
            <div key={reviewId} className="notice notice--warn card">
              Linked review is unavailable.
            </div>
          )
        }
        const aspectMatches = task.sourceAspect
          ? review.aspects.filter((item) => item.aspect === task.sourceAspect)
          : []
        return (
          <div key={reviewId} className="evidence-card">
            <div className="evidence-card__head">
              <code>{review.review_id}</code>
              <span className="chip">batch_id: {batchId}</span>
            </div>
            <p className="evidence-card__text">{review.text}</p>
            <div className="evidence-card__aspects">
              {review.aspects.length === 0 ? (
                <span className="text-muted">该评论没有抽取到 aspect。</span>
              ) : (
                review.aspects.map((item, index) => (
                  <span
                    key={`${item.aspect}-${item.start_offset}-${index}`}
                    className={`aspect-tag aspect-tag--${item.sentiment}`}
                  >
                    {item.aspect} · {SENTIMENT_LABEL[item.sentiment] ?? item.sentiment}
                  </span>
                ))
              )}
            </div>
            {task.sourceAspect && aspectMatches.length === 0 && (
              <div className="batch-hint">
                来源 aspect「{task.sourceAspect}」在该评论中不存在；未替换为其他 aspect。
              </div>
            )}
          </div>
        )
      })}
      <Link className="text-link" to={`/reviews?batch_id=${encodeURIComponent(batchId)}`}>
        在 Review Explorer 中查看全部评论 <ExternalLink size={13} />
      </Link>
    </div>
  )
}
