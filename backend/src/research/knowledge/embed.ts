import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { readLimitedText } from '../../trends/http.js'
import { retryTransient } from '../retry.js'
import { isLocalOllama } from '../../trends/planner.js'
import { z } from 'zod'

export type EmbeddingKind = 'query' | 'passage'
export interface Embedder {
  readonly model: string
  readonly dim: number
  embed(texts: string[], kind: EmbeddingKind, signal?: AbortSignal): Promise<Float32Array[]>
}

function unit(vector: Float32Array) {
  const norm = Math.sqrt(vector.reduce((sum, n) => sum + n * n, 0))
  if (norm) for (let i = 0; i < vector.length; i++) vector[i] /= norm
  return vector
}

export class HashingEmbedder implements Embedder {
  readonly model = 'hash-trigrams-v1'
  readonly dim = 384
  async embed(texts: string[], _kind: EmbeddingKind = 'passage') {
    return texts.map(text => {
      const vector = new Float32Array(this.dim)
      for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) {
        const padded = '^' + word + '$'
        for (let i = 0; i + 2 < padded.length; i++) {
          const hash = createHash('sha256').update(padded.slice(i, i + 3)).digest()
          vector[hash.readUInt16LE() % this.dim] += hash[2] % 2 ? 1 : -1
        }
      }
      return unit(vector)
    })
  }
}

async function loadE5() {
  const { pipeline } = await import('@huggingface/transformers')
  return pipeline('feature-extraction', 'Xenova/multilingual-e5-small', {
    dtype: 'q8', device: 'cpu', cache_dir: resolve('data/research-models'),
  })
}
export class TransformersEmbedder implements Embedder {
  readonly model = 'Xenova/multilingual-e5-small'
  readonly dim = 384
  private extractor?: ReturnType<typeof loadE5>
  async embed(texts: string[], kind: EmbeddingKind, signal?: AbortSignal) {
    const extract = await (this.extractor ??= loadE5().catch(error => { this.extractor = undefined; throw error }))
    signal?.throwIfAborted()
    const tensor = await extract(texts.map(text => kind + ': ' + text), { pooling: 'mean', normalize: true })
    try { return (tensor.tolist() as number[][]).map(row => Float32Array.from(row)) }
    finally { tensor.dispose() }
  }
}

export class OllamaEmbedder implements Embedder {
  readonly dim = 1024
  constructor(readonly model = 'bge-m3', private base = 'http://127.0.0.1:11434', private fetcher = fetch) {
    if (!isLocalOllama(base))
      throw new Error('Для эмбеддингов укажите адрес локальной Ollama.')
  }
  async embed(texts: string[], _kind: EmbeddingKind = 'passage', outer?: AbortSignal) {
    const signal = AbortSignal.any([AbortSignal.timeout(20000), ...(outer ? [outer] : [])])
    const response = await retryTransient(async () => {
      const res = await this.fetcher(new URL('/api/embed', this.base), {
        method: 'POST', redirect: 'error', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.model, input: texts }),
      })
      if (!res.ok) { await res.body?.cancel(); throw new Error(`Ollama embed HTTP ${res.status}`) }
      return res
    }, signal)
    const data = z.object({ embeddings: z.array(z.array(z.number()).length(this.dim)).length(texts.length) })
      .parse(JSON.parse(await readLimitedText(response, 2_000_000)))
    return data.embeddings.map(row => unit(Float32Array.from(row)))
  }
}

export function configuredEmbedder(): Embedder | undefined {
  switch (process.env.RESEARCH_EMBEDDER || 'transformers') {
    case 'none': return undefined
    case 'ollama': return new OllamaEmbedder('bge-m3', process.env.TREND_LLM_URL)
    case 'transformers': return new TransformersEmbedder()
    default: throw new Error('RESEARCH_EMBEDDER должен быть transformers, ollama или none')
  }
}
