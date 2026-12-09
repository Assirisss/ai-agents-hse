import { stem } from './terms.js'

export function ftsQuery(query: string) {
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])]
  return terms.slice(0, 40).map(word => {
    const root = stem(word)
    return root !== word ? '"' + root + '"*' : '"' + word + '"'
  }).join(' OR ')
}

export function rrf(...lists: string[][]): string[] {
  const scores = new Map<string, number>()
  for (const list of lists) {
    for (const [i, id] of [...new Set(list)].entries()) scores.set(id, (scores.get(id) || 0) + 1 / (60 + i + 1))
  }
  return [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => id)
}

export interface VectorIndex {
  rank(query: Float32Array, candidates: Iterable<{ id: string; vector: Uint8Array }>, k: number): string[]
}
export class ExactVectorIndex implements VectorIndex {
  rank(query: Float32Array, candidates: Iterable<{ id: string; vector: Uint8Array }>, k: number) {
    const scores: { id: string; score: number }[] = []
    for (const { id, vector } of candidates) {
      if (vector.byteLength !== query.byteLength) continue
      const data = new DataView(vector.buffer, vector.byteOffset, vector.byteLength)
      const score = query.reduce((sum, value, i) => sum + value * data.getFloat32(i * 4, true), 0)
      if (score > 0) scores.push({ id, score })
    }
    return scores.sort((a, b) => b.score - a.score).slice(0, k).map(item => item.id)
  }
}

export interface Reranker { rank(query: string, ids: string[]): Promise<string[]> }
export class IdentityReranker implements Reranker {
  async rank(_query: string, ids: string[]) { return ids }
}
