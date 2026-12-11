/**
 * CSV 上传前纯前端预览与校验（Phase 3B-9）。
 *
 * 边界：本模块只帮助用户确认文件，**不是后端校验的替代品**。
 * - 列名候选、行数/长度上限、编码支持均逐项对照 backend/csv_parser.py。
 * - 不启动推理、不改写原始 CSV、不把预览行数冒充后端最终解析数。
 * - 后端没有手动列映射 API，因此这里只做识别结果展示，不提供假下拉框。
 */

/** 与 backend/csv_parser.py 的常量保持一致 */
export const CSV_LIMITS = {
  maxFileBytes: 10 * 1024 * 1024,
  maxRows: 20_000,
  maxTextLength: 4_000,
  maxCellLength: 8_000,
} as const

export const TEXT_COLUMN_CANDIDATES = [
  'text', 'review', 'comment', 'content', 'review_text', 'body', '评论', '文本',
] as const

export const ID_COLUMN_CANDIDATES = [
  'review_id', 'id', 'reviewid', '评论id', '编号',
] as const

export interface CsvIssue {
  level: 'error' | 'warning'
  code: string
  message: string
}

export interface CsvParsedRow {
  cells: string[]
}

export interface CsvPreviewRow {
  reviewId: string
  text: string
}

export interface CsvPreview {
  /** 表头原始字符串（保留大小写） */
  header: string[]
  textColumn: string | null
  idColumn: string | null
  /** 前端预览的数据行数，不是后端最终解析数 */
  rowCount: number
  emptyReviewCount: number
  longReviewCount: number
  duplicateTextCount: number
  previewRows: CsvPreviewRow[]
  issues: CsvIssue[]
}

export interface CsvFileCheck {
  ok: boolean
  issues: CsvIssue[]
  preview: CsvPreview | null
}

export interface CsvRawParse {
  header: string[]
  rows: CsvParsedRow[]
  issues: CsvIssue[]
}

function issue(level: CsvIssue['level'], code: string, message: string): CsvIssue {
  return { level, code, message }
}

/** 仅接受 .csv 扩展名（大小写不敏感）；不依赖浏览器 MIME，因为 mime 常被系统省略。 */
export function checkCsvFileName(name: string): string | null {
  if (!name || !name.toLowerCase().endsWith('.csv')) {
    return '仅支持 .csv 文件，请先导出为 CSV 后再上传（不接受 .xlsx）'
  }
  return null
}

/** 逐字符解析 RFC4180 风格 CSV：支持引号、转义双引号、字段内换行与 CRLF。 */
export function parseCsvRaw(input: string): CsvRawParse {
  const issues: CsvIssue[] = []
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
  const normalized = text.replace(/\r\n?/g, '\n')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let quoteClosed = false
  let rowHasContent = false

  const pushCell = () => {
    row.push(cell)
    cell = ''
    quoteClosed = false
    rowHasContent = true
  }
  const pushRow = () => {
    row.push(cell)
    cell = ''
    rows.push(row)
    row = []
    quoteClosed = false
    rowHasContent = false
  }

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]
    if (quoted) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"'
          i += 1
        } else {
          quoted = false
          quoteClosed = true
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      if (cell.length > 0 || quoteClosed) {
        issues.push(issue('warning', 'QUOTE_POSITION', `第 ${rows.length + 1} 行存在非字段开头的引号，可能被后端按原始文本解析`))
      }
      quoted = true
      continue
    }
    if (ch === ',') {
      pushCell()
      continue
    }
    if (ch === '\n') {
      pushRow()
      continue
    }
    cell += ch
    rowHasContent = true
  }

  if (quoted) {
    issues.push(issue('error', 'UNCLOSED_QUOTE', 'CSV 存在未闭合的引号字段，请检查换行与引号后重新导出'))
  }
  if (rowHasContent || row.length > 0 || cell.length > 0) {
    pushRow()
  }

  if (rows.length === 0) {
    return { header: [], rows: [], issues }
  }

  const header = rows[0].map((value) => value.trim())
  const dataRows = rows.slice(1).filter((cells) => !(cells.length === 1 && cells[0].trim() === ''))
  return {
    header,
    rows: dataRows.map((cells) => ({ cells })),
    issues,
  }
}

/** 与 backend/csv_parser.py::_resolve_columns 相同的“最后一次同名出现生效”规则。 */
export function resolveCsvColumns(header: string[]): { textColumn: string | null; idColumn: string | null } {
  const normalized: Record<string, string> = {}
  for (const name of header) {
    normalized[name.trim().toLowerCase()] = name
  }
  let textColumn: string | null = null
  for (const candidate of TEXT_COLUMN_CANDIDATES) {
    if (normalized[candidate] !== undefined) {
      textColumn = normalized[candidate]
      break
    }
  }
  let idColumn: string | null = null
  for (const candidate of ID_COLUMN_CANDIDATES) {
    if (normalized[candidate] !== undefined) {
      idColumn = normalized[candidate]
      break
    }
  }
  return { textColumn, idColumn }
}

/**
 * 解析预览文本并生成结构化检查结果。
 * 只做预览：行数/空评论/超长评论均标注为“前端预览口径”，最终以后端 parsed 为准。
 */
export function analyzeCsvText(input: string): CsvPreview {
  const parsed = parseCsvRaw(input)
  const issues = [...parsed.issues]
  const header = parsed.header

  if (header.length === 0) {
    issues.push(issue('error', 'NO_HEADER', 'CSV 缺少表头，请确认第一行是列名'))
    return {
      header: [], textColumn: null, idColumn: null, rowCount: 0,
      emptyReviewCount: 0, longReviewCount: 0, duplicateTextCount: 0,
      previewRows: [], issues,
    }
  }

  const emptyNames = header.filter((name) => name.length === 0).length
  if (emptyNames > 0) {
    issues.push(issue('warning', 'EMPTY_COLUMN_NAME', `表头有 ${emptyNames} 个空列名，建议补齐后再上传`))
  }
  const counts = new Map<string, number>()
  for (const name of header) counts.set(name, (counts.get(name) ?? 0) + 1)
  const duplicated = [...counts.entries()].filter(([, count]) => count > 1).map(([name]) => name)
  if (duplicated.length > 0) {
    issues.push(issue(
      'warning',
      'DUPLICATE_COLUMN',
      `表头存在重复列名：${duplicated.join('、')}。后端会按最后一个同名列读取，请确认不会造成数据错列`,
    ))
  }

  const { textColumn, idColumn } = resolveCsvColumns(header)
  if (textColumn === null) {
    issues.push(issue(
      'error',
      'NO_TEXT_COLUMN',
      `未识别到评论文本列。支持列名：${TEXT_COLUMN_CANDIDATES.join(' / ')}`,
    ))
  }

  const rowCount = parsed.rows.length
  if (rowCount > CSV_LIMITS.maxRows) {
    issues.push(issue(
      'error',
      'TOO_MANY_ROWS',
      `前端预览到 ${rowCount} 行，超过后端 ${CSV_LIMITS.maxRows.toLocaleString('en-US')} 行上限；后端只会处理前 ${CSV_LIMITS.maxRows.toLocaleString('en-US')} 行`,
    ))
  }

  let emptyReviewCount = 0
  let longReviewCount = 0
  const seenTexts = new Set<string>()
  let duplicateTextCount = 0
  const previewRows: CsvPreviewRow[] = []

  parsed.rows.forEach((row, index) => {
    const textIndex = textColumn === null ? -1 : header.indexOf(textColumn)
    const idIndex = idColumn === null ? -1 : header.indexOf(idColumn)
    const rawText = textIndex >= 0 ? (row.cells[textIndex] ?? '') : ''
    const rawId = idIndex >= 0 ? (row.cells[idIndex] ?? '').trim() : ''
    const reviewId = rawId || `R${String(index + 1).padStart(4, '0')}`

    if (!rawText.trim()) emptyReviewCount += 1
    if (rawText.length > CSV_LIMITS.maxTextLength) longReviewCount += 1
    const trimmed = rawText.trim()
    if (trimmed) {
      if (seenTexts.has(trimmed)) duplicateTextCount += 1
      else seenTexts.add(trimmed)
    }
    if (index < 5) previewRows.push({ reviewId, text: rawText })
    if (row.cells.length !== header.length) {
      issues.push(issue(
        'warning',
        'ROW_WIDTH',
        `第 ${index + 1} 行有 ${row.cells.length} 列，表头为 ${header.length} 列；后端按列名读取，缺失列会按空值处理`,
      ))
    }
  })

  if (emptyReviewCount > 0) {
    issues.push(issue('warning', 'EMPTY_REVIEWS', `预览到 ${emptyReviewCount} 条空评论，后端会跳过这些行`))
  }
  if (longReviewCount > 0) {
    issues.push(issue(
      'warning',
      'LONG_REVIEWS',
      `预览到 ${longReviewCount} 条超过 ${CSV_LIMITS.maxTextLength} 字符的评论，后端会跳过这些行`,
    ))
  }
  if (duplicateTextCount > 0) {
    issues.push(issue('warning', 'DUPLICATE_REVIEWS', `预览到 ${duplicateTextCount} 条重复评论文本；后端不会自动去重`))
  }

  return {
    header,
    textColumn,
    idColumn,
    rowCount,
    emptyReviewCount,
    longReviewCount,
    duplicateTextCount,
    previewRows,
    issues,
  }
}

/** 严格 UTF-8（含 BOM）解码；编码不合法时返回错误，不静默替换。 */
export function decodeCsvBytes(buffer: ArrayBuffer): { text: string; encoding: 'utf-8-sig' | 'utf-8'; error: string | null } {
  const bytes = new Uint8Array(buffer)
  const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return { text, encoding: hasBom ? 'utf-8-sig' : 'utf-8', error: null }
  } catch {
    return { text: '', encoding: hasBom ? 'utf-8-sig' : 'utf-8', error: 'CSV 编码不支持：请保存为 UTF-8 或 UTF-8-SIG' }
  }
}

/** 只检查文件元信息（扩展名 / 空文件 / 大小），可在读取文本前调用。 */
export function checkCsvFileMeta(file: { name: string; size: number }): CsvIssue[] {
  const issues: CsvIssue[] = []
  const nameError = checkCsvFileName(file.name)
  if (nameError) issues.push(issue('error', 'BAD_EXTENSION', nameError))
  if (file.size <= 0) issues.push(issue('error', 'EMPTY_FILE', '文件为空，请选择包含评论数据的 CSV'))
  if (file.size > CSV_LIMITS.maxFileBytes) {
    issues.push(issue(
      'error',
      'FILE_TOO_LARGE',
      `文件超过后端 ${(CSV_LIMITS.maxFileBytes / 1024 / 1024).toFixed(0)} MB 上限，请拆分后再上传`,
    ))
  }
  return issues
}

/** 汇总文件级检查 + 文本预览；任何 error 都应阻止上传。 */
export function checkCsvFile(file: { name: string; size: number }, text: string): CsvFileCheck {
  const issues = checkCsvFileMeta(file)
  const preview = analyzeCsvText(text)
  issues.push(...preview.issues)
  return {
    ok: !issues.some((item) => item.level === 'error'),
    issues,
    preview: preview.header.length > 0 ? preview : null,
  }
}

/** 真正可下载的 CSV 格式模板（不是占位按钮）。示例内容明确标注为格式示例。 */
export function buildTemplateCsv(): string {
  const rows = [
    ['review_id', 'text'],
    ['EXAMPLE-1', 'The food was delicious and the service was friendly.'],
    ['EXAMPLE-2', 'The restaurant was nice but the waiting time was too long.'],
  ]
  return `\ufeff${rows.map((cells) => cells.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\r\n')}\r\n`
}
