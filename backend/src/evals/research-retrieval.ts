// Offline document-level relevance judgments. No-answer queries have no ideal
// ranking and are reported separately rather than padded with perfect scores.
import { KnowledgeStore } from '../research/knowledge/store.js'
import { HashingEmbedder, TransformersEmbedder } from '../research/knowledge/embed.js'

const corpus = [
  ['plan-ics', 'Календарь', 'PLN-104. Повторяющиеся встречи экспортируются в iCalendar с полем RRULE. Calendar export preserves recurring events.'],
  ['plan-inbox', 'Входящие задачи', 'PLN-210. Разбор входящих сохраняет черновик дела до подтверждения. Task inbox accepts unsorted notes.'],
  ['plan-zone', 'Часовой пояс', 'TZ-17. Напоминание хранит часовой пояс события. Reminder time zone follows the calendar event.'],
  ['fin-receipt', 'Разбор чека', 'FIN-312. Строки чека распределяются по категориям расходов. Receipt items need confirmation before posting.'],
  ['fin-budget', 'Лимит категории', 'FIN-209. Месячный бюджет задаёт лимит расходов на категорию. Monthly spending cap uses calendar months.'],
  ['fin-retry', 'Повтор платежа', 'PAY-409. Ключ идемпотентности предотвращает двойное списание. Duplicate payment retries use the same idempotency key.'],
  ['health-sleep', 'Дневник сна', 'SLP-72. Интервал сна может пересекать полночь. Sleep duration counts the minutes across midnight.'],
  ['health-load', 'Нагрузка тренировки', 'GYM-42. Объём подхода равен весу, умноженному на повторы. Training volume multiplies repetitions by weight.'],
  ['health-food', 'Запись питания', 'NTR-25. Дневник питания учитывает массу порции. Meal log records serving weight in grams.'],
  ['wear-layer', 'Слои одежды', 'WRD-115. Между рубашкой и курткой можно добавить тёплый свитер. Layering an outfit adds insulation.'],
  ['wear-photo', 'Фотография вещи', 'IMG-81. Удаление фона сохраняет прозрачный канал изображения. Background removal retains the alpha channel.'],
  ['wear-history', 'История носки', 'WRD-307. Календарь образов отмечает даты носки вещей. Outfit history records when a garment was worn.'],
] as const
const examples: [string, string[]][] = [
  ['PLN-104', ['plan-ics']], ['How do I export repeating appointments?', ['plan-ics']],
  ['Что сохраняет разбор входящих?', ['plan-inbox']], ['Where do unsorted task notes go?', ['plan-inbox']],
  ['TZ-17', ['plan-zone']], ['Какой часовой пояс использует напоминание?', ['plan-zone']],
  ['FIN-312', ['fin-receipt']], ['Как учитывать покупки из кассового чека?', ['fin-receipt']],
  ['Что ограничивает траты за месяц?', ['fin-budget']], ['monthly cap on spending', ['fin-budget']],
  ['PAY-409', ['fin-retry']], ['Как избежать повторного списания денег?', ['fin-retry']],
  ['SLP-72', ['health-sleep']], ['Сон начался до полуночи и закончился утром', ['health-sleep']],
  ['Как считать тренировочный объём?', ['health-load']], ['repetitions times weight', ['health-load']],
  ['Как учесть массу съеденной порции?', ['health-food']], ['Meal log serving weight', ['health-food']],
  ['Что надеть под куртку поверх рубашки?', ['wear-layer']], ['IMG-81', ['wear-photo']],
  ['Which process preserves transparency?', ['wear-photo']], ['Когда я носил этот образ?', ['wear-history']],
  ['Календарь событий и календарь одежды', ['plan-ics', 'wear-history']],
  ['Какие дневники учитывают вес в граммах или нагрузку с весом?', ['health-food', 'health-load']],
  ['Кто автор симфонии Юпитер?', []], ['orbital velocity of Neptune', []],
]
function metrics(list: string[], labels: string[]) {
  const relevant = (k: number) => list.slice(0, k).filter(id => labels.includes(id)).length
  const first = list.findIndex(id => labels.includes(id))
  const dcg = (ids: string[]) => ids.slice(0, 5).reduce((n, id, i) => n + Number(labels.includes(id)) / Math.log2(2 + i), 0)
  return [relevant(5) / labels.length, relevant(20) / labels.length, first < 0 ? 0 : 1 / (first + 1), dcg(list) / dcg(labels)]
}

const embedder = process.argv.includes('--e5') ? new TransformersEmbedder() : new HashingEmbedder()
// Fail visibly if the real model cannot load instead of reporting BM25 as RRF.
if (embedder instanceof TransformersEmbedder) await embedder.embed(['проверка'], 'query')
const kb = new KnowledgeStore(':memory:', embedder, undefined, undefined, () => new Date('2026-10-01T00:00:00Z'))
try {
  const ids = new Map<string, string>()
  for (const [key, title, content] of corpus) {
    const doc = await kb.index({ profileId: 'eval', domain: 'all', filename: key + '.md', origin: key, title, content })
    ids.set(doc.id, key)
  }
  const rows = []
  for (const mode of ['bm25', 'dense', 'rrf'] as const) {
    const sums = [0, 0, 0, 0]
    let answered = 0
    let noAnswerEmpty = 0
    for (const [question, labels] of examples) {
      const hits = await kb.search(question, 'eval', 'all', 30, mode)
      const list = [...new Set(hits.map(h => ids.get(h.documentId!)!))]
      if (!labels.length) { noAnswerEmpty += Number(!list.length); continue }
      metrics(list, labels).forEach((x, i) => { sums[i] += x })
      answered++
    }
    const [r5, r20, mrr, ndcg] = sums.map(v => (v / answered).toFixed(3))
    rows.push({ mode, 'Recall@5': r5, 'Recall@20': r20, MRR: mrr, 'nDCG@5': ndcg, 'Пустая выдача без ответа': noAnswerEmpty + '/' + (examples.length - answered) })
  }
  console.log(`Документов: ${corpus.length}, вопросов: ${examples.length}, dense: ${embedder.model}`)
  if (kb.capabilities().dense !== 'ready') throw new Error('Dense evaluation incomplete')
  console.table(rows)
} finally { kb.close() }
