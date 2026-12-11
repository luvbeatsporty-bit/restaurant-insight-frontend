/**
 * Phase 3B-3 Review Explorer 筛选/分页口径单元测试。
 * 运行：npm run test:reviews
 * 用例为手工构造的英文评论推理结果，不读取任何 Test 数据或静态 demo。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  collectAspectOptions, computeReviewSummary, DEFAULT_PAGE_SIZE, filterReviews,
  hasActiveFilters, paginateReviews, parseReviewQuery,
} from '../src/state/reviewFilters.ts'
import type { ReviewFilters } from '../src/state/reviewFilters.ts'
import type { ReviewResult } from '../src/types/api.ts'

function f(patch: Partial<ReviewFilters> = {}): ReviewFilters {
  return { keyword: '', aspect: null, sentiment: null, noAspect: false, ...patch }
}

const mixed: ReviewResult[] = [
  {
    review_id: 'R1',
    text: 'The food was delicious and the service was slow.',
    aspects: [
      { aspect: 'food', sentiment: 'positive', start_offset: 4, end_offset: 8 },
      { aspect: 'service', sentiment: 'negative', start_offset: 31, end_offset: 38 },
    ],
  },
  {
    review_id: 'R2',
    text: 'FOOD was terrible.',
    aspects: [{ aspect: 'FOOD', sentiment: 'negative', start_offset: 0, end_offset: 4 }],
  },
  {
    review_id: 'R3',
    text: 'Nothing special happened tonight.',
    aspects: [],
  },
  {
    review_id: 'R4',
    text: 'The food was good but bad.',
    aspects: [{ aspect: 'food', sentiment: 'conflict', start_offset: 4, end_offset: 8 }],
  },
  {
    review_id: 'R5',
    text: 'The ambience was okay.',
    aspects: [{ aspect: 'ambience', sentiment: 'neutral', start_offset: 4, end_offset: 12 }],
  },
]

const ids = (rows: ReviewResult[]) => rows.map((row) => row.review_id)

test('路由参数：Overview 的 batch_id/aspect/sentiment 被正确解析', () => {
  const parsed = parseReviewQuery(new URLSearchParams(
    'batch_id=csv_a8ca1304d06d&aspect=food&sentiment=negative',
  ))
  assert.equal(parsed.batchId, 'csv_a8ca1304d06d')
  assert.equal(parsed.filters.aspect, 'food')
  assert.equal(parsed.filters.sentiment, 'negative')
  assert.equal(parsed.filters.keyword, '')
  assert.equal(parsed.filters.noAspect, false)
  assert.deepEqual(parsed.warnings, [])
})

test('路由参数：非法 sentiment 不崩溃、不生效，并给出提示', () => {
  const parsed = parseReviewQuery(new URLSearchParams('batch_id=csv_x&sentiment=happy'))
  assert.equal(parsed.filters.sentiment, null)
  assert.equal(parsed.warnings.length, 1)
  assert.match(parsed.warnings[0], /sentiment 参数/)
})

test('关键词搜索：完整词、部分词、大小写不敏感、无匹配', () => {
  assert.deepEqual(ids(filterReviews(mixed, f({ keyword: 'delicious' }))), ['R1'])
  assert.deepEqual(ids(filterReviews(mixed, f({ keyword: 'hap' }))), ['R3'])
  assert.deepEqual(ids(filterReviews(mixed, f({ keyword: 'NOTHING' }))), ['R3'])
  assert.deepEqual(ids(filterReviews(mixed, f({ keyword: 'not-present' }))), [])
})

test('aspect 精确匹配：原始字符串与大小写均不合并', () => {
  assert.deepEqual(ids(filterReviews(mixed, f({ aspect: 'food' }))), ['R1', 'R4'])
  assert.deepEqual(ids(filterReviews(mixed, f({ aspect: 'FOOD' }))), ['R2'])
  assert.deepEqual(ids(filterReviews(mixed, f({ aspect: 'Food' }))), [])

  const options = collectAspectOptions(mixed)
  const terms = options.map((option) => option.aspect)
  assert.equal(terms.length, 4)
  assert.deepEqual([...terms].sort(), ['FOOD', 'ambience', 'food', 'service'].sort())
  assert.equal(options[0].aspect, 'food') // 出现次数最高者排首位
  assert.equal(options.find((option) => option.aspect === 'food')?.count, 2)
})

test('sentiment 四类筛选：Conflict 独立，不混入负面', () => {
  assert.deepEqual(ids(filterReviews(mixed, f({ sentiment: 'positive' }))), ['R1'])
  assert.deepEqual(ids(filterReviews(mixed, f({ sentiment: 'negative' }))), ['R1', 'R2'])
  assert.deepEqual(ids(filterReviews(mixed, f({ sentiment: 'neutral' }))), ['R5'])
  assert.deepEqual(ids(filterReviews(mixed, f({ sentiment: 'conflict' }))), ['R4'])
})

test('组合筛选：aspect 与 sentiment 必须落在同一个 aspect 实例上', () => {
  // R1 含 food=positive 与 service=negative。food + negative 不能误命中。
  assert.deepEqual(ids(filterReviews(mixed, f({ aspect: 'food', sentiment: 'negative' }))), [])
  // service + negative 才是真实命中。
  assert.deepEqual(ids(filterReviews(mixed, f({ aspect: 'service', sentiment: 'negative' }))), ['R1'])
  // R4 的 food=conflict 不能被 food + positive 命中。
  assert.deepEqual(ids(filterReviews(mixed, f({ aspect: 'food', sentiment: 'positive' }))), ['R1'])
})

test('无效 aspect 参数：精确匹配下结果为空，可清除', () => {
  assert.deepEqual(ids(filterReviews(mixed, f({ aspect: 'dessert' }))), [])
})

test('No aspect：只返回 aspects.length === 0 的评论', () => {
  assert.deepEqual(ids(filterReviews(mixed, f({ noAspect: true }))), ['R3'])
})

test('No aspect 与关键词可共同生效；与 sentiment/aspect 组合时明确优先', () => {
  assert.deepEqual(ids(filterReviews(mixed, f({ noAspect: true, keyword: 'nothing' }))), ['R3'])
  assert.deepEqual(ids(filterReviews(mixed, f({ noAspect: true, keyword: 'food' }))), [])
  // 明确口径：noAspect 开启时忽略 aspect/sentiment，避免用冲突条件误判。
  assert.deepEqual(
    ids(filterReviews(mixed, f({ noAspect: true, aspect: 'food', sentiment: 'positive' }))),
    ['R3'],
  )
})

test('评论统计：总数/筛选数/有 aspect/无 aspect 口径互不混淆', () => {
  const filtered = filterReviews(mixed, f({ aspect: 'food' }))
  const summary = computeReviewSummary(mixed, filtered)
  assert.deepEqual(summary, {
    totalReviews: 5,
    filteredReviews: 2,
    withAspectReviews: 4,
    noAspectReviews: 1,
  })
})

test('分页：默认 20 条，最后一页不足 20 条，越界页码收敛', () => {
  const many: ReviewResult[] = Array.from({ length: 45 }, (_, index) => ({
    review_id: `M${index + 1}`,
    text: `review number ${index + 1}`,
    aspects: [],
  }))
  const first = paginateReviews(many, 1)
  assert.equal(first.pageSize, DEFAULT_PAGE_SIZE)
  assert.equal(first.items.length, 20)
  assert.equal(first.totalPages, 3)
  assert.equal(first.items[0].review_id, 'M1')

  const last = paginateReviews(many, 3)
  assert.equal(last.items.length, 5)
  assert.equal(last.items.at(-1)?.review_id, 'M45')

  assert.equal(paginateReviews(many, 99).page, 3)
  assert.equal(paginateReviews(many, 0).page, 1)
  const empty = paginateReviews([], 1)
  assert.equal(empty.totalPages, 1)
  assert.deepEqual(empty.items, [])
})

test('hasActiveFilters：空条件与有效条件判定', () => {
  assert.equal(hasActiveFilters(f()), false)
  assert.equal(hasActiveFilters(f({ keyword: '  ' })), false)
  assert.equal(hasActiveFilters(f({ aspect: 'food' })), true)
  assert.equal(hasActiveFilters(f({ noAspect: true })), true)
})
