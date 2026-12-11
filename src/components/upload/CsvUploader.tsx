/**
 * 共用 CSV 上传组件（Overview / Data Management 复用）。
 * - 点击选择 + 拖拽上传
 * - 上传前文件类型/大小检查
 * - 显示文件名与大小，保留原始中文文件名
 * - 展示 idle/uploading/analyzing/fetching/done/error 状态，不伪造百分比
 */
import { useRef, useState } from 'react'
import { CheckCircle2, FileSpreadsheet, Loader2, UploadCloud, AlertCircle, X } from 'lucide-react'
import type { UploadPhase } from '../../types/api'
import { formatBytes } from '../../state/batchStore'
import { validateCsvFile } from '../../state/useUploadFlow'

interface Props {
  phase: UploadPhase
  message: string
  error: string | null
  onFile: (file: File) => void
  disabled?: boolean
}

export function CsvUploader({ phase, message, error, onFile, disabled = false }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [picked, setPicked] = useState<File | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)

  const busy = phase === 'uploading' || phase === 'analyzing' || phase === 'fetching'

  function accept(file: File | undefined) {
    if (!file) return
    const invalid = validateCsvFile(file)
    if (invalid) {
      setLocalError(invalid)
      setPicked(null)
      return
    }
    setLocalError(null)
    setPicked(file) // 原始 File.name（含中文）原样保留
    onFile(file)
  }

  return (
    <div className="upload-flow">
      <div
        className={`upload-zone card${dragging ? ' upload-zone--active' : ''}${busy ? ' upload-zone--busy' : ''}`}
        onDragOver={(e) => { e.preventDefault(); if (!busy && !disabled) setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          if (!busy && !disabled) accept(e.dataTransfer.files?.[0])
        }}
      >
        <div className="upload-zone__icon">
          {busy ? <Loader2 size={24} className="spin" strokeWidth={1.5} /> : <UploadCloud size={24} strokeWidth={1.5} />}
        </div>
        <div className="upload-zone__title">
          拖拽 CSV 文件到此处，或点击按钮上传
        </div>
        <div className="upload-zone__hint">
          支持列名：text / review / comment / content / 评论；单条评论上限 4000 字符，文件 ≤ 10 MB
        </div>
        <button
          type="button"
          className="btn btn--secondary"
          disabled={busy || disabled}
          onClick={() => inputRef.current?.click()}
        >
          选择文件
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(e) => { accept(e.target.files?.[0]); e.target.value = '' }}
        />
      </div>

      {picked && (
        <div className="picked-file card">
          <FileSpreadsheet size={18} className="picked-file__icon" />
          <div className="picked-file__body">
            <div className="picked-file__name" title={picked.name}>{picked.name}</div>
            <div className="picked-file__meta">{formatBytes(picked.size)} · 原始文件名已保留</div>
          </div>
          {!busy && (
            <button type="button" className="picked-file__clear" aria-label="清除选择" onClick={() => { setPicked(null); setLocalError(null) }}>
              <X size={15} />
            </button>
          )}
        </div>
      )}

      {localError && (
        <div className="flow-alert flow-alert--error" role="alert">
          <AlertCircle size={16} /> {localError}
        </div>
      )}

      {busy && (
        <div className="flow-alert flow-alert--busy" role="status" aria-live="polite">
          <Loader2 size={16} className="spin" /> {message}
          <span className="flow-alert__note">同步分析，无百分比进度可显示</span>
        </div>
      )}

      {phase === 'done' && (
        <div className="flow-alert flow-alert--ok" role="status">
          <CheckCircle2 size={16} /> {message}（结果来自真实模型推理）
        </div>
      )}

      {phase === 'error' && error && (
        <div className="flow-alert flow-alert--error" role="alert">
          <AlertCircle size={16} />
          <span>
            <b>分析失败：</b>{error}
            <span className="flow-alert__note">请检查文件格式/内容后重新上传，或稍后重试。</span>
          </span>
        </div>
      )}
    </div>
  )
}
