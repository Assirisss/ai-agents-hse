import type { Claim, ResearchSource } from '../../../shared/research.js'
import { stem } from './knowledge/terms.js'
import { verifyQuote } from '../trends/quality.js'
import type { SourceHit } from './connectors/types.js'
import type { Request } from './schema.js'

const stopWords = new Set('что это для про как какие какой какая какое каковы чего чем где когда сколько мне нас у из есть этот этом мне нужно нужен нужна нужны можно и а в на за с по от до ли или каков требуется does the what which why how for and are with our tell about in of is a an to on me my там какой кто чего такое новое latest news what s между between are main для меня мой там же также известно исследований есть ли this that do did many much работает работают works сравни сравните compare differences difference'.split(' '))
export function keywords(q: string) {
  return [...new Set(q.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])].filter(w => !stopWords.has(w))
}
function evidenceTerm(word: string) {
  if (/^(?:дней|дня|день|дни|days?)$/u.test(word)) return 'day'
  if (/^(?:жител|населени|прожива|человек|population|residents?$|inhabitants?$|people$)/u.test(word)) return 'population'
  if (/^(?:столиц|capitals?$)/u.test(word)) return 'capital'
  if (/^(?:хранится|хранятся|хранить|хранение|хранения|stored|storage)$/u.test(word)) return 'storage'
  if (/^(?:цен[ауыые]?|стоимост|стоит$|тариф|price|pricing|costs?$)/u.test(word)) return 'price'
  if (/^(?:лимит|ограничени|квот|limits?|quota|rpm$)/u.test(word)) return 'limit'
  if (/^(?:качеств|точност|бенчмарк|quality|accuracy|benchmark)/u.test(word)) return 'quality'
  return stem(word)
}
export function terms(text: string) { return keywords(text).map(evidenceTerm) }
export function english(question: string) { return !/[а-яё]/iu.test(question) }
export function overlap(query: string, text: string) {
  const tokens = new Set(terms(text))
  return terms(query).filter(term => tokens.has(term)).length
}
export function staysOnTopic(question: string, candidate: string) {
  const required = Math.max(1, Math.min(2, keywords(question).length, keywords(candidate).length))
  if (overlap(question, candidate) < required) return false
  const names = (s: string) => (s.match(/(?:^|(?<=[^\p{L}]))[A-ZА-ЯЁ][\p{L}\d-]+/gu) || []).filter(w => {
    return keywords(w).length && !/^(?:how|which|when|who|why|list|find|what|explain|latest|recent|расскажи|опиши|назови|покажи|найди|укажи|последние)$/iu.test(w)
  })
  const original = names(question)
  return !original.length || names(candidate).every(w => overlap(w, question) > 0) && original.some(w => overlap(w, candidate) > 0)
}
export function supportFor(claim: Claim, hits: SourceHit[]): NonNullable<Claim['support']> {
  const cited = hits.filter(h => claim.sourceIds.includes(h.id))
  if (cited.some(h => h.aggregate || h.evidenceRefs)) return 'computed'
  if (cited.some(h => h.read && ['knowledge', 'memory', 'modules', 'graph'].includes(h.kind))) return 'document'
  return cited.some(h => h.read) ? 'read' : 'excerpt'
}
export function questionParts(question: string) {
  // A comparison has one subject with multiple operands. Splitting on "and" loses the relationship.
  if (/сравн|compare|differences? between|разниц[ау] между/iu.test(question)) {
    const [subject, facets] = question.replace(/[?!]+$/u, '').split(/:\s+/u, 2)
    return facets ? facets.split(/,\s*|\s+(?:и|and)\s+/iu).map(f => f.trim()).filter(Boolean) : [subject.trim()]
  }
  return question.split(/[?;]+|,?\s+(?:а также|и|and)\s+|(?:,\s*|\s+а\s+)(?=(?:как|сколько|кто|что|где|когда|зачем|почему|чем|каков|what|when|how|which))/iu)
    .map(part => part.trim()).filter(Boolean)
}
const segmenter = new Intl.Segmenter('ru', { granularity: 'sentence' })
function sentences(text: string) {
  let fence = ''
  const result: string[] = []
  for (const line of text.split('\n')) {
    const marker = line.trimStart().match(/^(?:`{3,}|~{3,})/u)?.[0]
    if (marker) {
      if (!fence) fence = marker
      else if (marker.startsWith(fence)) fence = ''
      continue
    }
    if (fence || /^(?: {4}|\t)/u.test(line)) continue
    // A list item may end with a separate inline formula. Only its prose is evidence.
    const prose = line.trim().replace(/^[-*+]\s+/u, '').replace(/:\s+`[^`]+`[.;]?$/u, '')
    if (/^(?:you may (?:also )?like|read more|related (?:articles|stories)|subscribe|sign in|advertisement|читайте также|подписаться|войти|содержание|cookie settings)/iu.test(prose)) continue
    if (prose.startsWith('{') && prose.endsWith('}')) {
      for (const pair of prose.matchAll(/"[^"\\]+":(?:"(?:[^"\\]|\\.)*"|-?[\d.]+|true|false)/gu)) if (pair[0].length <= 600) result.push(pair[0])
      continue
    }
    if (prose.includes('|')) {
      if (/\p{L}/u.test(prose) && !/[?`\[\]]/u.test(prose) && prose.length < 600) result.push(prose)
      continue
    }
    for (const { segment } of segmenter.segment(prose)) {
      const quote = segment.trim()
      if (quote.length >= 8 && !/[\[\]<>*]|https?:\/\/|\.\.\.|…/u.test(quote) && !quote.endsWith('?') && quote.length <= 600 && /^[\p{L}\p{N}]/u.test(quote) && !quote.endsWith(':') && !quote.includes('`')) result.push(quote)
    }
  }
  return result
}
export function publicSource({ text: _text, readable: _readable, ...source }: SourceHit): ResearchSource {
  return { ...(source.kind === 'knowledge' && { origin: 'user' as const }), ...source, snippet: source.snippet.slice(0, 500) }
}
export function quoteText(hit: SourceHit) {
  if (hit.read || hit.kind === 'rss') return hit.text || hit.snippet
  return hit.searchSnippet ? hit.snippet : ''
}
const directions = [
  /\b(?:increas\w*|rose|higher|grew|growth|risen)\b|увелич|вырос|возрос|повыс|рост[ае]?\b/iu,
  /\b(?:decreas\w*|fell|lower|declin\w*|dropped|shrank)\b|уменьш|сниз|снижен|сократ|упал/iu,
]
const negation = /(?:^|[^\p{L}])(?:not|never|no|without|cannot|не|нет|без|никогда)(?!\p{L})/iu
const quantity = /\d+(?:[.,]\d+)?/gu
const units = [/\b(?:kg|kilograms?)\b|килограмм|кг/iu, /\b(?:percent|percentage)\b|процент|%/iu, /\b(?:days?)\b|дней|дня|день/iu,
  /\b(?:years?)\b|лет(?!\p{L})|год[ау]?(?!\p{L})/iu, /\b(?:million)\b|млн|миллион/iu, /\b(?:billion)\b|млрд|миллиард/iu,
  /\b(?:USD|dollars?)\b|доллар|\$/iu, /\bRUB\b|рубл|₽/iu]
function consistent(text: string, quotes: string[]) {
  if (quotes.every(q => q === text)) return true
  const quote = quotes.join(' ')
  const normalized = (s: string) => s.replace(/(?<=\p{L}[ -])(XII|XI|X|IX|VIII|VII|VI|V|IV|III|II|I)\b/gu,
    n => String(['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'].indexOf(n))).replace(/(?:\d+,)+\d{3}(?![\d.,])/gu, n => /,\d{3}$/u.test(n) && !n.startsWith('0,') ? n.replaceAll(',', '') : n).replace(/(?<=\d)[\u00a0\u202f ](?=\d{3}(?:\D|$))/gu, '').replace(/(?<=\d),(?=\d)/gu, '.')
  const range = /(?:from|с|от)\s+(\d+(?:[.,]\d+)?)\s*(?:%|кг|kg)?\s+(?:to|до|на)\s+(\d+(?:[.,]\d+)?)/iu
  const change = range.exec(normalized(text))
  if (change && quotes.some(q => {
    const quoted = range.exec(normalized(q))
    return quoted && change[1] === quoted[2] && change[2] === quoted[1] && change[1] !== change[2]
  })) return false
  const values = new Set(normalized(quote).match(quantity))
  if ((normalized(text).match(quantity) || []).some(n => !values.has(n))) return false
  if (units.some(unit => unit.test(text.replace(/(?:19|20)\d{2}\s+год[ау]?/gu, '')) && !unit.test(quote))) return false
  if (directions.some((dir, i) => dir.test(text) && quotes.some(q => directions[1-i].test(q) && !dir.test(q)))) return false
  if (negation.test(text) === negation.test(quote)) return true
  // A translated claim («может не устранить» for "fails to restore") shares no words with its quote, so negation
  // cannot be compared lexically. Numbers, units and direction above still apply.
  const cyrillic = (s: string) => /[а-яё]/iu.test(s)
  if (cyrillic(text) !== quotes.every(cyrillic)) return true
  // A supporting passage can also contain an unrelated negative clause. Compare the closest clause.
  return quotes.some(q => sentences(q).some(sentence => negation.test(sentence) === negation.test(text) && overlap(text, sentence) >= 2))
}

export function checkClaims(claims: Claim[], hits: SourceHit[]) {
  for (const claim of claims) {
    for (const id of claim.sourceIds) {
      if (!hits.some(h => h.id === id)) throw new Error('Неизвестный sourceId. Используйте идентификаторы доступных фрагментов.')
      if (!claim.quotes.some(q => q.sourceId === id)) throw new Error('Приведите дословную цитату для каждого sourceId.')
    }
    for (const q of claim.quotes) {
      const hit = hits.find(h => h.id === q.sourceId)
      verifyQuote(claim.sourceIds, q.sourceId, q.quote, hit ? quoteText(hit) : '')
    }
    if (!consistent(claim.text, claim.quotes.map(q => q.quote))) throw new Error('Вывод меняет число, единицу, отрицание или направление в цитате.')
  }
}

// Treat Roman and Arabic mission/model numbers as equivalent, while keeping neighboring versions distinct.
export function matchesNumberedSubject(question: string, passage: string) {
  const entity = /(?<![\p{L}\d])([A-ZА-ЯЁ][\p{L}]+)[ -]+(\d{1,3}|[IVX]{1,5})(?![\p{L}\d])/u.exec(question)
  if (!entity) return true
  const roman = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII']
  const number = Number(entity[2]) || roman.indexOf(entity[2])
  const label = /^(?:artemis|артемида)$/iu.test(entity[1]) ? '(?:Artemis|Артемид[а-яё]*)' : entity[1]
  const version = [...new Set([entity[2], ...(number > 0 ? [String(number), roman[number]].filter(Boolean) : [])])].join('|')
  return new RegExp('(?<![\\p{L}\\d])' + label + '[\\s‐‑–—-]+(?:' + version + ')(?![\\p{L}\\d])', 'iu').test(passage)
}

export function extractClaims(question: string, hits: SourceHit[], max: number): Claim[] {
  const candidates = hits.flatMap(hit => sentences(quoteText(hit)).map(quote => {
    const counts = new Map<string, number>()
    const tokens = quote.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
    for (const token of tokens) {
      const key = evidenceTerm(token)
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    return { hit, quote, counts, length: tokens.length }
  }))
  if (!candidates.length) return []
  const average = candidates.reduce((sum, c) => sum + c.length, 0) / candidates.length
  const ranked = questionParts(question).map(part => {
    const weights = new Map(terms(part).map(term => {
      const df = candidates.filter(c => c.counts.has(term)).length
      return [term, Math.log(1 + (candidates.length - df + 0.5) / (df + 0.5))]
    }))
    return candidates.map(({ hit, quote, counts, length }) => {
      let score = 0
      for (const [term, weight] of weights) {
        const tf = counts.get(term) ?? 0
        score += weight * tf / (tf + 1.2 * (0.25 + 0.75 * length / average))
      }
      // A numeric threshold or count needs a value as well as matching vocabulary.
      if (/порог|минимум|процент|сколько|threshold|how (?:much|many)/iu.test(part)) {
        if (!/\d|(?:^|\s)(?:один|одну|два|две|тр[ии]|четыре|пять|шесть|семь|восемь|девять|десять|ноль|zero|one|two|three|four|five|six|seven|eight|nine|ten)(?!\p{L})/iu.test(quote)) score = 0
        else score *= 3
      }
      if (/how many.*fail|сколько.*(?:отказ|вышл.*строя)/iu.test(part) && !/fail|отказ|вышл.*строя/iu.test(quote)) score = 0
      if (weights.size >= 2 && [...weights.keys()].filter(t => counts.has(t)).length < 2 && !hit.documentId) score = 0
      if (/сравн|compare|differences? between/iu.test(part)) {
        const named = part.match(/\b[A-Z][a-z][A-Za-z-]*\b/gu)?.filter(t => !/^(?:What|Compare|Which|How|The)$/u.test(t)) || []
        if (named.length && !named.some(t => quote.toLowerCase().includes(t.toLowerCase()))) score = 0
        if (/цен[ау]|price|лимит|limits?/iu.test(part) && /\d/u.test(quote)) score *= 3
      }
      if (!matchesNumberedSubject(part, quote)) score = 0
      if (/климат|climate/iu.test(part) && !/климат|climate|температур|temperature|умеренн/iu.test(quote)) score = 0
      if (/порог|threshold/iu.test(part) && quote.length < 15 && !/порог|threshold/iu.test(quote)) score = 0
      return { hit, quote, score }
    }).filter(c => c.score > 0).sort((a, b) => b.score - a.score)
  })
  const seen = new Set<string>()
  // Give each clause its best quote before filling the remaining output slots.
  const best = [...ranked.flatMap(rows => rows.slice(0, 1)), ...ranked.flat().sort((a, b) => b.score - a.score)]
  return best.flatMap(({ hit, quote }) => {
    if (seen.has(quote)) return []
    seen.add(quote)
    return [{ text: quote, sourceIds: [hit.id], quotes: [{ sourceId: hit.id, quote }] }]
  }).slice(0, max)
}

export function claimAnswers(part: string, claim: Claim, assigned: boolean) {
  const source: SourceHit = { id: 'verified-claim', kind: 'web', read: true, title: '', snippet: claim.text }
  if (extractClaims(part, [source], 1).length) return true
  const numeric = /сколько|how (?:many|much)|процент|threshold/iu.test(part)
  if (numeric && !/\d/u.test(claim.text) && !/два|две|один|семь|two|one|seven/iu.test(claim.text)) return false
  return assigned || overlap(part, claim.text) >= Math.min(2, Math.max(1, terms(part).length))
}

export function assess(questions: string[], hits: SourceHit[]) {
  const parts = [...new Set(questions.flatMap(questionParts))]
  const gaps = parts.filter(q => !extractClaims(q, hits, 1).length).map(q => english(questions[0]) ? 'No supporting passage for “' + q + '”.' : 'Нет подтверждающего фрагмента по вопросу «' + q + '».')
  const coverage = parts.length ? (parts.length - gaps.length) / parts.length : 0
  if (hits.length && hits.every(h => h.kind === 'memory')) gaps.push(english(questions[0]) ? 'Only previous reports are available. Primary evidence is missing.' : 'Доступны только прошлые отчёты. Нужно подтверждение первоисточником.')
  return { sufficient: !gaps.length, gaps, coverage }
}
export function confidence(claims: Claim[], hits: SourceHit[], gaps: string[], question: string, modelAccepted: boolean) {
  const cited = new Set(claims.flatMap(c => c.sourceIds))
  const sources = new Map(hits.map(h => [h.id, h]))
  const primary = hits.filter(h => cited.has(h.id) && quoteText(h) && h.kind !== 'memory')
  if (!primary.length) return 'low'
  if (!modelAccepted || gaps.some(g => /нет подтверждающего|no supporting passage|coverage could not|полнота ответа/iu.test(g))) return 'medium'
  const origin = (h: SourceHit) => h.publisherId || h.documentId || (h.url && new URL(h.url).hostname.replace(/^www\./, '')) || h.id
  const corroborated = (c: Claim) => {
    const cited = c.sourceIds.flatMap(id => sources.get(id) || []).filter(h => primary.includes(h))
    return new Set(cited.map(origin)).size >= 2 && new Set(cited.map(h => h.title.toLowerCase())).size >= 2
  }
  if (claims.some(c => supportFor(c, hits) === 'excerpt' && !corroborated(c))) return 'medium'
  const readOrigins = new Set(primary.filter(h => h.read).map(origin))
  const covered = questionParts(question).every(part => claims.some(c => {
    const tokens = new Set(c.quotes.flatMap(q => terms(q.quote)))
    return terms(part).length > 0 && terms(part).every(t => tokens.has(t))
  }))
  return claims.every(corroborated) || readOrigins.size >= 2 && covered ? 'high' : 'medium'
}

export function modelPassage(hit: SourceHit, questions: string[]) {
  const passages = hit.passages?.length ? hit.passages : [{ text: quoteText(hit), startOffset: hit.startOffset ?? 0 }]
  const query = questions.join('? ')
  const passage = [...passages].sort((a,b) => overlap(query, b.text) - overlap(query, a.text))[0]
  const raw = passage.text
  const best = raw.length > 1400 ? extractClaims(query, [{ ...hit, text: raw }], 1)[0]?.quotes[0].quote : undefined
  const start = best ? Math.max(0, raw.indexOf(best) - 240) : 0
  return { text: raw.slice(start, start + 1400), startOffset: passage.startOffset + start }
}
export function quotationChoices(excerpt: string, query: string) {
  const quotes = sentences(excerpt)
  return quotes.map((quote, index) => ({ quote, index, score: overlap(query, quote) }))
    .sort((a,b) => b.score - a.score || a.index - b.index).slice(0, 6).map(row => row.quote)
}
export function renderAnswer(claims: Claim[], output: Request['output'], question = 'Вопрос') {
  const en = english(question)
  if (!claims.length) return en ? 'No answer was found in the available sources.' : 'В доступных источниках ответ не найден.'
  return claims.map((c, i) => {
    const refs = c.sourceIds.map(id => '[' + id + ']').join(' ')
    if (output === 'report') return `### ${en ? 'Finding' : 'Вывод'} ${i + 1}\n\n${c.text} ${refs}\n\n` + c.quotes.map(q => '> ' + q.quote).join('\n')
    return (output === 'facts' ? '• ' : '') + c.text + ' ' + refs
  }).join(output === 'facts' ? '\n' : '\n\n')
}
