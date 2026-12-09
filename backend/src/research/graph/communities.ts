import { digest, type Edge, type Entity } from './types.js'

export function communities(nodes: Entity[], edges: Edge[]) {
  // Asynchronous label propagation. Keep the current label on ties.
  const order = [...nodes].sort((a, b) => a.normalizedName.localeCompare(b.normalizedName, 'ru') || a.type.localeCompare(b.type) || a.id.localeCompare(b.id))
  const adjacent = new Map(nodes.map(n => [n.id, [] as { id: string; weight: number }[]]))
  const label = new Map(order.map((n, i) => [n.id, i]))
  for (const edge of edges) {
    adjacent.get(edge.fromId)!.push({ id: edge.toId, weight: edge.weight })
    adjacent.get(edge.toId)!.push({ id: edge.fromId, weight: edge.weight })
  }
  for (let pass = 0; pass < 24; pass++) {
    let changed = false
    for (const n of order) {
      const votes = new Map<number, number>()
      for (const e of adjacent.get(n.id)!) {
        const key = label.get(e.id)!
        votes.set(key, (votes.get(key) || 0) + e.weight)
      }
      let winner = label.get(n.id)!, score = votes.get(winner) || 0
      for (const [key, count] of [...votes].sort((a, b) => a[0] - b[0])) if (count > score) { winner = key; score = count }
      if (label.get(n.id) !== winner) { label.set(n.id, winner); changed = true }
    }
    if (!changed) break
  }
  const groups = new Map<number, Entity[]>(), relations = new Map<number, Edge[]>()
  for (const n of order) {
    const key = label.get(n.id)!
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(n)
  }
  for (const edge of edges) {
    const key = label.get(edge.fromId)!
    if (key !== label.get(edge.toId)) continue
    if (!relations.has(key)) relations.set(key, [])
    relations.get(key)!.push(edge)
  }
  return [...groups].map(([key, members]) => {
    const links = relations.get(key) || []
    const memberIds = members.map(n => n.id).sort()
    const ranked = [...members].sort((a, b) => Number(a.type === 'date') - Number(b.type === 'date') || adjacent.get(b.id)!.length - adjacent.get(a.id)!.length)
    const names = [...new Set(ranked.map(n => n.name))].slice(0, 6)
    const counts = new Map<string, number>()
    for (const e of links) counts.set(e.relation, (counts.get(e.relation) || 0) + 1)
    const types = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([r, n]) => r + ' (' + n + ')')
    const dates = members.flatMap(n => n.type === 'date' ? [n.name] : typeof n.attrs.date === 'string' && n.attrs.date ? [n.attrs.date] : []).sort()
    const summary = [names.join(', ') + '.', 'Сущностей ' + members.length + ', внутренних связей ' + links.length + '.',
      types.length && 'Связи — ' + types.join(', ') + '.', dates.length && 'Даты ' + dates[0] + ' — ' + dates.at(-1) + '.'].filter(Boolean).join(' ')
    const refs = [...new Set([...ranked.map(n => n.sourceRef), ...links.map(e => e.evidenceRef)])]
    return { id: digest(...memberIds), domain: members[0].domain, memberIds, summary, refs }
  })
}

