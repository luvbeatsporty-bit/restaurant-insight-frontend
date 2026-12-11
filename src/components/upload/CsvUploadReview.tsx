/**
 * Data Management 专用上传选择器（Phase 3B-9）。
 * 与共用 CsvUploader 的区别：本组件先读取并预览 CSV，再由用户点击 Upload CSV
 * 才真正上传；共用上传器保持原样，避免影响已验收的 Overview 上传入口。
 * 预览不启动推理、不改写原始文件、不写 localStorage。
 */
import { useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, FileSpreadsheet, Loader2, UploadCloud, X } from 'lucide-react'
import type { CsvFileCheck } from '../../state/csvPreview'
import { checkCsvFile, checkCsvFileMeta, decodeCsvBytes } from '../../state/csvPreview'
import { formatBytes } from '../../state/batchStore'

export interface CsvSelection {
  file: File
  check: CsvFileCheck
  encoding: 'utf-8' | 'utf-8-sig'
}

interface Props {
  selection: CsvSelection | null
  onSelectionChange: (selection: CsvSelection | null) => void
  disabled?: boolean
  busy?: boolean
}

export function CsvUploadReview({ selection, onSelectionChange, disabled = false, busy = false }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [reading, setReading] = useState(false)
  const [readError, setReadError] = useState<string | null>(null)

  async function accept(file: File | undefined) {
    if (!file || busy || disabled) return
    setReadError(null)
    onSelectionChange(null)
    const metaIssues = checkCsvFileMeta(file)
    const blocking = metaIssues.filter((item) => item.level === 'error')
    if (blocking.length > 0) {
      setReadError(blocking.map((item) => item.message).join('；'))
      return
    }
    setReading(true)
    try {
      const decoded = decodeCsvBytes(await file.arrayBuffer())
      if (decoded.error) {
        setReadError(decoded.error)
        return
      }
      const check = checkCsvFile(file, decoded.text)
      onSelectionChange({ file, check, encoding: decoded.encoding })
    } catch (error) {
      setReadError(`无法读取文件：${(error as Error).message || '未知错误'}`)
    } finally {
      setReading(false)
    }
  }

  const preview = selection?.check.preview ?? null
  const errors = selection?.check.issues.filter((item) => item.level === 'error') ?? []
  const warnings = selection?.check.issues.filter((item) => item.level === 'warning') ?? []

  return (
    <div className="upload-flow">
      <div
        className={`upload-zone card${dragging ? ' upload-zone--active' : ''}${busy || reading ? ' upload-zone--busy' : ''}`}
        onDragOver={(event) => { event.preventDefault(); if (!busy && !disabled && !reading) setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          if (!busy && !disabled && !reading) void accept(event.dataTransfer.files?.[0])
        }}
      >
        <div className="upload-zone__icon">
          {reading ? <Loader2 size={24} className="spin" strokeWidth={1.5} /> : <UploadCloud size={24} strokeWidth={1.5} />}
        </div>
        <div className="upload-zone__title">{reading ? '正在读取 CSV 预览…' : '拖拽 CSV 文件到此处，或点击选择文件'}</div>
        <div className="upload-zone__hint">仅 .csv · UTF-8 / UTF-8 BOM · 最多 10 MB / 20,000 行 · 单条评论 ≤ 4,000 字符</div>
        <button
          type="button"
          className="btn btn--secondary"
          disabled={busy || disabled || reading}
          onClick={() => inputRef.current?.click()}
        >
          选择文件
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(event) => { void accept(event.target.files?.[0]); event.target.value = '' }}
        />
      </div>

      {readError && (
        <div className="flow-alert flow-alert--error" role="alert">
          <AlertCircle size={16} /> {readError}
        </div>
      )}

      {selection && (
        <>
          <div className="picked-file card">
            <FileSpreadsheet size={18} className="picked-file__icon" />
            <div className="picked-file__body">
              <div className="picked-file__name" title={selection.file.name}>{selection.file.name}</div>
              <div className="picked-file__meta">
                {formatBytes(selection.file.size)} · 编码 {selection.encoding === 'utf-8-sig' ? 'UTF-8 BOM' : 'UTF-8'} · 原始文件名已保留
              </div>
            </div>
            {!busy && (
              <button
                type="button"
                className="picked-file__clear"
                aria-label="移除文件"
                onClick={() => { onSelectionChange(null); setReadError(null) }}
              >
                <X size={15} />
              </button>
            )}
          </div>

          {errors.length > 0 && (
            <div className="flow-alert flow-alert--error" role="alert">
              <AlertCircle size={16} />
              <span>
                <b>上传前检查未通过：</b>
                {errors.map((item) => item.message).join('；')}
                <span className="flow-alert__note">修正后请重新选择文件；后端仍会做最终校验。</span>
              </span>
            </div>
          )}
          {warnings.length > 0 && (
            <div className="flow-alert flow-alert--warn" role="status">
              <AlertCircle size={16} />
              <span>
                <b>请确认：</b>{warnings.map((item) => item.message).join('；')}
              </span>
            </div>
          )}

          {preview && (
            <div className="dm-preview card">
              <div className="dm-preview__head">
                <div>
                  <h3 className="dm-preview__title">CSV 预览（前端预估，最终以服务端解析结果为准）</h3>
                  <p className="dm-preview__sub">
                    数据行 {preview.rowCount.toLocaleString('en-US')} · 识别文本列 <code>{preview.textColumn ?? '—'}</code>
                    {' '}· 识别 ID 列 <code>{preview.idColumn ?? '—'}</code>
                    {' '}· 空评论 {preview.emptyReviewCount} · 超长评论 {preview.longReviewCount} · 重复文本 {preview.duplicateTextCount}
                  </p>
                </div>
                <span className="chip">{selection.check.ok ? '检查通过' : '存在阻断问题'}</span>
              </div>
              <div className="dm-preview__headers">
                <span>表头字段</span>
                <div>{preview.header.map((name, index) => <code key={`${name}-${index}`}>{name || '(空列名)'}</code>)}</div>
              </div>
              {preview.previewRows.length > 0 ? (
                <div className="dm-table-wrap">
                  <table className="dm-table">
                    <thead><tr><th>预览 ID</th><th>评论文本（前 5 行，原文展示）</th></tr></thead>
                    <tbody>
                      {preview.previewRows.map((row, index) => (
                        <tr key={`${row.reviewId}-${index}`}>
                          <td><code>{row.reviewId}</code></td>
                          <td>{row.text ? row.text : <span className="dm-muted">（空评论，后端会跳过）</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="dm-muted">文件中没有可预览的数据行。</div>
              )}
              <div className="dm-preview__foot">
                {selection.check.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                预览只用于确认数据，不会启动模型推理，也不会把预览数据保存为分析结果。
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
