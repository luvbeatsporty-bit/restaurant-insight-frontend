/**
 * 用真实 E3-A 批次结果复核 Aspect Analysis 前端统计口径（Phase 3B-5）。
 * 运行：npm run verify:aspects -- <mixed> <single> <no_aspect> <empty> [single_sentiment] [conflict]
 * 只读后端 GET /api/jobs/{id}/result 与 /api/stats/{id}；不读 localStorage，不使用 demo/Test 数据。
 *
 * 复核方式：用前端同一纯函数 computeAspectAnalysis 计算，并用一段独立的朴素算法
 * 逐项交叉核对评论数、实例数、原始 aspect 种类、四类计数、占比、去重评论数、
 * Positive/Negative 排名与详情证据，确保口径一致。
 */
import assert from 'node:assert/strict'
import { computeAspectAnalysis, findAspectDetail } from '../src/state/aspectAnalysisStats.ts'

const API = 'http://127.0.0.1:8000'
const [mixedId, singleId, noAspectId, emptyId, singleSentimentId, conflictId] = process.argv.slice(2)
if (!mixedId || !singleId || !noAspectId || !emptyId) {
  throw new Error('Usage: npm run verify:aspects -- <mixed> <single> <no_aspect> <empty> [single_sentiment]')
}

async function loadJson(path) {
  const response = await fetch(`${API}${path}`)
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return response.json()
}

async function loadBatch(batchId) {
  const results = await loadJson(`/api/jobs/${batchId}/result`)
  const statsResp = await loadJson(`/api/stats/${batchId}`)
  if (results.batch_id !== batchId) throw new Error('result batch_id 不一致')
  return { results: results.results, stats: statsResp.stats }
}

/** 独立朴素算法：不复用被测纯函数，仅用于交叉核对 */
function naive(results) {
  const counts = new Map() // aspect -> {positive,negative,neutral,conflict}
  const reviewsByAspect = new Map() // aspect -> Set(review_id)
  const negReviewsByAspect = new Map() // aspect -> Set(review_id)
  const batchNegReviews = new Set()
  let totalAspects = 0
  const sentimentTotals = { positive: 0, negative: 0, neutral: 0, conflict: 0 }

  for (const row of results) {
    const rid = String(row.review_id ?? '')
    let hasNeg = false
    for (const a of row.aspects ?? []) {
      const aspect = String(a.aspect ?? '')
      totalAspects += 1
      if (!counts.has(aspect)) counts.set(aspect, { positive: 0, negative: 0, neutral: 0, conflict: 0 })
      const c = counts.get(aspect)
      if (['positive', 'negative', 'neutral', 'conflict'].includes(a.sentiment)) {
        c[a.sentiment] += 1
        sentimentTotals[a.sentiment] += 1
      }
      if (!reviewsByAspect.has(aspect)) reviewsByAspect.set(aspect, new Set())
      reviewsByAspect.get(aspect).add(rid)
      if (a.sentiment === 'negative') {
        hasNeg = true
        if (!negReviewsByAspect.has(aspect)) negReviewsByAspect.set(aspect, new Set())
        negReviewsByAspect.get(aspect).add(rid)
      }
    }
    if (hasNeg) batchNegReviews.add(rid)
  }

  const round4 = (v) => Math.round(v * 10000) / 10000
  const rows = []
  for (const [aspect, c] of counts) {
    const all = c.positive + c.negative + c.neutral + c.conflict
    rows.push({
      aspect,
      count: all,
      sentiments: { ...c },
      ratios: {
        positive: all > 0 ? round4(c.positive / all) : null,
        negative: all > 0 ? round4(c.negative / all) : null,
        neutral: all > 0 ? round4(c.neutral / all) : null,
        conflict: all > 0 ? round4(c.conflict / all) : null,
      },
      reviewCount: (reviewsByAspect.get(aspect) ?? new Set()).size,
      negativeReviewCount: (negReviewsByAspect.get(aspect) ?? new Set()).size,
    })
  }
  const cmp = (a, b) => a.localeCompare(b, 'zh-CN', { sensitivity: 'variant' })
  const mention = [...rows].sort((a, b) => b.count - a.count || cmp(a.aspect, b.aspect))
  const positiveRanking = rows.filter((r) => r.sentiments.positive > 0)
    .sort((a, b) => b.sentiments.positive - a.sentiments.positive || b.count - a.count || cmp(a.aspect, b.aspect))
  const negativeRanking = rows.filter((r) => r.sentiments.negative > 0)
    .sort((a, b) => b.sentiments.negative - a.sentiments.negative ||
      b.negativeReviewCount - a.negativeReviewCount || b.count - a.count || cmp(a.aspect, b.aspect))
  const sentimentRatios = {}
  for (const k of ['positive', 'negative', 'neutral', 'conflict']) {
    sentimentRatios[k] = totalAspects > 0 ? round4(sentimentTotals[k] / totalAspects) : null
  }
  return {
    totalReviews: results.length,
    totalAspects,
    uniqueAspectCount: rows.length,
    sentimentCounts: sentimentTotals,
    sentimentRatios,
    negativeReviewCount: batchNegReviews.size,
    rows,
    mention,
    positiveRanking,
    negativeRanking,
  }
}

function crossCheck(batchId, results, stats) {
  const fn = computeAspectAnalysis(results, stats)
  const nv = naive(results)

  assert.equal(fn.totalReviews, nv.totalReviews, `${batchId}: 评论总数`)
  assert.equal(fn.totalAspects, nv.totalAspects, `${batchId}: aspect 实例总数`)
  assert.equal(fn.uniqueAspectCount, nv.uniqueAspectCount, `${batchId}: 原始 aspect 种类`)
  assert.equal(fn.negativeReviewCount, nv.negativeReviewCount, `${batchId}: 全批次去重 Negative 评论数`)
  assert.deepEqual(fn.sentimentCounts, nv.sentimentCounts, `${batchId}: 四类情感总数`)
  assert.deepEqual(fn.sentimentRatios, nv.sentimentRatios, `${batchId}: 全批次情感占比`)
  assert.equal(fn.isEmpty, nv.totalAspects === 0, `${batchId}: 空状态判断`)

  // 逐 aspect 核对四类计数、占比、评论数
  assert.equal(fn.rows.length, nv.rows.length, `${batchId}: aspect 行数`)
  for (const row of fn.rows) {
    const expect = nv.rows.find((r) => r.aspect === row.aspect)
    assert.ok(expect, `${batchId}: 缺少 aspect ${row.aspect}`)
    assert.equal(row.count, expect.count, `${batchId}: ${row.aspect} 实例数`)
    assert.deepEqual(row.sentiments, expect.sentiments, `${batchId}: ${row.aspect} 四类计数`)
    assert.deepEqual(row.ratios, expect.ratios, `${batchId}: ${row.aspect} 四类占比`)
    assert.equal(row.reviewCount, expect.reviewCount, `${batchId}: ${row.aspect} 不同评论数`)
    assert.equal(row.negativeReviewCount, expect.negativeReviewCount, `${batchId}: ${row.aspect} Negative 评论数`)
    // 证据必须来自真实评论
    for (const ev of row.evidence) {
      const src = results.find((r) => String(r.review_id) === ev.review_id)
      assert.ok(src, `${batchId}: ${row.aspect} 证据 review_id 必须真实存在`)
      assert.equal(ev.text, String(src.text), `${batchId}: ${row.aspect} 证据原文必须一致`)
      assert.ok(ev.tags.length > 0 && ev.tags.every((t) => t.aspect === row.aspect),
        `${batchId}: ${row.aspect} 证据标签 aspect 必须精确匹配`)
    }
  }

  // 三种排名逐项核对
  assert.deepEqual(fn.mentionRanking.map((r) => r.aspect), nv.mention.map((r) => r.aspect), `${batchId}: 提及排名`)
  assert.deepEqual(fn.positiveRanking.map((r) => r.aspect), nv.positiveRanking.map((r) => r.aspect), `${batchId}: Positive 排名`)
  assert.deepEqual(fn.negativeRanking.map((r) => r.aspect), nv.negativeRanking.map((r) => r.aspect), `${batchId}: Negative 排名`)
  for (const rank of fn.negativeRanking) {
    assert.ok(rank.sentiments.negative > 0, `${batchId}: Negative 排名不得含 Conflict-only aspect`)
  }
  // 详情查找一致性
  if (fn.mentionRanking.length > 0) {
    const top = fn.mentionRanking[0].aspect
    assert.equal(findAspectDetail(fn, top)?.aspect, top, `${batchId}: 详情查找一致`)
  }
  assert.equal(findAspectDetail(fn, '__not_exist__'), null, `${batchId}: 无效 aspect 安全返回 null`)

  const ratioStr = (r) => r === null ? '—' : `${(r * 100).toFixed(1)}%`
  console.log(`[${batchId}] 评论=${fn.totalReviews} 实例=${fn.totalAspects} 种类=${fn.uniqueAspectCount} 去重Negative评论=${fn.negativeReviewCount} 空=${fn.isEmpty}`)
  console.log(`   四类=${JSON.stringify(fn.sentimentCounts)} 占比 P/N/U/C=${ratioStr(fn.sentimentRatios.positive)}/${ratioStr(fn.sentimentRatios.negative)}/${ratioStr(fn.sentimentRatios.neutral)}/${ratioStr(fn.sentimentRatios.conflict)}`)
  for (const r of fn.mentionRanking.slice(0, 5)) {
    console.log(`   - ${r.aspect}: 实例=${r.count} 四类=${JSON.stringify(r.sentiments)} 占比 N=${ratioStr(r.ratios.negative)} 评论=${r.reviewCount} 证据=${r.evidence.length}`)
  }
  return fn
}

const batchIds = [mixedId, singleId, noAspectId, emptyId, singleSentimentId, conflictId].filter(Boolean)
for (const batchId of batchIds) {
  const { results, stats } = await loadBatch(batchId)
  crossCheck(batchId, results, stats)
}

// 特定批次场景断言
const mixed = computeAspectAnalysis((await loadBatch(mixedId)).results)
assert.ok(mixed.uniqueAspectCount >= 3, '混合批次至少 3 个原始 aspect')
assert.ok(mixed.mentionRanking.length > 0, '混合批次有提及排名')

const noAspect = computeAspectAnalysis((await loadBatch(noAspectId)).results)
assert.equal(noAspect.totalAspects, 0, '全无 aspect 批次实例为 0')
assert.equal(noAspect.isEmpty, true, '全无 aspect 批次为空状态')

const empty = computeAspectAnalysis((await loadBatch(emptyId)).results)
assert.equal(empty.totalReviews, 0, '空批次评论数为 0')

if (singleSentimentId) {
  const single = computeAspectAnalysis((await loadBatch(singleSentimentId)).results)
  assert.ok(single.totalAspects > 0, '单一情感批次有实例')
  assert.ok(single.rows.some((r) => r.count > 0), '单一情感批次有 aspect 行')
}

if (conflictId) {
  const conflictResults = (await loadBatch(conflictId)).results
  const conflict = computeAspectAnalysis(conflictResults)
  assert.ok(conflict.sentimentCounts.conflict >= 2, 'Conflict 批次真实含多个 conflict 实例')
  // Conflict 单独统计，不混入 Negative 排名
  const service = conflict.rows.find((r) => r.aspect === 'service')
  assert.ok(service, 'service aspect 存在')
  assert.equal(service.sentiments.conflict, 1, 'service 有 1 个 conflict 实例')
  assert.equal(service.sentiments.negative, 1, 'service 有 1 个 negative 实例')
  assert.equal(service.ratios.conflict, 0.5, 'service conflict 占比 = 1/2')
  // Negative 排名不得把 conflict-only 的 staff 纳入；service 因有真实 1 个 negative 可入榜
  assert.ok(!conflict.negativeRanking.some((r) => r.aspect === 'staff'), 'Conflict-only 的 staff 不得进入 Negative 排名')
  // 所有证据标签 sentiment 必须来自真实结果，未被改写
  for (const row of conflict.rows) {
    for (const ev of row.evidence) {
      const src = conflictResults.find((r) => String(r.review_id) === ev.review_id)
      for (const tag of ev.tags) {
        assert.ok((src.aspects ?? []).some(
          (a) => a.aspect === tag.aspect && a.sentiment === tag.sentiment,
        ), `${row.aspect}: 证据标签 sentiment 必须来自真实结果`)
      }
    }
  }
  console.log(`[${conflictId}] Conflict 单独统计 PASS：conflict实例=${conflict.sentimentCounts.conflict} staff(conflict-only)未入Negative排名`)
}

console.log('REAL DATA VERIFY PASS')
