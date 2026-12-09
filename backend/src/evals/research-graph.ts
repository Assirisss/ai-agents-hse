import { clock, demoModules, documents } from './research-graph-fixture.js'
import { HashingEmbedder } from '../research/knowledge/embed.js'
import { KnowledgeStore } from '../research/knowledge/store.js'
import { ResearchService } from '../research/service.js'
import { rrf } from '../research/knowledge/retrieval.js'
import type { SourceSelection } from '../../../shared/research.js'
import type { Domain } from '../research/graph/types.js'

const data = await demoModules()
const kb = () => {
  let next = 0
  return new KnowledgeStore(':memory:', new HashingEmbedder(), undefined, undefined, clock, () => 'doc-' + ++next)
}
const graphService = new ResearchService(kb(), { modules: data.modules, external: [], now: clock })
const flat = new ResearchService(kb(), { external: [], now: clock })
const profileId = 'demo'
const labels = new Map<string, string>()
const local: [Domain, string, string[]][] = [
  ['health', 'Какое упражнение включает Северный круг?', ['module:health:workout:w1', 'module:health:exercise:row']],
  ['planning', 'Что готовят для проекта Ёлка?', ['module:planning:task:stand', 'module:planning:task:catalog', 'launch']],
  ['finance', 'Какие операции у продавца Север?', ['module:finance:expense:a', 'module:finance:expense:b', 'module:finance:expense:c']],
  ['finance', 'Чем пополняется резерв мастерской?', ['reserve', 'bonds']],
  ['planning', 'Где проходит Выставка?', ['module:planning:event:expo']],
  ['planning', 'Сколько лет хранится соглашение?', ['consent']],
  ['health', 'Какая запись про самочувствие?', ['module:health:metric:m1']],
  ['finance', 'Документ о накладной для перевозки', ['delivery']],
]
const global: typeof local = [
  ['finance', 'Какие основные темы в моих заметках о финансах?', ['reserve', 'bonds', 'delivery']],
  ['planning', 'Обзор документов по планированию', ['launch', 'consent']],
  ['health', 'Главные темы заметок о здоровье', ['sport', 'food']],
]
const aggregate: [string, number, string[]][] = [
  ['Сколько потратил на продукты в ноябре?', 55625, ['module:finance:expense:a', 'module:finance:expense:b']],
  ['Сколько потратил на транспорт в ноябре 2026?', 7500, ['module:finance:expense:d']],
  ['Сколько потратил на продукты в сентябре?', 0, []],
  ['Какие задачи проекта Ёлка просрочены?', 1, ['module:planning:task:stand']],
  ['Сколько тренировок в ноябре?', 2, ['module:health:workout:w1', 'module:health:workout:w2']],
]
const modes = ['hybrid chunks', 'graph local', 'hybrid + graph'] as const
try {
  for (const [key, domain, title, content] of documents) for (const service of [graphService, flat]) {
    const doc = await service.upload({ profileId, domain, title, filename: key + '.md', content })
    labels.set(doc.id + '-0', key)
  }
  let records = 0
  // Give the chunk baseline the same primary information, including module records.
  for (const source of data.modules) for await (const r of source.records(profileId, clock())) {
    const doc = await flat.upload({ profileId, domain: source.module, title: r.hit.title, filename: r.hit.id + '.txt', content: r.hit.text })
    labels.set(doc.id + '-0', r.hit.id)
    records++
  }
  await graphService.graphSync.rebuild(profileId)
  const rows: Record<string, string>[] = []
  for (const [name, questions] of [['local', local], ['global', global]] as const) {
    const sums = modes.map(() => [0, 0, 0])
    for (const [domain, question, gold] of questions) {
      const chunks = (await flat.knowledge.search(question, profileId, domain, 8)).map(h => labels.get(h.id)!)
      const graph = graphService.knowledge.graph
      const graphIds = (items: { id: string }[]) => [...new Set(items.map(h => labels.get(h.id) || h.id))]
      const neighbors = graphIds(graph.local(profileId, question, domain).hits).slice(0, 8)
      const community = name === 'global' ? graphIds(graph.global(profileId, question, domain).hits).slice(0, 8) : neighbors
      for (const [i, ids] of [chunks, neighbors, rrf(chunks, community)].entries()) {
        const top = ids.slice(0, 3)
        const dcg = (xs: string[]) => xs.slice(0, 3).reduce((s, x, j) => s + Number(gold.includes(x)) / Math.log2(j + 2), 0)
        const rank = ids.slice(0, 8).findIndex(id => gold.includes(id)) + 1
        sums[i][0] += top.filter(id => gold.includes(id)).length / gold.length
        sums[i][1] += rank ? 1 / rank : 0
        sums[i][2] += dcg(top) / dcg(gold)
      }
    }
    modes.forEach((mode, i) => {
      const [recall, mrr, ndcg] = sums[i].map(v => (v / questions.length).toFixed(3))
      rows.push({ questions: name, mode, 'Recall@3': recall, 'MRR@8': mrr, 'nDCG@3': ndcg })
    })
  }
  console.log({ documents: documents.length, records, local: local.length, global: global.length, aggregate: aggregate.length })
  console.table(rows)
  const results = []
  for (const [i, sources] of ([['knowledge'], ['graph'], ['knowledge', 'graph', 'modules']] as SourceSelection[][]).entries()) {
    let correct = 0, answered = 0
    for (const [question, value, refs] of aggregate) {
      const service = i === 0 ? flat : graphService
      const result = await service.research({ question, profileId, sources, depth: 'quick', remember: false })
      const hit = result.sources.find(s => s.aggregate)
      if (!hit) continue
      answered++
      if (hit.aggregate!.value === value && JSON.stringify(hit.evidenceRefs) === JSON.stringify(refs) &&
          refs.every(ref => service.getSource(result.researchId, ref, profileId).read)) correct++
    }
    results.push({ mode: modes[i], correct: correct + '/' + aggregate.length, abstained: aggregate.length - answered })
  }
  console.table(results)
} finally { flat.close(); graphService.close(); data.close() }

