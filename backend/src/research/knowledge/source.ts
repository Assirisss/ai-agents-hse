import { canonicalUrl } from '../../trends/ranking.js'
import type { SourceHit } from '../connectors/types.js'
import { maxAgentBytes } from '../schema.js'

// Production readers return cleaned article text. Never substitute a search snippet,
// generated answer, graph record, or model-provided body for that text.
export function savablePage(hit: SourceHit) {
  if (!['web', 'news', 'paper'].includes(hit.kind) || !hit.read || hit.readable === false ||
      hit.documentId || hit.origin || hit.aggregate || hit.evidenceRefs || !hit.url || !hit.text?.trim()) return
  // PublicSearch.parsePage caps the cleaned body at 12,000 UTF-16 units.
  // Older snapshots have no truncation flag either. At the boundary we cannot
  // distinguish a complete page from a prefix, so keep it citation-only.
  if (hit.text.length === 12_000) return
  const url = canonicalUrl(hit.url)
  if (!url || url.length > 2048 || Buffer.byteLength(hit.text) > maxAgentBytes) return
  const { hostname, username, password } = new URL(url)
  if (username || password || /(^|\.)news\.google\.[a-z.]+$/i.test(hostname)) return
  return { title: hit.title, content: hit.text.trim(), sourceUrl: url, publishedAt: hit.publishedAt }
}
