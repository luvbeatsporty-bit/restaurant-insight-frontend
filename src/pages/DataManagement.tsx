/**
 * Data Management（Phase 3B-9）。
 * 数据入口与批次管理中心：CSV 预览/上传、分析状态、批次历史、批次详情与本地记录管理。
 * 所有状态与数量来自后端真实接口；localStorage 只保存批次元数据与当前选择。
 * 不提供服务端删除——后端没有批次删除、批次列表或原始 CSV 下载 API。
 */
import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle, ArrowRight, CheckCircle2, ChevronRight, FileSpreadsheet, Loader2, RefreshCw,
  Trash2, UploadCloud, X,
} from 'lucide-react'
import { PageHeader } from '../components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '../components/common/States'
import { CsvUploadReview, type CsvSelection } from '../components/upload/CsvUploadReview'
import { endpoints, toErrorMessage } from '../api'
import { useApp } from '../state/AppContext'
import { formatBytes, formatCreatedAt, loadBatches, STATUS_LABEL } from '../state/batchStore'
import {
  classifyResultAvailability, computeBatchDetailCounts, extractResultReviews,
} from '../state/batchManagement'
import { useBatchManagement } from '../state/useBatchManagement'
import { useBatchDetails } from '../state/useBatchDetails'
import { useUploadFlow } from '../state/useUploadFlow'
import { buildTemplateCsv } from '../state/csvPreview'
import {
  canStartUpload, currentStage, describeUploadFailure, STAGE_INDEX, STAGE_STEPS,
} from '../state/dataUploadStages'
import type { BatchRecord } from '../types/api'

function statusChip(batch: BatchRecord, unavailableIds: string[], missingIds: string[]) {
  if (unavailableIds.includes(batch.batch_id)) {
    return { label: 'Unavailable', tone: 'unavailable', note: `上次可靠状态：${STATUS_LABEL[batch.status] ?? batch.status}` }
  }
  if (missingIds.includes(batch.batch_id)) {
    return { label: 'Missing', tone: 'unavailable', note: `本地记录存在，但后端返回 batch_id 不存在；上次状态：${STATUS_LABEL[batch.status] ?? batch.status}` }
  }
  return { label: STATUS_LABEL[batch.status] ?? batch.status, tone: batch.status, note: '' }
}

const MODULE_LINKS = [
  { label: 'Overview', to: '/' },
  { label: 'Aspect Analysis', to: '/aspects' },
  { label: 'Review Explorer', to: '/reviews' },
  { label: 'Issue Alerts', to: '/alerts' },
  { label: 'Customer Insights', to: '/customers' },
  { label: 'Reports', to: '/reports' },
  { label: 'Action Tracking', to: '/actions' },
]

export default function DataManagement() {
  const { health, healthLoading, healthError, refreshHealth, showToast } = useApp()
  const batch = useBatchManagement()
  const { state: uploadState, run, reset } = useUploadFlow(
    useCallback(() => { void batch.refresh() }, [batch.refresh]),
  )
  const [selection, setSelection] = useState<CsvSelection | null>(null)
  const [uploadedAt, setUploadedAt] = useState<number | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const details = useBatchDetails(detailId)
  const [pendingRemove, setPendingRemove] = useState<BatchRecord | null>(null)
  const [startError, setStartError] = useState<string | null>(null)
  const [startingId, setStartingId] = useState<string | null>(null)

  const modelReady = health?.status === 'ok' && health.model_loaded
  const uploadBusy = uploadState.phase === 'uploading' || uploadState.phase === 'analyzing' || uploadState.phase === 'fetching'
  const stage = currentStage(uploadState.phase, Boolean(uploadState.batchId), Boolean(selection))
  const stageIndex = STAGE_INDEX[stage]
  const uploadAllowed = canStartUpload(Boolean(selection?.check.ok), uploadBusy, modelReady)
  const detailBatch = batch.batches.find((item) => item.batch_id === detailId) ?? null
  const doneBatchId = uploadState.phase === 'done' ? uploadState.batchId : null
  const detailCounts = useMemo(
    () => computeBatchDetailCounts(extractResultReviews(details.result)),
    [details.result],
  )
  // 上传完成卡片展示后端真实返回的数量：评论数 = results.length，方面实例数 = Σ aspects.length。
  const uploadCounts = useMemo(() => {
    const rows = uploadState.result?.results ?? []
    return {
      reviews: rows.length,
      aspects: rows.reduce((sum, row) => sum + (row.aspects?.length ?? 0), 0),
    }
  }, [uploadState.result])
  const resultAvailability = classifyResultAvailability(
    details.job?.status ?? detailBatch?.status ?? null,
    details.result !== null,
    details.resultError,
  )

  const handleUpload = useCallback(async () => {
    if (!selection || !uploadAllowed) return
    setUploadedAt(null)
    const id = await run(selection.file)
    if (id) {
      batch.setCurrentBatch(id)
      const record = loadBatches().find((item) => item.batch_id === id)
      setUploadedAt(record?.created_at ?? null)
      showToast(`批次 ${id} 分析完成`)
      await batch.refresh()
    }
  }, [selection, uploadAllowed, run, batch, showToast])

  function handleNewFile() {
    reset()
    setUploadedAt(null)
    setStartError(null)
  }

  function downloadTemplate() {
    const blob = new Blob([buildTemplateCsv()], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'restaurant_insight_review_template.csv'
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  async function handleStartAnalysis(batchId: string) {
    setStartingId(batchId)
    setStartError(null)
    try {
      await endpoints.analyzeCsv(batchId)
      showToast(`批次 ${batchId} 分析完成`)
      await batch.refresh()
      details.reload()
    } catch (error) {
      setStartError(`启动分析失败：${toErrorMessage(error)}`)
    } finally {
      setStartingId(null)
    }
  }

  function handleRemove() {
    if (!pendingRemove) return
    const result = batch.removeLocalBatch(pendingRemove.batch_id)
    if (detailId === pendingRemove.batch_id) setDetailId(null)
    if (result.ok) showToast(`已从本地历史移除 ${pendingRemove.batch_id}；服务器数据未删除`)
    setPendingRemove(null)
  }

  function openDetails(record: BatchRecord) {
    setStartError(null)
    setDetailId(record.batch_id)
  }

  return (
    <div className="page-stack data-management">
      <PageHeader
        eyebrow="DATA"
        title="Data Management"
        description="Upload your restaurant reviews in CSV format to analyze customer feedback, discover recurring issues, and understand your restaurant's customer experience."
      />

      {(!health && !healthLoading) || healthError ? (
        <div className="flow-alert flow-alert--error" role="alert">
          <AlertCircle size={16} />
          <span>
            后端暂时不可用，已保留批次最后一次可靠状态，未将其判定为 Failed。
            <button
              type="button"
              className="dm-inline-btn"
              onClick={() => { void refreshHealth(); void batch.refresh() }}
            >
              <RefreshCw size={13} /> Retry
            </button>
          </span>
        </div>
      ) : null}

      {batch.corruptRaw !== null || batch.invalidCount > 0 ? (
        <div className="flow-alert flow-alert--error" role="alert">
          <AlertCircle size={16} />
          <span>
            本地批次记录损坏或包含 {batch.invalidCount} 条无效记录；原始内容已保留，未自动覆盖。
            <button type="button" className="dm-inline-btn" onClick={() => {
              const result = batch.resetCorruptLocalData()
              if (result.ok) showToast('本地批次记录已重置；后端数据未受影响')
            }}>
              <Trash2 size={13} /> 重置本地批次记录
            </button>
          </span>
        </div>
      ) : null}

      {!batch.storageAvailable && (
        <div className="flow-alert flow-alert--warn" role="status">
          <AlertCircle size={16} /> 浏览器存储不可用：批次元数据仅在当前页面内存中生效，刷新后可能丢失。
        </div>
      )}
      {batch.saveError && (
        <div className="flow-alert flow-alert--error" role="alert">
          <AlertCircle size={16} />
          <span>{batch.saveError}
            <button type="button" className="dm-inline-btn" onClick={() => batch.retrySave()}>
              <RefreshCw size={13} /> Retry save
            </button>
          </span>
        </div>
      )}

      <section className="card section-card">
        <div className="section-card__head">
          <div>
            <h2 className="section-card__title">Upload Reviews</h2>
            <p className="section-card__desc">选择或拖拽 CSV → 前端预览与检查 → 点击 Upload CSV 启动真实模型分析。</p>
          </div>
          <span className="chip">{modelReady ? '模型已就绪' : '模型未连接'}</span>
        </div>

        <CsvUploadReview
          selection={selection}
          onSelectionChange={(next) => { setSelection(next); handleNewFile() }}
          disabled={!modelReady}
          busy={uploadBusy}
        />

        <div className="dm-steps" aria-label="上传与分析状态">
          {STAGE_STEPS.map((step, index) => {
            const active = stageIndex === index
            const done = stageIndex > index
            return (
              <div key={step.key} className={`dm-step${active ? ' dm-step--active' : ''}${done ? ' dm-step--done' : ''}`}>
                {done ? <CheckCircle2 size={14} /> : active ? <Loader2 size={14} className={uploadBusy ? 'spin' : ''} /> : <UploadCloud size={14} />}
                <span>{step.label}</span>
              </div>
            )
          })}
        </div>

        <div className="dm-upload-actions">
          <button
            type="button"
            className="btn btn--primary"
            disabled={!uploadAllowed}
            onClick={() => { void handleUpload() }}
          >
            {uploadBusy ? <Loader2 size={15} className="spin" /> : <UploadCloud size={15} />}
            {uploadState.phase === 'uploading'
              ? '上传中…'
              : uploadState.phase === 'analyzing' || uploadState.phase === 'fetching'
                ? '分析中…'
                : 'Upload CSV'}
          </button>
          {selection && !uploadBusy && (
            <button type="button" className="btn btn--secondary" onClick={() => {
              setSelection(null); reset(); setUploadedAt(null)
            }}>
              重新选择文件
            </button>
          )}
        </div>

        {uploadBusy && (
          <div className="flow-alert flow-alert--busy" role="status">
            <Loader2 size={16} className="spin" />
            <span>{uploadState.message}</span>
          </div>
        )}

        {uploadState.phase === 'error' && uploadState.error && (
          <div className="flow-alert flow-alert--error" role="alert">
            <AlertCircle size={16} />
            <span>
              {describeUploadFailure(stage, uploadState.error, uploadState.batchId)}
              {uploadState.batchId && <span className="flow-alert__note">已成功上传的批次 ID：{uploadState.batchId}，批次记录已保留，可在下方 Batch History 中重试。</span>}
            </span>
          </div>
        )}

        {doneBatchId && (
          <section className="upload-summary" role="status" aria-label="分析完成摘要">
            <div className="upload-summary__hero">
              <div className="upload-summary__badge"><CheckCircle2 size={22} /></div>
              <div className="upload-summary__intro">
                <h3 className="upload-summary__title">分析已完成</h3>
                <p className="upload-summary__subtitle">
                  评论已上传，模型分析已完成。以下是本次分析的真实结果，可继续查看完整报告。
                </p>
              </div>
            </div>

            <div className="upload-summary__stats">
              <div className="upload-summary__stat">
                <span className="upload-summary__stat-value">{uploadCounts.reviews.toLocaleString('en-US')}</span>
                <span className="upload-summary__stat-label">已分析评论</span>
                <span className="upload-summary__stat-unit">条评论</span>
              </div>
              <div className="upload-summary__stat">
                <span className="upload-summary__stat-value">{uploadCounts.aspects.toLocaleString('en-US')}</span>
                <span className="upload-summary__stat-label">识别出的方面实例</span>
                <span className="upload-summary__stat-unit">个方面</span>
              </div>
            </div>

            <div className="upload-summary__actions">
              <Link
                className="btn btn--primary"
                to={`/?batch_id=${encodeURIComponent(doneBatchId)}`}
                onClick={() => batch.setCurrentBatch(doneBatchId)}
              >
                查看经营概览 <ArrowRight size={15} />
              </Link>
              <Link
                className="btn btn--secondary"
                to={`/reviews?batch_id=${encodeURIComponent(doneBatchId)}`}
                onClick={() => batch.setCurrentBatch(doneBatchId)}
              >
                查看评论明细 <ArrowRight size={15} />
              </Link>
            </div>

            <div className="upload-summary__meta">
              <span>Batch ID：<code>{doneBatchId}</code></span>
              <span>创建时间：{formatCreatedAt(uploadedAt)}</span>
              <span className="status-chip status-chip--completed">Completed</span>
            </div>
          </section>
        )}

        {!modelReady && !healthLoading && (
          <div className="flow-alert flow-alert--error" role="alert">
            模型未连接，无法启动分析。请先确认后端 FastAPI 已在 8000 端口运行。
          </div>
        )}
      </section>

      <section className="card section-card">
        <div className="section-card__head"><h2 className="section-card__title">Upload Guidelines</h2></div>
        <div className="dm-guidelines">
          <div className="dm-guideline">
            <h3>Supported Format</h3>
            <ul>
              <li>CSV 文件，英文顾客评论优先；一条评论对应一行。</li>
              <li>必须有评论文本列：<code>text / review / comment / content / review_text / body / 评论 / 文本</code>。</li>
              <li>可选 ID 列：<code>review_id / id / reviewid / 评论id / 编号</code>；缺省时后端按行号生成。</li>
              <li>编码优先 UTF-8 / UTF-8 BOM；后端不支持手动列映射，页面只展示识别结果。</li>
            </ul>
          </div>
          <div className="dm-guideline">
            <h3>Data Requirements</h3>
            <ul>
              <li>每条评论建议使用完整文本，不要把多条评论拼在同一个单元格里。</li>
              <li>不要上传空文件、只有表头的文件或 Excel 原生文件（先导出为 CSV）。</li>
              <li>不建议混合中文和英文评论；当前模型主要适用于英文。</li>
              <li>上传前去除姓名、电话、邮箱、订单号等不必要的个人信息。</li>
            </ul>
          </div>
          <div className="dm-guideline">
            <h3>Current System Limits</h3>
            <ul>
              <li>文件最大 10 MB；最多 20,000 行；单条评论最多 4,000 字符。</li>
            </ul>
          </div>
          <div className="dm-guideline">
            <h3>Example CSV</h3>
            <pre className="dm-code">review_id,text{'\n'}R001,"The food was delicious and the service was friendly."{'\n'}R002,"The restaurant was nice but the waiting time was too long."</pre>
            <button type="button" className="btn btn--secondary" onClick={downloadTemplate}>下载 CSV 模板</button>
          </div>
        </div>
      </section>

      <section className="card section-card">
        <div className="section-card__head">
          <div>
            <h2 className="section-card__title">Batch History</h2>
          </div>
          <button type="button" className="btn btn--secondary" disabled={batch.refreshing} onClick={() => { void batch.refresh() }}>
            <RefreshCw size={14} className={batch.refreshing ? 'spin' : ''} /> Refresh status
          </button>
        </div>

        {batch.batches.length === 0 ? (
          <EmptyState
            title="暂无批次记录"
            description="上传评论 CSV 后，批次元数据会记录在当前浏览器；后端状态每次重新读取。"
          />
        ) : (
          <div className="dm-table-wrap">
            <table className="dm-table dm-batch-table">
              <thead>
                <tr>
                  <th>文件名</th><th>Batch ID</th><th>状态</th><th>评论数</th><th>创建时间</th><th>当前</th><th />
                </tr>
              </thead>
              <tbody>
                {batch.batches.map((record) => {
                  const chip = statusChip(record, batch.unavailableIds, batch.missingIds)
                  const isCurrent = batch.currentBatchId === record.batch_id
                  return (
                    <tr key={record.batch_id}>
                      <td>
                        <div className="dm-file-cell">
                          <FileSpreadsheet size={15} />
                          <span title={record.file_name}>{record.file_name}</span>
                          <small>{formatBytes(record.file_size)}</small>
                        </div>
                      </td>
                      <td><code className="batch-code">{record.batch_id}</code></td>
                      <td>
                        <span className={`status-chip status-chip--${chip.tone}`}>{chip.label}</span>
                        {chip.note && <small className="dm-note">{chip.note}</small>}
                        {record.error && <small className="dm-note dm-note--error">{record.error}</small>}
                      </td>
                      <td>{record.review_count === null ? '—' : record.review_count.toLocaleString('en-US')}</td>
                      <td>{formatCreatedAt(record.created_at)}</td>
                      <td>{isCurrent ? <span className="chip">当前批次</span> : '—'}</td>
                      <td>
                        <div className="dm-row-actions">
                          <button type="button" className="dm-link" onClick={() => openDetails(record)}>详情</button>
                          <button
                            type="button"
                            className="dm-link"
                            disabled={isCurrent}
                            onClick={() => {
                              const result = batch.setCurrentBatch(record.batch_id)
                              if (result.ok) showToast(`当前批次已切换为 ${record.batch_id}`)
                            }}
                          >
                            设为当前
                          </button>
                          <button type="button" className="dm-link dm-link--danger" onClick={() => setPendingRemove(record)}>移除记录</button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {batch.lastSyncAt && (
          <div className="dm-hint">
            上次同步：{new Date(batch.lastSyncAt).toLocaleString('zh-CN', { hour12: false })}
          </div>
        )}
      </section>

      {detailId && (
        <section className="card section-card dm-detail" aria-label="批次详情">
          <div className="section-card__head">
            <div>
              <h2 className="section-card__title">Batch Details</h2>
              <p className="section-card__desc">{detailBatch?.file_name ?? '批次元数据不可用'} · {detailId}</p>
            </div>
            <button type="button" className="picked-file__clear" aria-label="关闭详情" onClick={() => setDetailId(null)}>
              <X size={16} />
            </button>
          </div>

          {details.phase === 'loading' ? (
            <LoadingState title="正在读取批次真实信息" />
          ) : details.phase === 'error' ? (
            <ErrorState title="批次信息读取失败" description={details.error ?? undefined} onRetry={details.reload} />
          ) : details.job ? (
            <>
              <div className="dm-kv dm-kv--grid">
                <span>Batch ID</span><code>{details.job.batch_id}</code>
                <span>原始文件名</span><b>{detailBatch?.file_name ?? '—'}</b>
                <span>创建时间</span><b>{formatCreatedAt(details.job.created_at)}</b>
                <span>当前状态</span><span className={`status-chip status-chip--${details.job.status}`}>{STATUS_LABEL[details.job.status] ?? details.job.status}</span>
                <span>后端 total</span><b>{details.job.total ?? '—'}</b>
                <span>分析开始 / 完成</span><b>{formatCreatedAt(details.job.started_at)} / {formatCreatedAt(details.job.completed_at)}</b>
              </div>
              {details.job.error && (
                <div className="flow-alert flow-alert--error" role="alert"><AlertCircle size={16} /> 后端失败原因：{details.job.error}</div>
              )}

              {resultAvailability === 'ready' ? (
                <div className="dm-detail__counts">
                  <div><span>全部评论（results.length）</span><b>{detailCounts.totalReviews}</b></div>
                  <div><span>有 aspect 的评论</span><b>{detailCounts.withAspectReviews}</b></div>
                  <div><span>无 aspect 的评论</span><b>{detailCounts.withoutAspectReviews}</b></div>
                  <div><span>Aspect 实例数</span><b>{detailCounts.aspectInstances}</b></div>
                </div>
              ) : (
                <div className="flow-alert flow-alert--warn" role="status">
                  <AlertCircle size={16} />
                  结果不可用（{resultAvailability}）：{details.resultError ?? '批次尚未完成，不显示统计数量；不使用 analyzed_reviews 冒充全部评论数。'}
                </div>
              )}

              {details.job.status === 'pending' && details.job.source === 'csv' && (
                <div className="dm-detail__start">
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={startingId === detailId}
                    onClick={() => { void handleStartAnalysis(detailId) }}
                  >
                    {startingId === detailId ? <Loader2 size={14} className="spin" /> : <UploadCloud size={14} />}
                    Start Analysis
                  </button>
                  <span className="dm-hint">后端为同步分析；仅对 pending 的 CSV 批次启动一次，重复启动会被后端拒绝。</span>
                </div>
              )}
              {startError && <div className="flow-alert flow-alert--error" role="alert"><AlertCircle size={16} /> {startError}</div>}

              {details.job.status === 'completed' ? (
                <div className="dm-detail__links">
                  <div>
                    {MODULE_LINKS.map((item) => {
                      const href = `${item.to}?batch_id=${encodeURIComponent(detailId)}`
                      return (
                        <Link key={item.label} className="dm-link" to={href} onClick={() => batch.setCurrentBatch(detailId)}>
                          {item.label} <ChevronRight size={13} />
                        </Link>
                      )
                    })}
                  </div>
                </div>
              ) : (
                <div className="dm-hint">该批次尚未完成分析，不提供正式分析报告入口；可在上方查看状态与错误信息。</div>
              )}
            </>
          ) : (
            <div className="dm-hint">批次元数据不可用。</div>
          )}
        </section>
      )}

      {pendingRemove && (
        <div className="dm-modal-backdrop" role="presentation" onClick={() => setPendingRemove(null)}>
          <div className="dm-modal card" role="dialog" aria-modal="true" aria-label="确认移除本地批次记录" onClick={(event) => event.stopPropagation()}>
            <h3>Remove from Local History</h3>
            <p>即将从<b>当前浏览器</b>的 <code>ri.batches.v1</code> 中移除批次 <code>{pendingRemove.batch_id}</code> 的元数据。</p>
            <ul>
              <li>不会删除后端 <code>data/uploads/</code> 中的原始 CSV。</li>
              <li>不会删除后端 <code>data/results/</code> 中的模型分析结果。</li>
              <li>不会删除 Action Tracking 任务或 Issue Alerts 人工状态。</li>
              <li>不会同步移除其他设备或其他浏览器中的记录。</li>
            </ul>
            {batch.currentBatchId === pendingRemove.batch_id && (
              <p className="dm-modal__warn">该批次是当前批次，移除后将自动切换到剩余的最近批次；若无剩余批次则清空当前批次。</p>
            )}
            <div className="dm-modal__actions">
              <button type="button" className="btn btn--secondary" onClick={() => setPendingRemove(null)}>取消</button>
              <button type="button" className="btn btn--danger" onClick={handleRemove}>
                <Trash2 size={14} /> Remove from Local History
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
