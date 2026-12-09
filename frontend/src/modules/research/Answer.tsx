import { Fragment, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import type { Claim, ResearchResult } from '../../../../shared/research'
import { Citation } from './Sources'

const markers = { read: '', excerpt: 'по выдержке', computed: 'рассчитано', document: 'из ваших документов' }
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'))
const plain = (text: string) => text.replace(/\*\*|__/g, '')

export function Answer({ result, open }: { result: ResearchResult; open: (id: string) => void }) {
  const numbers = new Map(result.sources.map((s, i) => [s.id, i + 1]))
  const shown = new Set<Claim>()
  function enrich(line: string) {
    const text = plain(line)
    const matched = result.claims.filter(c => text.includes(plain(c.text)))
    if (matched.some(c => c.support === 'excerpt' && !c.text.startsWith('По данным поисковой выдачи'))) {
      line = line.replace(/^([-*] )?По данным поисковой выдачи — /u, '$1')
    }
    const missing = [...new Set(matched.flatMap(c => c.sourceIds))].filter(id => numbers.has(id) && !line.includes('[' + id + ']'))
    const withRefs = [line, ...missing.map(id => '[' + id + ']')].join(' ')
    const marked = new Set<Claim>()
    return withRefs.replace(/\[([^\]\n]+)\]/g, (match, id: string, offset: number) => {
      const n = numbers.get(id)
      if (!n) return match
      const candidates = result.claims.filter(c => c.sourceIds.includes(id))
      const before = plain(withRefs.slice(0, offset))
      const claim = matched.filter(c => c.sourceIds.includes(id) && before.includes(plain(c.text)))
        .sort((a, b) => before.lastIndexOf(plain(b.text)) - before.lastIndexOf(plain(a.text)))[0] ?? (candidates.length === 1 ? candidates[0] : undefined)
      const index = claim ? result.claims.indexOf(claim) : -1
      const badge = claim?.support && markers[claim.support] && !marked.has(claim) ? ' [метка](#rs-support-' + index + ')' : ''
      if (claim) { shown.add(claim); marked.add(claim) }
      return '[' + n + '](#rs-cite-' + n + '-' + index + ')' + badge
    })
  }
  function markdown(text: string, inline = false) {
    return <Markdown skipHtml disallowedElements={['img']} components={{
      p: ({ children }) => inline ? <>{children}</> : <p>{children}</p>,
      a: ({ href, children }) => {
        const cite = /^#rs-cite-(\d+)-(-?\d+)$/.exec(href ?? '')
        const source = cite && result.sources[Number(cite[1]) - 1]
        if (cite && source) {
          const quote = result.claims[Number(cite[2])]?.quotes.find(q => q.sourceId === source.id)?.quote
          return <Citation source={source} number={Number(cite[1])} quote={quote} open={() => open(source.id)}/>
        }
        const support = /^#rs-support-(\d+)$/.exec(href ?? '')
        if (support) return <small className="rs-support">{markers[result.claims[Number(support[1])]?.support ?? 'read']}</small>
        return href && /^https?:\/\//i.test(href) ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <>{children}</>
      },
    }}>{text}</Markdown>
  }
  const lines = (result.answer || result.stopReason).replace(/^• /gm, '- ').split(/\r?\n/)
  const blocks: ReactNode[] = []
  let prose: string[] = []
  function flush() {
    if (prose.length) blocks.push(<Fragment key={blocks.length}>{markdown(prose.map(enrich).join('\n'))}</Fragment>)
    prose = []
  }
  for (let i = 0; i < lines.length; i++) {
    const header = cells(lines[i])
    const separator = cells(lines[i + 1] ?? '')
    if (header.length < 2 || header.length !== separator.length || !separator.every(cell => /^:?-{3,}:?$/.test(cell))) {
      prose.push(lines[i])
      continue
    }
    flush()
    const rows: string[][] = []
    i++
    while (i + 1 < lines.length && lines[i + 1].includes('|') && lines[i + 1].trim()) rows.push(cells(lines[++i]))
    blocks.push(<div className="rs-table-scroll" key={blocks.length}><table><thead><tr>{header.map((cell, j) => <th key={j}>{markdown(enrich(cell), true)}</th>)}</tr></thead>
      <tbody>{rows.map((row, j) => <tr key={j}>{header.map((_, k) => <td key={k}>{markdown(enrich(row[k] ?? ''), true)}</td>)}</tr>)}</tbody></table></div>)
  }
  flush()
  const remaining = result.claims.filter(c => !shown.has(c) && c.sourceIds.some(id => numbers.has(id)))
  return <div className="rs-answer">{blocks}{remaining.length > 0 && <div className="rs-basis"><small>Основания ответа</small>
    {remaining.map((c, i) => <div key={i}>{markdown(enrich(c.text))}</div>)}</div>}</div>
}
