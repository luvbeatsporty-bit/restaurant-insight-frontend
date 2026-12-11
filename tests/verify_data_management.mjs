/**
 * Phase 3B-9 真实批次验收（不读 Test 数据，不修改模型输出）。
 * 需要后端已在 127.0.0.1:8000 运行；使用 app/data/qa_phase3b9/ 自制英文 CSV。
 * 运行：npm run verify:data
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeBatchDetailCounts } from '../src/state/batchManagement.ts'

const BASE = process.env.RI_API_BASE || 'http://127.0.0.1:8000/api'
const QA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../data/qa_phase3b9')
const FROZEN_SHA = '953772f8dc5aa82cda3d72ba128e3ab8f8c5df5d33d890c8bcb3a2a71a91bc83'

async function call(path, options = {}) {
  let lastError = null
  // FastAPI 对部分畸形 CSV 返回无 Content-Length 的 500 纯文本，
  // undici 复用连接时偶发 ECONNRESET；重试一次仍失败才判定为网络异常。
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(`${BASE}${path}`, {
        ...options,
        headers: { ...(options.headers ?? {}), Connection: 'close' },
      })
      const text = await response.text()
      let body = null
      try { body = JSON.parse(text) } catch { /* 非 JSON 错误体如实保留 */ }
      return { status: response.status, body, text }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

async function uploadCsv(name) {
  const bytes = await readFile(resolve(QA_DIR, name))
  const form = new FormData()
  form.append('file', new Blob([bytes]), name)
  return call('/upload-csv', { method: 'POST', body: form })
}

async function fullRun(name) {
  const uploaded = await uploadCsv(name)
  assert.equal(uploaded.status, 200, `${name} 上传失败: ${uploaded.text}`)
  const id = uploaded.body.batch_id
  assert.match(id, /^csv_[0-9a-f]{12}$/)
  assert.equal(uploaded.body.status, 'pending', '上传成功不等于分析完成')

  const analyzed = await call(`/analyze-csv/${id}`, { method: 'POST' })
  assert.equal(analyzed.status, 200, `${name} 分析失败: ${analyzed.text}`)
  assert.equal(analyzed.body.status, 'completed')

  const job = await call(`/jobs/${id}`)
  assert.equal(job.status, 200)
  assert.equal(job.body.status, 'completed')
  assert.equal(job.body.total, uploaded.body.parsed.parsed)

  const result = await call(`/jobs/${id}/result`)
  assert.equal(result.status, 200)
  assert.equal(result.body.results.length, uploaded.body.parsed.parsed)

  const counts = computeBatchDetailCounts(result.body.results)
  assert.equal(counts.totalReviews, result.body.results.length)
  assert.equal(counts.withAspectReviews + counts.withoutAspectReviews, counts.totalReviews)
  assert.equal(counts.aspectInstances, result.body.results.reduce((sum, row) => sum + row.aspects.length, 0))
  return { id, uploaded: uploaded.body, job: job.body, result: result.body, counts }
}

async function main() {
  const health = await call('/health')
  assert.equal(health.status, 200)
  assert.equal(health.body.status, 'ok', `模型未就绪: ${health.text}`)
  assert.equal(health.body.checkpoint.sha256, FROZEN_SHA)
  console.log(`[health] status=ok device=${health.body.device} sha256=${health.body.checkpoint.sha256.slice(0, 12)}…`)

  const openapiResponse = await fetch('http://127.0.0.1:8000/openapi.json')
  assert.equal(openapiResponse.status, 200)
  const openapi = await openapiResponse.json()
  const paths = Object.keys(openapi.paths)
  const methods = paths.flatMap((path) => Object.keys(openapi.paths[path]))
  assert.ok(!methods.includes('delete'), '当前后端不应提供删除 API')
  assert.ok(!paths.some((path) => path === '/api/jobs'), '当前后端不应提供批次列表 API')
  assert.ok(!paths.some((path) => path.includes('download')), '当前后端不应提供原始 CSV 下载 API')
  console.log('[api-boundary] 无批次列表 / 删除 / 原始 CSV 下载接口，前端不得虚构')

  const mixed = await fullRun('data_mgmt_mixed_20261206.csv')
  console.log(`[mixed] id=${mixed.id} uploaded=${mixed.uploaded.parsed.parsed} total=${mixed.job.total}`)
  console.log(`[mixed] results=${mixed.counts.totalReviews} withAspects=${mixed.counts.withAspectReviews} withoutAspects=${mixed.counts.withoutAspectReviews} instances=${mixed.counts.aspectInstances}`)
  console.log(`[mixed] text_column=${mixed.uploaded.parsed.text_column} id_column=${mixed.uploaded.parsed.id_column}`)

  const noAspect = await fullRun('data_mgmt_no_aspect_20261206.csv')
  assert.equal(noAspect.counts.aspectInstances, 0)
  assert.ok(noAspect.result.results.every((row) => row.aspects.length === 0))
  console.log(`[no-aspect] id=${noAspect.id} results=${noAspect.counts.totalReviews} instances=0`)

  const headerOnly = await fullRun('data_mgmt_header_only_20261206.csv')
  assert.equal(headerOnly.uploaded.parsed.parsed, 0)
  assert.equal(headerOnly.counts.totalReviews, 0)
  console.log(`[header-only] id=${headerOnly.id} results=0（如实显示空批次，不伪造评论）`)

  const duplicate = await call(`/analyze-csv/${mixed.id}`, { method: 'POST' })
  assert.equal(duplicate.status, 400)
  assert.match(duplicate.body.detail, /不是待分析的 CSV 批次/)
  console.log('[duplicate-start] HTTP 400，防止对已完成批次重复启动分析')

  const empty = await uploadCsv('data_mgmt_empty_20261206.csv')
  assert.ok(empty.status >= 400, `空文件应失败，实际 ${empty.status}`)
  console.log(`[empty-file] HTTP ${empty.status}，真实错误：${empty.body?.detail ?? empty.text.slice(0, 60)}`)

  const missing = await uploadCsv('data_mgmt_missing_column_20261206.csv')
  assert.ok(missing.status >= 400, `缺少文本列应失败，实际 ${missing.status}`)
  console.log(`[missing-column] HTTP ${missing.status}，真实错误：${missing.body?.detail ?? missing.text.slice(0, 60)}`)

  const badEncoding = await uploadCsv('data_mgmt_bad_encoding.csv')
  assert.ok(badEncoding.status >= 400, `非法编码应失败，实际 ${badEncoding.status}`)
  console.log(`[bad-encoding] HTTP ${badEncoding.status}，真实错误：${badEncoding.body?.detail ?? badEncoding.text.slice(0, 60)}`)

  const missingJob = await call(`/jobs/${mixed.id}_not_exist`)
  assert.equal(missingJob.status, 404)
  console.log('[missing-batch] HTTP 404，本地历史记录可标记 Missing 而非伪造结果')

  console.log(`REAL DATA MANAGEMENT VERIFY PASS | mixed=${mixed.id} no_aspect=${noAspect.id} empty=${headerOnly.id}`)
}

main().catch((error) => {
  console.error('REAL DATA MANAGEMENT VERIFY FAIL:', error)
  process.exitCode = 1
})
