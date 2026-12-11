/**
 * 批次结果查看面板（Phase 3B-1）：点击批次后从 GET /api/jobs/{id}/result
 * 获取真实结构化结果并轻量展示。本阶段不做完整 Review Explorer，仅呈现真实 aspect/sentiment。
 * 不显示 confidence（模型无此输出）；Conflict 仅如实展示，不作预警。
 */
import { useEffect, useState } from 'react'
import { X, AlertCircle } from 'lucide-react'
import { endpoints, toErrorMessage } from '../../api'
import type { BatchRecord, JobResult } from '../../types/api'
import { LoadingState, ErrorState } from '../common/States'
import { formatCreatedAt } from '../../state/batchStore'

const SENTIMENT_LABEL: Record<string, string> = {
  positive: '正面', negative: '负面', neutral: '中性', conflict: '冲突',
}

interface Props {
  batch: BatchRecord
  onClose: () => void
}

export function BatchResultPanel({ batch, onClose }: Props) {
  const [result, setResult] = useState<JobResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)
    endpoints.getJobResult(batch.batch_id)
      .then((r) => { if (alive) setResult(r) })
      .catch((e) => { if (alive) setError(toErrorMessage(e)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [batch.batch_id])

  return (
    <div className="result-panel card" role="dialog" aria-label="批次分析结果">
      <div className="result-panel__head">
        <div>
          <h2 className="section-card__title">批次分析结果</h2>
          <p className="section-card__desc">
            {batch.file_name} · {batch.batch_id} · {formatCreatedAt(batch.created_at)}
          </p>
        </div>
        <button type="button" className="picked-file__clear" aria-label="关闭结果" onClick={onClose}>
          <X size={16} />
        </button>
      </div>

      {loading ? (
        <LoadingState title="正在读取真实分析结果" />
      ) : error ? (
        <ErrorState title="结果读取失败" description={error} onRetry={() => {
          setLoading(true)
          setError(null)
          endpoints.getJobResult(batch.batch_id)
            .then(setResult)
            .catch((e) => setError(toErrorMessage(e)))
            .finally(() => setLoading(false))
        }} />
      ) : result ? (
        <>
          <div className="result-panel__meta">
            共 {result.results.length} 条评论 · 结果来自 E3-A 真实推理
          </div>
          <div className="result-table-wrap">
            <table className="result-table">
              <thead>
                <tr><th>评论 ID</th><th>评论原文</th><th>方面词（原文片段）</th><th>情感</th></tr>
              </thead>
              <tbody>
                {result.results.map((review) => (
                  <tr key={review.review_id}>
                    <td><code>{review.review_id}</code></td>
                    <td className="result-table__text">{review.text}</td>
                    <td>
                      {review.aspects.length === 0 ? (
                        <span className="result-table__none">无方面词</span>
                      ) : (
                        <div className="aspect-tags">
                          {review.aspects.map((a, i) => (
                            <span key={i} className={`aspect-tag aspect-tag--${a.sentiment}`}>
                              {a.aspect} · {SENTIMENT_LABEL[a.sentiment] ?? a.sentiment}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="chip">{review.aspects.length} 个方面</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="flow-alert flow-alert--error"><AlertCircle size={16} /> 未取得结果</div>
      )}
    </div>
  )
}
