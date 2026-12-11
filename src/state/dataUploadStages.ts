/**
 * Data Management 上传流程阶段纯函数（Phase 3B-9）。
 * 只映射已有 useUploadFlow 的真实 phase，不新增请求、不伪造百分比进度。
 */

export type UploadStage = 'idle' | 'ready' | 'uploading' | 'uploaded' | 'analyzing' | 'completed' | 'upload_failed' | 'analysis_failed'

export const STAGE_STEPS: Array<{ key: UploadStage; label: string }> = [
  { key: 'ready', label: '1 · Select & check' },
  { key: 'uploaded', label: '2 · Uploaded' },
  { key: 'analyzing', label: '3 · Analyzing' },
  { key: 'completed', label: '4 · Completed' },
]

export const STAGE_INDEX: Record<UploadStage, number> = {
  idle: -1, ready: 0, uploading: 1, uploaded: 1, analyzing: 2,
  completed: 3, upload_failed: 1, analysis_failed: 2,
}

export function currentStage(phase: string, hasBatchId: boolean, hasSelection: boolean): UploadStage {
  if (phase === 'uploading') return 'uploading'
  if (phase === 'analyzing' || phase === 'fetching') return 'analyzing'
  if (phase === 'done') return 'completed'
  if (phase === 'error') return hasBatchId ? 'analysis_failed' : 'upload_failed'
  return hasBatchId ? 'uploaded' : hasSelection ? 'ready' : 'idle'
}

/** 上传按钮门禁：预览有阻断错误 / 忙 / 模型不可用都不允许提交，防止重复提交。 */
export function canStartUpload(selectionOk: boolean, busy: boolean, modelReady: boolean): boolean {
  return selectionOk && !busy && modelReady
}

/** 失败文案按“上传失败”与“分析失败”区分，不把网络错误说成模型分析失败。 */
export function describeUploadFailure(stage: UploadStage, error: string, batchId: string | null): string {
  if (stage === 'analysis_failed') {
    return `上传成功（batch_id=${batchId ?? '未知'}），但分析失败：${error}`
  }
  if (stage === 'upload_failed') return `上传失败：${error}`
  return error
}
