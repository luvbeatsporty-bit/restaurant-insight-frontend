/**
 * 共用批次列表（Overview / Data Management 复用）。
 * 显示真实批次：batch_id / 原始文件名 / 评论数 / 创建时间（后端真实） / 状态。
 * 点击批次进入真实结果面板；刷新后由 useBatches 从 localStorage + 后端复核恢复。
 */
import { ChevronRight, FileSpreadsheet } from 'lucide-react'
import type { BatchRecord } from '../../types/api'
import { EmptyState } from '../common/States'
import { STATUS_LABEL, formatBytes, formatCreatedAt } from '../../state/batchStore'

interface Props {
  batches: BatchRecord[]
  refreshing: boolean
  onOpen: (batch: BatchRecord) => void
}

export function BatchList({ batches, refreshing, onOpen }: Props) {
  if (refreshing && batches.length === 0) {
    return <div className="batch-hint">正在从后端复核批次状态…</div>
  }
  if (batches.length === 0) {
    return (
      <EmptyState
        title="暂无分析批次"
        description="上传评论 CSV 并启动分析后，批次记录会显示在这里。记录保留在本机浏览器，状态每次从后端复核。"
      />
    )
  }

  return (
    <div className="batch-table-wrap">
      <table className="batch-table">
        <thead>
          <tr>
            <th>文件名</th><th>batch_id</th><th>评论数</th><th>创建时间</th><th>状态</th><th />
          </tr>
        </thead>
        <tbody>
          {batches.map((b) => (
            <tr key={b.batch_id} onClick={() => onOpen(b)} className="batch-row">
              <td>
                <div className="batch-file">
                  <FileSpreadsheet size={15} />
                  <span title={b.file_name}>{b.file_name}</span>
                  <small>{formatBytes(b.file_size)}</small>
                </div>
              </td>
              <td><code className="batch-code">{b.batch_id}</code></td>
              <td>{b.review_count === null ? '—' : b.review_count}</td>
              <td>{formatCreatedAt(b.created_at)}</td>
              <td>
                <span className={`status-chip status-chip--${b.status}`}>
                  {STATUS_LABEL[b.status] ?? b.status}
                </span>
              </td>
              <td><ChevronRight size={15} className="batch-chevron" /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="batch-hint">
        状态、评论数与创建时间均来自后端真实返回；文件名保留自上传时的原始名称。点击行查看真实分析结果。
      </div>
    </div>
  )
}
