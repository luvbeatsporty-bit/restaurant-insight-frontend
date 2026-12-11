/**
 * Phase 3B-2 手工核对证据（可重复执行）：
 *   npm run verify:overview -- csv_xxx csv_yyy
 *
 * 从真实后端读取 /api/jobs/{id}/result 与 /api/stats/{id}，
 * 用前端 Overview 的同一套纯函数复算，并逐项断言与后端统计一致。
 */
import assert from 'node:assert/strict'
import { computeOverviewStats, formatPercent } from '../src/state/overviewStats.ts'

const base = process.env.API_BASE || 'http://127.0.0.1:8000'
const batchIds = process.argv.slice(2)
if (batchIds.length === 0) {
  console.error('用法: npm run verify:overview -- <batch_id> [batch_id ...]')
  process.exit(1)
}

async function getJson(path) {
  const response = await fetch(`${base}${path}`)
  if (!response.ok) throw new Error(`${path} -> HTTP ${response.status}: ${await response.text()}`)
  return response.json()
}

for (const batchId of batchIds) {
  const [resultResponse, statsResponse, job] = await Promise.all([
    getJson(`/api/jobs/${batchId}/result`),
    getJson(`/api/stats/${batchId}`),
    getJson(`/api/jobs/${batchId}`),
  ])

  const backendStats = statsResponse.stats
  const computed = computeOverviewStats(resultResponse.results, backendStats)

  assert.equal(job.status, 'completed', `${batchId} 必须是已完成批次`)
  assert.equal(computed.totalReviews, backendStats.basic.total_reviews, '评论总数')
  assert.equal(computed.analyzedReviews, backendStats.basic.analyzed_reviews, '有 aspect 评论数')
  assert.equal(computed.noAspectReviews, backendStats.basic.no_aspect_reviews, '无 aspect 评论数')
  assert.equal(computed.totalAspects, backendStats.basic.total_aspects, 'aspect 实例总数')

  for (const key of ['positive', 'negative', 'neutral', 'conflict']) {
    assert.equal(computed.sentimentCounts[key], backendStats.sentiments[key].count, `${key} 数量`)
    if (computed.totalAspects > 0) {
      assert.equal(computed.sentimentRatios[key], backendStats.sentiments[key].ratio, `${key} 占比`)
    }
  }

  // 后端 Counter.most_common 对同次数保留插入顺序，前端为稳定展示按 aspect 排序；
  // 因此核对时只比较内容集合，不比较同次数项的先后顺序。
  const byAspect = (a, b) => a.aspect.localeCompare(b.aspect, 'zh-CN', { sensitivity: 'variant' })
  const computedTop = computed.aspectRows.slice(0, 20).map((row) => ({
    aspect: row.aspect,
    count: row.count,
    sentiments: row.sentiments,
  })).sort(byAspect)
  const backendTop = backendStats.aspect_distribution.map((row) => ({
    aspect: row.aspect,
    count: row.count,
    sentiments: row.sentiments,
  })).sort(byAspect)
  assert.deepEqual(computedTop, backendTop, 'aspect 分布前 20 项')

  const computedNegative = computed.topNegativeRows.slice(0, 20).map((row) => ({
    aspect: row.aspect,
    negative_count: row.negativeCount,
  })).sort(byAspect)
  const backendNegative = backendStats.top_negative_aspects.map((row) => ({ ...row })).sort(byAspect)
  assert.deepEqual(computedNegative, backendNegative, '高频负面 aspect 列表')

  console.log(`\n[${batchId}] 前端复算与后端 /api/stats 完全一致`)
  console.log(`评论总数=${computed.totalReviews} 有aspect评论=${computed.analyzedReviews} 无aspect评论=${computed.noAspectReviews}`)
  console.log(`aspect实例=${computed.totalAspects} 原始aspect种类=${computed.uniqueAspectCount}`)
  console.log(
    `情感: positive=${computed.sentimentCounts.positive}(${formatPercent(computed.sentimentRatios.positive)}) ` +
    `negative=${computed.sentimentCounts.negative}(${formatPercent(computed.sentimentRatios.negative)}) ` +
    `neutral=${computed.sentimentCounts.neutral}(${formatPercent(computed.sentimentRatios.neutral)}) ` +
    `conflict=${computed.sentimentCounts.conflict}(${formatPercent(computed.sentimentRatios.conflict)})`,
  )
  console.log(`aspect 分布(前5): ${computed.aspectRows.slice(0, 5).map((r) => `${r.aspect}=${r.count}`).join(', ') || '无'}`)
  console.log(`高频负面(前5): ${computed.topNegativeRows.slice(0, 5).map((r) => `${r.aspect}=${r.negativeCount}`).join(', ') || '无'}`)
}

console.log('\n全部断言通过。')
