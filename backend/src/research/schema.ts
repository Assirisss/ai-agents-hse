import { z } from 'zod'
import { profileIdSchema } from '../trends/schema.js'

export const questionSchema = z.string().trim().min(1).max(500)
export const domainSchema = z.enum(['all', 'planning', 'finance', 'health', 'wardrobe'])
const modeSchema = z.enum(['answer', 'trends'])
const windowSchema = z.number().int().min(1).max(30)
export const requestFields = z.strictObject({
  question: questionSchema,
  // Omitted: chosen from the question by detectMode, so people never pick it by hand.
  mode: modeSchema.optional(),
  windowDays: windowSchema.optional(),
  profileId: profileIdSchema.default('default'),
  domain: domainSchema.default('all'),
  sources: z.array(z.enum(['web', 'news', 'papers', 'rss', 'knowledge', 'memory', 'modules', 'graph'])).max(8)
    .refine(items => new Set(items).size === items.length, 'Укажите каждый источник один раз').default(['knowledge', 'memory']),
  depth: z.enum(['quick', 'standard', 'deep']).default('standard'),
  output: z.enum(['facts', 'brief', 'report']).default('brief'),
  allowPrivateToModel: z.boolean().default(true),
  saveToKnowledge: z.enum(['off', 'ask', 'auto']).default('auto'),
  remember: z.boolean().default(true),
  caller: z.string().trim().min(1).max(80).default('api'),
})
/** Questions about what is changing or gaining attention get the trends pipeline (time window, signals). */
// Plural or 'в тренде' only: «порог для сигнала тренда» asks about the method, not for a trend review.
const trendQuestion = /тренд(?:ы|ов|ам|ами|ах)(?!\p{L})|в тренде|\btrends\b|\btrending\b|набира\p{L}* популярн|gaining (?:traction|popularity)/iu
export const recentQuestion = /что нового|что изменилось|(?:последн|свеж)\p{L}* новост|what['’]?s new|latest (?:news|developments)|recent updates/iu
export const detectMode = (question: string): z.infer<typeof modeSchema> => trendQuestion.test(question) &&
  !/^(?:что (?:такое|значит|означает)|what (?:does .+ mean|is (?:the )?definition of)|define)\s/iu.test(question.trim()) ? 'trends' : 'answer'
export const requestSchema = requestFields.refine(r => r.mode !== 'answer' || r.windowDays === undefined, {
  path: ['windowDays'], message: 'windowDays доступно только в режиме trends.',
}).transform(r => {
  const mode = r.mode ?? detectMode(r.question)
  const days = /(?:за|последние|last|past)\s+(?:последние\s+)?(\d+)\s*(?:день|дня|дней|суток|days?)/iu.exec(r.question)
  const window = days ? Math.min(30, Math.max(1, Number(days[1]))) : r.windowDays
  return { ...r, mode, windowDays: mode === 'trends' ? window : undefined }
})
export type Request = z.infer<typeof requestSchema>
export const id = z.string().min(1).max(160)
export const profileScope = z.strictObject({ profileId: profileIdSchema.default('default') })
export const resultRef = profileScope.extend({ researchId: z.uuid() })
export const sourceRef = resultRef.extend({ sourceId: id })
export const followupRef = resultRef.extend({ question: questionSchema, allowPrivateToModel: z.boolean().optional(), sources: requestFields.shape.sources.unwrap().optional() })
export const uploadSchema = profileScope.extend({
  filename: z.string().trim().min(1).max(255).regex(/^[^/\\\x00]+$/),
  title: z.string().trim().min(1).max(300).optional(),
  content: z.string().min(1).optional(),
  contentBase64: z.string().min(1).max(4 * Math.ceil(2097152 / 3)).optional(),
  domain: domainSchema.default('all'),
}).refine(d => Boolean(d.content) !== Boolean(d.contentBase64), 'Передайте content или contentBase64.')
export const originSchema = z.enum(['user', 'agent', 'web'])
export const noteSchema = z.string().trim().min(1).max(500)
export const maxAgentBytes = 200 * 1024
export const saveDocumentSchema = z.strictObject({
  title: z.string().trim().min(1).max(300),
  content: z.string().min(1).max(maxAgentBytes).refine(s => !!s.trim() && Buffer.byteLength(s) <= maxAgentBytes, 'Нужен текст до 200 КиБ.'),
  domain: domainSchema.optional(),
  sourceUrl: z.httpUrl().max(2048).optional(),
  note: noteSchema.optional(),
})
export const saveSourceSchema = sourceRef.omit({ profileId: true }).extend({ note: noteSchema.optional() })
export const saveToKnowledgeSchema = z.strictObject({ sourceIds: z.array(id).min(1).max(3), note: z.string().trim().min(1).describe('До 500 символов') })
export const planSchema = z.strictObject({ questions: z.array(questionSchema).min(1).max(3) })
export const claimSchema = z.strictObject({
  text: z.string().trim().min(1).max(900),
  sourceIds: z.array(id).min(1).max(5),
  quotes: z.array(z.strictObject({ sourceId: id, quote: z.string().trim().min(1).max(600) })).min(1).max(5),
})
export const finishSchema = z.strictObject({ claims: z.array(claimSchema).min(1) })
export const modelFinishSchema = z.strictObject({
  claims: z.array(claimSchema.extend({
    answersParts: z.array(z.number().int().nonnegative()).max(12).optional().describe('Индексы частей parts, на которые этот вывод прямо отвечает.'),
    quotes: z.array(z.union([
      z.strictObject({ sourceId: id, quoteIndex: z.number().int().min(0).max(5) }),
      z.strictObject({ sourceId: id, quote: z.string().trim().min(1).max(600) }),
    ])).min(1).max(5),
  })).min(1),
})
export const searchSchema = z.strictObject({ queryIndex: z.number().int().min(0).max(3) })
export const graphSearchSchema = searchSchema.extend({ mode: z.enum(['local', 'global']) })
export const moduleSearchSchema = searchSchema.extend({ module: z.enum(['planning', 'finance', 'health', 'wardrobe']),
  aggregate: z.enum(['records', 'expense_total', 'overdue_tasks', 'workout_count']) })
export const readSchema = z.strictObject({ sourceId: id })
export const emptySchema = z.strictObject({})

const count = z.number().int().nonnegative()
export const sourceSchema = z.object({
  passages: z.array(z.object({ startOffset: count, endOffset: count, text: z.string() })).optional(), publisherId: z.string().optional(),
  searchSnippet: z.literal(true).optional(),
  origin: originSchema.optional(), id, kind: z.enum(['web', 'news', 'paper', 'rss', 'knowledge', 'memory', 'modules', 'graph']), title: z.string(),
  url: z.httpUrl().optional(), documentId: id.optional(), location: z.string().optional(),
  evidenceRefs: z.array(id).optional(),
  graphEdges: z.array(z.object({ from: z.string(), relation: z.string(), to: z.string(), evidenceRef: id })).optional(),
  aggregate: z.object({ name: z.enum(['expense_total', 'overdue_tasks', 'workout_count']), value: z.number().int(), unit: z.enum(['kopecks', 'count']) }).optional(),
  startOffset: count.optional(), endOffset: count.optional(), publishedAt: z.string().optional(), read: z.boolean(), snippet: z.string(),
})
export const resultSchema = z.strictObject({
  parentResearchId: z.uuid().optional(),
  knowledgeSuggestions: z.array(z.object({ sourceId: id, note: noteSchema })).max(3).optional(),
  researchId: z.uuid(), question: questionSchema, mode: modeSchema, createdAt: z.iso.datetime(),
  trends: z.object({ windowDays: windowSchema, referenceTime: z.iso.datetime(), signals: z.array(z.object({
    id, title: z.string(), currentMentions: count, previousMentions: count, growthPercent: z.number().int().nullable(),
    sourceCount: count, signal: z.enum(['rising', 'new', 'watch']), evidenceIds: z.array(id),
  })) }).optional(),
  status: z.enum(['completed', 'limited', 'failed']), answer: z.string(),
  claims: z.array(claimSchema.extend({ support: z.enum(['read','excerpt','computed','document']).optional() })), sources: z.array(sourceSchema), gaps: z.array(z.string()),
  confidence: z.enum(['low', 'medium', 'high']), stopReason: z.string().min(1),
  trace: z.array(z.object({ label: z.string().optional(), runId: z.uuid(), caller: z.string(), tool: z.string(), status: z.enum(['ok', 'error']),
    summary: z.string(), durationMs: count, cached: z.boolean().optional(), promptTokens: count.optional(), completionTokens: count.optional() })),
  metrics: z.object({ providerSubmissions: count.optional(), modelCostUsd: z.number().nonnegative().optional(), webSearchRequests: count.optional(), webSearchCostUsd: z.number().nonnegative().optional(), durationMs: count, searches: count, reads: count, modelCalls: count, cachedCalls: count,
    promptTokens: count, completionTokens: count, errors: count }),
})
