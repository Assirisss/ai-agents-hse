import { extname } from 'node:path'
import { load } from 'cheerio'
import { ResearchError } from '../../trends/schema.js'

export const mimeTypes: Record<string, string> = {
  '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.md': 'text/markdown', '.txt': 'text/plain', '.html': 'text/html', '.json': 'application/json', '.csv': 'text/csv',
}
export const maxBytes = 2 * 1024 * 1024
export interface Chunk {
  headingPath: string
  text: string
  tokenCount: number
  startOffset: number
  endOffset: number
}

// One estimated token per four UTF-16 units. Offsets refer to the normalized
// extracted text, so slice(startOffset, endOffset) also works in JS clients.
export const estimateTokens = (text: string) => Math.ceil(text.length / 4)
const target = 1440
const overlap = 160
function checkCount(n: number) {
  if (n > 10000) throw new ResearchError('Слишком много фрагментов. Разделите документ на файлы.', 413)
}

function records(content: string, ext: string): string[] {
  if (ext === '.json') {
    let parsed: unknown
    try { parsed = JSON.parse(content) } catch { throw new ResearchError('Некорректный JSON. Передайте объект или массив записей.') }
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    checkCount(rows.length)
    return rows.map(item => JSON.stringify(item))
  }
  // A quoted CSV field may contain both doubled quotes and newlines.
  const rows: string[] = []
  let start = 0
  let quoted = false
  for (let i = 0; i < content.length; i++) {
    if (content[i] === '"') {
      if (quoted && content[i + 1] === '"') i++
      else quoted = !quoted
    } else if (!quoted && content[i] === '\n') {
      if (i > start) rows.push(content.slice(start, i))
      checkCount(rows.length)
      start = i + 1
    }
  }
  if (quoted) throw new ResearchError('Незакрытая кавычка CSV. Проверьте границы полей.')
  if (start < content.length) rows.push(content.slice(start))
  return rows
}

function sectionChunks(body: string, headingPath: string, offset: number): Chunk[] {
  const chunks: Chunk[] = []
  let start = 0
  while (start < body.length) {
    while (start < body.length && /\s/u.test(body[start])) start++
    if (start >= body.length) break
    let end = Math.min(start + target, body.length)
    if (end < body.length) {
      const window = body.slice(start, end)
      // Prefer the largest complete paragraph, then sentence, then word.
      for (const boundary of [/\n\s*\n/g, /[.!?…](?=\s)/gu, /\s/gu]) {
        const last = [...window.matchAll(boundary)].at(-1)
        if (last && last.index >= target * 0.7) { end = start + last.index + last[0].length; break }
      }
      if (/[\uD800-\uDBFF]/.test(body[end - 1])) end--
    }
    const text = body.slice(start, end).trimEnd()
    chunks.push({ headingPath, text, startOffset: offset + start, endOffset: offset + start + text.length, tokenCount: estimateTokens(text) })
    if (end === body.length) break
    start = end - overlap
    const word = body.slice(start, start + 32).search(/\s/u)
    if (word >= 0) start += word + 1
    if (/[\uDC00-\uDFFF]/.test(body[start])) start++
  }
  return chunks
}

export function chunkDocument(filename: string, raw: string) {
  const ext = extname(filename).toLowerCase()
  const mime = mimeTypes[ext]
  if (!mime) throw new ResearchError('Формат не поддерживается. Загрузите MD, TXT, HTML, JSON, CSV, PDF или DOCX.', 415)
  const content = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  let normalized = content
  const chunks: Chunk[] = []
  if (ext === '.json' || ext === '.csv') {
    const rows = records(content, ext)
    normalized = rows.join('\n')
    let offset = 0
    for (const [index, row] of rows.entries()) {
      chunks.push(...sectionChunks(row, `Запись ${index + 1}`, offset))
      checkCount(chunks.length)
      offset += row.length + 1
    }
  } else {
    if (ext === '.html') {
      const $ = load(content)
      $('script,style,nav,iframe,form,noscript').remove()
      $('h1,h2,h3,h4,h5,h6').each((_, el) => { $(el).before('\n' + '#'.repeat(Number(el.tagName[1])) + ' ').after('\n') })
      $('p,div,section,li,br').each((_, el) => { $(el).after('\n\n') })
      normalized = $('body').text()
    }
    let start = 0
    const path: string[] = []
    if (ext !== '.txt') {
      for (const match of normalized.matchAll(/^(#{1,6})[ \t]+(.+)$/gm)) {
        chunks.push(...sectionChunks(normalized.slice(start, match.index), path.filter(Boolean).join(' / '), start))
        checkCount(chunks.length)
        path.length = match[1].length - 1
        path.push(match[2].trim())
        start = match.index + match[0].length
      }
    }
    chunks.push(...sectionChunks(normalized.slice(start), path.filter(Boolean).join(' / '), start))
  }
  if (!chunks.length) throw new ResearchError('Нет текста для индексации. Добавьте содержимое документа.')
  checkCount(chunks.length)
  return { mime, chunks, normalized }
}
