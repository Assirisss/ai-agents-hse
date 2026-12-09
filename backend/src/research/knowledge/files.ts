import { constants } from 'node:fs'
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { maxBytes, mimeTypes } from './chunk.js'
import { ResearchError } from '../../trends/schema.js'
import type { KnowledgeStore } from './store.js'
import type { Request } from '../schema.js'

export async function extractFile(filename: string, bytes: Buffer, signal?: AbortSignal): Promise<string> {
  if (bytes.length > maxBytes) throw new ResearchError('Файл превышает 2 МиБ.', 413)
  const ext = extname(filename).toLowerCase()
  signal?.throwIfAborted()
  try {
    if (ext === '.pdf') {
      const { getDocumentProxy } = await import('unpdf')
      const pdf = await getDocumentProxy(Uint8Array.from(bytes))
      try {
        const pages: string[] = []
        let size = 0
        for (let n = 1; n <= pdf.numPages; n++) {
          signal?.throwIfAborted()
          const page = await pdf.getPage(n)
          const content = await page.getTextContent()
          const text = content.items.flatMap(i => 'str' in i ? [i.str] : []).join(' ')
          size += Buffer.byteLength(text) + 1
          if (size > maxBytes) throw new ResearchError('Извлечённый текст превышает 2 МиБ.', 413)
          pages.push(text)
          page.cleanup()
        }
        const text = pages.join('\n').trim()
        if (!text) throw new ResearchError('В PDF нет текстового слоя. Распознайте скан с помощью OCR и загрузите снова.')
        return text
      } finally { await pdf.loadingTask.destroy() }
    }
    if (ext === '.docx') {
      const { extractRawText } = await import('mammoth')
      const { value } = await extractRawText({ buffer: bytes })
      if (!value.trim()) throw new ResearchError('В DOCX нет текста.')
      return value
    }
    return bytes.toString('utf8')
  } catch (err) {
    signal?.throwIfAborted()
    if (err instanceof ResearchError) throw err
    throw new ResearchError('Не удалось прочитать файл ' + ext + '. Проверьте формат и защиту паролем.')
  }
}

export async function uploadText(doc: { filename: string; content?: string; contentBase64?: string }, signal?: AbortSignal) {
  if (doc.contentBase64) {
    const bytes = Buffer.from(doc.contentBase64, 'base64')
    if (bytes.toString('base64') !== doc.contentBase64) throw new ResearchError('Некорректный contentBase64.')
    return extractFile(doc.filename, bytes, signal)
  }
  if (/\.(?:pdf|docx)$/iu.test(doc.filename)) throw new ResearchError('Для PDF и DOCX передайте contentBase64.')
  return doc.content!
}

function contains(root: string, path: string) {
  const rel = relative(root, path)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

export async function indexFiles(store: KnowledgeStore, roots: string[], targets: string[], profileId: string, domain: Request['domain']) {
  if (!roots.length) throw new ResearchError('Задайте каталоги через RESEARCH_DOC_ROOTS.')
  const allowed = await Promise.all(roots.map(async root => {
    const path = await realpath(root)
    if (!(await stat(path)).isDirectory()) throw new ResearchError('Корень индексации должен быть каталогом.')
    return path
  }))
  const results = []
  const visited = new Set<string>()
  const pending = targets.length ? targets.map(target => {
    const path = resolve(target)
    const rootIndex = roots.findIndex(root => contains(resolve(root), path))
    return rootIndex < 0 ? path : resolve(allowed[rootIndex], relative(resolve(roots[rootIndex]), path))
  }) : [...allowed]
  while (pending.length) {
    const path = pending.pop()!
    if (visited.has(path)) continue
    visited.add(path)
    if (!allowed.some(root => contains(root, path))) throw new ResearchError('Путь выходит за пределы разрешённых корней.')
    if (await realpath(path) !== path) throw new ResearchError('Символическая ссылка в пути индексации запрещена.')
    const info = await lstat(path)
    if (info.isDirectory()) {
      for (const item of await readdir(path, { withFileTypes: true })) {
        if (item.isDirectory() || (item.isFile() && mimeTypes[extname(item.name).toLowerCase()])) pending.push(resolve(path, item.name))
      }
      continue
    }
    if (!info.isFile()) throw new ResearchError('Укажите обычный файл.')
    if (!mimeTypes[extname(path).toLowerCase()]) throw new ResearchError('Формат файла не поддерживается.', 415)
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const actual = await handle.stat()
      if (!actual.isFile() || actual.dev !== info.dev || actual.ino !== info.ino || await realpath(path) !== path) throw new ResearchError('Файл изменился при открытии. Повторите индексацию.')
      if (actual.size > maxBytes) throw new ResearchError('Файл превышает 2 МиБ.', 413)
      // Read from the verified descriptor and cap growth after stat().
      const buffer = Buffer.alloc(actual.size + 1)
      let bytes = 0
      while (bytes < buffer.length) {
        const { bytesRead } = await handle.read(buffer, bytes, buffer.length - bytes, bytes)
        if (!bytesRead) break
        bytes += bytesRead
      }
      if (bytes !== actual.size) throw new ResearchError('Размер файла изменился. Повторите индексацию.')
      results.push(await store.index({ profileId, domain, title: basename(path), origin: path, provenance: { origin: 'user', savedBy: 'cli' }, filename: path, content: await extractFile(path, buffer.subarray(0, bytes)) }))
    } finally { await handle.close() }
  }
  return results
}
