import { createHash } from 'node:crypto'
import type { SourceHit } from '../connectors/types.js'
import type { Request } from '../schema.js'

export type Domain = Request['domain']
export const traversalLimits = {
  quick: { seeds: 3, hops: 2, branch: 4, groups: 3 },
  standard: { seeds: 5, hops: 2, branch: 8, groups: 4 },
  deep: { seeds: 6, hops: 2, branch: 10, groups: 6 },
}
export type TraversalLimits = typeof traversalLimits.standard
export type Attrs = Record<string, string | number | boolean>
export type Node = { type: string; name: string; key?: string; aliases?: string[]; attrs?: Attrs }
export type Link = { from: Node; relation: string; to: Node; quote?: string }
export type Contribution = { domain: Domain; hit: SourceHit; root: Node; links: Link[] }
export const digest = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)
export const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[«»"“”]/gu, '').trim().replace(/\s+/gu, ' ')
const equivalents = new Map([['ml', 'машинное обучение'], ['ии', 'искусственный интеллект'], ['ai', 'искусственный интеллект']])
export const canonical = (name: string) => equivalents.get(normalize(name)) || normalize(name)
export function nameAliases(name: string) {
  const normal = canonical(name)
  return [name, normal, ...[...equivalents].filter(([, value]) => value === normal).map(([alias]) => alias)]
}
export const nodeId = (profile: string, domain: Domain, node: Node) => digest(profile, domain, node.type, node.key ?? canonical(node.name))
export interface Entity { id: string; profileId: string; domain: Domain; type: string; name: string; normalizedName: string; aliases: string[]; attrs: Attrs; sourceRef: string }
export interface Edge { id: string; fromId: string; toId: string; relation: string; evidenceRef: string; weight: number }

