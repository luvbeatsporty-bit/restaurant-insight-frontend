/**
 * CSV 上传前校验/预览纯函数单元测试（Phase 3B-9）。
 * 全部使用自制内存字符串，不读 Test 数据、不读浏览器存储、不启动服务。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  analyzeCsvText, buildTemplateCsv, checkCsvFile, checkCsvFileName, checkCsvFileMeta,
  decodeCsvBytes, parseCsvRaw, resolveCsvColumns, CSV_LIMITS,
} from '../src/state/csvPreview.ts'

test('扩展名：仅接受 .csv，大小写不敏感，拒绝 xlsx', () => {
  assert.equal(checkCsvFileName('reviews.CSV'), null)
  assert.equal(checkCsvFileName('顾客评论.csv'), null)
  assert.match(checkCsvFileName('reviews.xlsx') ?? '', /仅支持 \.csv/)
  assert.match(checkCsvFileName('no_extension') ?? '', /仅支持 \.csv/)
})

test('空文件与文件大小上限与后端一致', () => {
  const empty = checkCsvFileMeta({ name: 'a.csv', size: 0 })
  assert.ok(empty.some((item) => item.code === 'EMPTY_FILE' && item.level === 'error'))
  const huge = checkCsvFileMeta({ name: 'a.csv', size: CSV_LIMITS.maxFileBytes + 1 })
  assert.ok(huge.some((item) => item.code === 'FILE_TOO_LARGE' && item.level === 'error'))
  assert.equal(CSV_LIMITS.maxFileBytes, 10 * 1024 * 1024)
  assert.equal(CSV_LIMITS.maxRows, 20000)
  assert.equal(CSV_LIMITS.maxTextLength, 4000)
})

test('缺少表头时明确报错，不静默跳过', () => {
  const preview = analyzeCsvText('')
  assert.equal(preview.header.length, 0)
  assert.ok(preview.issues.some((item) => item.code === 'NO_HEADER' && item.level === 'error'))
  assert.equal(checkCsvFile({ name: 'a.csv', size: 10 }, '').ok, false)
})

test('只有表头没有数据时可预览，行数为 0 且不伪造评论', () => {
  const preview = analyzeCsvText('review_id,text\n')
  assert.equal(preview.rowCount, 0)
  assert.equal(preview.previewRows.length, 0)
  assert.equal(preview.textColumn, 'text')
  assert.equal(preview.idColumn, 'review_id')
})

test('缺少评论文本列时阻断上传并列出支持的列名', () => {
  const preview = analyzeCsvText('id,score,note\n1,5,good\n')
  assert.equal(preview.textColumn, null)
  assert.ok(preview.issues.some((item) => item.code === 'NO_TEXT_COLUMN' && item.level === 'error'))
  assert.equal(checkCsvFile({ name: 'a.csv', size: 40 }, 'id,score,note\n1,5,good\n').ok, false)
})

test('后端真实支持的文本列与 ID 列均可识别，大小写不敏感', () => {
  const allText = ['text', 'review', 'comment', 'content', 'review_text', 'body', '评论', '文本']
  for (const name of allText) {
    assert.equal(resolveCsvColumns([name.toUpperCase(), 'id']).textColumn?.toLowerCase(), name.toLowerCase())
  }
  assert.equal(resolveCsvColumns(['review_id', 'text']).idColumn, 'review_id')
  assert.equal(resolveCsvColumns(['reviewid', 'text']).idColumn, 'reviewid')
  assert.equal(resolveCsvColumns(['编号', 'text']).idColumn, '编号')
})

test('重复列名与空列名会产生 warning，不静默吞掉', () => {
  const preview = analyzeCsvText('text,text,,review_id\nA,B,,R1\n')
  assert.ok(preview.issues.some((item) => item.code === 'DUPLICATE_COLUMN' && item.level === 'warning'))
  assert.ok(preview.issues.some((item) => item.code === 'EMPTY_COLUMN_NAME' && item.level === 'warning'))
})

test('空评论行被计数并提示后端会跳过，但预览行仍保留前 5 条', () => {
  const preview = analyzeCsvText('review_id,text\nR1,Good food.\nR2,   \nR3,Nice ambience.\n')
  assert.equal(preview.rowCount, 3)
  assert.equal(preview.emptyReviewCount, 1)
  assert.equal(preview.previewRows.length, 3)
  assert.equal(preview.previewRows[1].text.trim(), '')
  assert.ok(preview.issues.some((item) => item.code === 'EMPTY_REVIEWS'))
})

test('逗号、转义双引号与字段内换行均按 RFC4180 解析', () => {
  const parsed = parseCsvRaw('review_id,text\nR1,"Hello, world"\nR2,"He said ""hi"" today"\nR3,"Line one\nLine two"\n')
  assert.equal(parsed.rows.length, 3)
  assert.equal(parsed.rows[0].cells[1], 'Hello, world')
  assert.equal(parsed.rows[1].cells[1], 'He said "hi" today')
  assert.equal(parsed.rows[2].cells[1], 'Line one\nLine two')
  assert.equal(parsed.issues.length, 0)
})

test('UTF-8 与 UTF-8 BOM 解码成功，BOM 不会进入表头', () => {
  const body = new TextEncoder().encode('review_id,text\nR1,Good.\n')
  const plain = decodeCsvBytes(body.buffer)
  assert.equal(plain.encoding, 'utf-8')
  assert.equal(plain.error, null)
  const withBom = new Uint8Array(body.length + 3)
  withBom.set([0xef, 0xbb, 0xbf])
  withBom.set(body, 3)
  const bom = decodeCsvBytes(withBom.buffer)
  assert.equal(bom.encoding, 'utf-8-sig')
  const preview = analyzeCsvText(bom.text)
  assert.equal(preview.header[0], 'review_id')
})

test('非法 UTF-8 编码返回明确错误，不静默替换字符', () => {
  const bad = new Uint8Array([0x72, 0x65, 0x76, 0x69, 0x65, 0x77, 0xff, 0x0a])
  const decoded = decodeCsvBytes(bad.buffer)
  assert.match(decoded.error ?? '', /编码不支持/)
})

test('文件大小超限即使文本正常也阻断上传', () => {
  const text = 'review_id,text\nR1,Good.\n'
  const result = checkCsvFile({ name: 'a.csv', size: CSV_LIMITS.maxFileBytes + 1 }, text)
  assert.equal(result.ok, false)
  assert.ok(result.issues.some((item) => item.code === 'FILE_TOO_LARGE'))
})

test('行数超过 20,000 上限时明确提示后端会截断', () => {
  const lines = ['review_id,text']
  for (let i = 0; i <= CSV_LIMITS.maxRows; i += 1) lines.push(`R${i},Good food.`)
  const preview = analyzeCsvText(lines.join('\n'))
  assert.equal(preview.rowCount, CSV_LIMITS.maxRows + 1)
  assert.ok(preview.issues.some((item) => item.code === 'TOO_MANY_ROWS' && item.level === 'error'))
})

test('单条评论超过 4,000 字符被计数并提示后端会跳过', () => {
  const preview = analyzeCsvText(`review_id,text\nR1,${'x'.repeat(CSV_LIMITS.maxTextLength + 1)}\n`)
  assert.equal(preview.longReviewCount, 1)
  assert.ok(preview.issues.some((item) => item.code === 'LONG_REVIEWS'))
})

test('未闭合引号属于格式错误，阻断上传', () => {
  const preview = analyzeCsvText('review_id,text\nR1,"Never closed\n')
  assert.ok(preview.issues.some((item) => item.code === 'UNCLOSED_QUOTE' && item.level === 'error'))
  assert.equal(checkCsvFile({ name: 'a.csv', size: 40 }, 'review_id,text\nR1,"Never closed\n').ok, false)
})

test('重复评论文本被识别，但后端不会自动去重', () => {
  const preview = analyzeCsvText('review_id,text\nR1,Good food.\nR2,Good food.\nR3,Nice.\n')
  assert.equal(preview.duplicateTextCount, 1)
  assert.ok(preview.issues.some((item) => item.code === 'DUPLICATE_REVIEWS'))
})

test('正常 CSV 检查通过，预览只展示前 5 条且不启动推理', () => {
  const rows = ['review_id,text']
  for (let i = 1; i <= 8; i += 1) rows.push(`R${String(i).padStart(3, '0')},Review number ${i}.`)
  const result = checkCsvFile({ name: 'reviews.csv', size: 300 }, rows.join('\n'))
  assert.equal(result.ok, true)
  assert.equal(result.preview?.rowCount, 8)
  assert.equal(result.preview?.previewRows.length, 5)
  assert.equal(result.preview?.previewRows[0].reviewId, 'R001')
  assert.equal(result.preview?.previewRows[0].text, 'Review number 1.')
})

test('模板下载内容是真实可解析 CSV，且示例明确标注为格式示例', () => {
  const template = buildTemplateCsv()
  assert.ok(template.startsWith('\ufeff'))
  const preview = analyzeCsvText(template)
  assert.equal(preview.textColumn, 'text')
  assert.equal(preview.rowCount, 2)
  assert.ok(preview.previewRows[0].text.includes('EXAMPLE-1') === false)
  assert.match(preview.previewRows[0].text, /The food was delicious/)
})
