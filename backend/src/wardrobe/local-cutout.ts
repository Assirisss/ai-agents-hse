import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { PhotoProcessingError, type BackgroundRemover, type PhotoJob } from './photos.js'

const modelPath = fileURLToPath(new URL('../../models/u2netp/u2netp.onnx', import.meta.url))
const devSource = import.meta.url.endsWith('.ts')
const workerPath = fileURLToPath(new URL(devSource ? './local-cutout-worker.ts' : './local-cutout-worker.js', import.meta.url))
const maxPixels = 40_000_000
const formats: Record<string, string> = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' }

function cutout(bytes: Buffer, path: string, signal: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const args = [...(devSource ? ['--import', 'tsx'] : []), workerPath, path]
    const child = spawn(process.execPath, args, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      env: { NODE_ENV: process.env.NODE_ENV, MALLOC_ARENA_MAX: '2' }, stdio: ['pipe', 'pipe', 'ignore'] })
    const buffers: Buffer[] = []
    let size = 0
    let failure: Error | undefined
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 5 * 1024 * 1024) child.kill()
      else buffers.push(chunk)
    })
    child.stdin.on('error', () => { /* Early worker failure is reported on close. */ })
    child.on('error', error => { failure = error })
    child.on('close', code => {
      if (failure) reject(failure)
      else if (code === 0 && buffers.length && size <= 5 * 1024 * 1024) resolve(Buffer.concat(buffers))
      else if (code === 2) reject(new PhotoProcessingError('На фото не удалось отделить вещь от фона.', 422))
      else reject(new Error('Background removal worker failed'))
    })
    child.stdin.end(bytes)
  })
}

type LocalJob = { state: PhotoJob; expires: number; result?: Buffer; controller: AbortController }

/** Bundled CPU cutout. The model loads on first use and photo bytes stay on the application server. */
export class LocalCutout implements BackgroundRemover {
  readonly provider = 'u2netp'
  readonly configured: boolean
  private active = false
  private readonly jobs = new Map<string, LocalJob>()

  constructor(private readonly path = modelPath) { this.configured = existsSync(path) }

  private readJob(id: string) {
    const job = this.jobs.get(id)
    if (!job || job.expires < Date.now()) {
      this.jobs.delete(id)
      throw new PhotoProcessingError('Задача не найдена или срок её хранения истёк. Запустите обработку снова.', 404)
    }
    return job
  }

  async start(bytes: Buffer, contentType: string): Promise<PhotoJob> {
    if (!this.configured) throw new PhotoProcessingError('Модель удаления фона недоступна.', 503)
    if (this.active) throw new PhotoProcessingError('Обработчик занят. Попробуйте чуть позже.', 429)
    this.active = true
    try {
      const meta = await sharp(bytes, { limitInputPixels: maxPixels, sequentialRead: true }).metadata()
      if (!meta.width || !meta.height || meta.format !== formats[contentType] || (meta.pages ?? 1) > 1) throw new Error('Unsupported image')
    } catch {
      this.active = false
      throw new PhotoProcessingError('Не удалось открыть фото. Нужен неподвижный JPG, PNG или WebP до 40 мегапикселей.', 422)
    }
    for (const [id, job] of this.jobs) if (job.expires < Date.now()) this.jobs.delete(id)
    // The oldest finished results can be discarded so previews cannot exhaust memory.
    while (this.jobs.size >= 6) this.jobs.delete(this.jobs.keys().next().value!)
    const state: PhotoJob = { id: randomUUID(), status: 'queued' }
    const job: LocalJob = { state, expires: Date.now() + 15 * 60_000, controller: new AbortController() }
    this.jobs.set(state.id, job)
    void this.run(bytes, job)
    return state
  }

  private async run(bytes: Buffer, job: LocalJob) {
    job.state = { ...job.state, status: 'running' }
    try {
      const signal = job.controller.signal
      const result = await cutout(bytes, this.path, signal)
      if (!signal.aborted) {
        job.result = result
        job.state = { ...job.state, status: 'succeeded' }
      }
    } catch (error) {
      if (!job.controller.signal.aborted) job.state = { ...job.state, status: 'failed',
        error: error instanceof PhotoProcessingError ? error.message : 'Не удалось удалить фон. Оригинал фото сохранён.' }
    } finally {
      job.expires = Date.now() + 2 * 60_000
      this.active = false
    }
  }

  async status(id: string) { return this.readJob(id).state }
  async result(id: string) {
    const { result } = this.readJob(id)
    if (!result) throw new PhotoProcessingError('Изображение ещё не готово.', 409)
    return result
  }
  async cancel(id: string) {
    this.readJob(id).controller.abort()
    this.jobs.delete(id)
  }
}
