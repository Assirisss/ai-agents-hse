import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { profileIdSchema, ResearchError } from '../trends/schema.js'
import { maxBytes } from './knowledge/chunk.js'
import { followupRef, originSchema, noteSchema, profileScope, resultRef, sourceRef } from './schema.js'
import type { ResearchResult } from '../../../shared/research.js'
import type { Runtime } from './agent.js'
import type { ResearchService } from './service.js'

/**
 * Aborts only when the client goes away before the response is written. `request.signal` is not usable here:
 * Node closes the incoming request as soon as its body is consumed, which would cancel every long research.
 */
function clientGone(reply: FastifyReply): AbortSignal {
  const controller = new AbortController()
  reply.raw.once('close', () => { if (!reply.raw.writableFinished) controller.abort() })
  return controller.signal
}

async function runResponse(req: FastifyRequest, reply: FastifyReply, run: (runtime: Runtime) => Promise<ResearchResult>) {
  const signal = clientGone(reply)
  if (!req.headers.accept?.split(',').some(type => type.trim() === 'application/x-ndjson')) return run({ signal })
  function write(record: object) {
    if (signal.aborted || reply.raw.writableEnded || reply.raw.destroyed) return
    if (!reply.raw.headersSent) {
      reply.hijack()
      reply.raw.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
    }
    reply.raw.write(JSON.stringify(record) + '\n')
  }
  try {
    const result = await run({ signal, onProgress: event => write({ type: 'progress', event }) })
    write({ type: 'result', result })
  } catch (error) {
    if (!reply.raw.headersSent && !signal.aborted) throw error
    write({ type: 'error', message: error instanceof ResearchError ? error.message : 'Не удалось завершить исследование.' })
  } finally {
    if (reply.raw.headersSent && !reply.raw.writableEnded) reply.raw.end()
  }
  return reply
}

function reportMarkdown(result: ResearchResult, profileId: string) {
  const numbers = new Map(result.sources.map((source, index) => [source.id, index + 1]))
  const withRefs = result.answer.split('\n').map(line => {
    const claims = result.claims.filter(claim => line.includes(claim.text))
    const missing = [...new Set(claims.flatMap(claim => claim.sourceIds))].filter(id => numbers.has(id) && !line.includes('[' + id + ']'))
    return [line, ...missing.map(id => '[' + id + ']')].join(' ')
  }).join('\n').replace(/\[([^\]\n]+)\]/g, (marker, id: string) => numbers.has(id) ? '[' + numbers.get(id) + ']' : marker)
    .replace(/^• /gm, '- ')
  const refs = result.sources.map((source, i) => {
    const url = source.url && /^https?:\/\//i.test(source.url) ? source.url :
      '/api/research/' + result.researchId + '/sources/' + encodeURIComponent(source.id) + '?profileId=' + encodeURIComponent(profileId)
    return (i + 1) + '. ' + source.title + ' — ' + url
  })
  return ['# ' + result.question, withRefs, ...(refs.length ? ['## Источники', refs.join('\n')] : []),
    'Исследование ' + result.researchId + ' · ' + result.createdAt].join('\n\n')
}

export function registerResearchRoutes(app: FastifyInstance, service: ResearchService) {
  const base = '/api/research'
  const docs = base + '/knowledge/documents'
  app.get(base + '/capabilities', async () => service.capabilities())
  app.post(base + '/graph/rebuild', async (req, reply) => service.graphSync.rebuild(profileScope.parse(req.body || {}).profileId, clientGone(reply)))
  app.get(base + '/graph/stats', async req => service.knowledge.graph.stats(profileScope.parse(req.query).profileId))
  app.get(base + '/graph/entities', async req => {
    const { profileId, q } = profileScope.extend({ q: z.string().max(500).default('') }).parse(req.query)
    return service.knowledge.graph.entities(profileId, q)
  })
  const db = service.knowledge.db
  db.function('research_matches', { deterministic: true }, (question, q) => Number(String(question).toLowerCase().includes(String(q).toLowerCase())))
  app.get(base + '/history', async req => {
    const { profileId, offset, limit, q } = profileScope.extend({
      offset: z.coerce.number().int().nonnegative().optional(), limit: z.coerce.number().int().min(1).max(50).optional(),
      q: z.string().trim().max(500).optional(),
    }).parse(req.query)
    if (offset === undefined && limit === undefined && q === undefined) return service.history(profileId)
    const size = limit ?? 20
    const rows = db.prepare(`SELECT id AS researchId, question, createdAt, COALESCE(json_extract(snapshot,'$.result.mode'),'answer') AS mode,
      json_extract(snapshot,'$.result.status') AS status FROM research_results WHERE profileId=? AND (?='' OR research_matches(question,?))
      ORDER BY createdAt DESC, rowid DESC LIMIT ? OFFSET ?`).all(profileId, q ?? '', q ?? '', size + 1, offset ?? 0)
    return { items: rows.slice(0, size), hasMore: rows.length > size }
  })
  app.get(base + '/profile', async req => service.trendMemory.profile(profileScope.parse(req.query).profileId))
  app.put(base + '/profile', { bodyLimit: 16384 }, async req => service.trendMemory.saveProfile(profileScope.parse(req.query).profileId, req.body))
  app.delete(base + '/:researchId', async (req, reply) => {
    const { researchId } = resultRef.pick({ researchId: true }).parse(req.params)
    service.remove(researchId, profileScope.parse(req.query).profileId)
    return reply.code(204).send()
  })
  app.post(base, async (req, reply) => runResponse(req, reply, runtime => service.research({ ...z.record(z.string(), z.unknown()).parse(req.body), caller: 'api' }, runtime)))
  app.get(base + '/:researchId', async req => {
    const { researchId } = resultRef.pick({ researchId: true }).parse(req.params)
    return service.getResult(researchId, profileScope.parse(req.query).profileId)
  })
  app.get(base + '/:researchId/snapshot', async req => {
    const { researchId } = resultRef.pick({ researchId: true }).parse(req.params)
    const { profileId } = profileScope.parse(req.query)
    return { result: service.getResult(researchId, profileId), request: service.getRequest(researchId, profileId) }
  })
  app.post(base + '/:researchId/repeat', async (req, reply) => {
    const { researchId } = resultRef.pick({ researchId: true }).parse(req.params)
    const { profileId } = profileScope.parse(req.body)
    const original = service.getRequest(researchId, profileId)
    let { parentResearchId } = service.getResult(researchId, profileId)
    if (parentResearchId) {
      try { service.getResult(parentResearchId, profileId) }
      catch (error) {
        if (!(error instanceof ResearchError && error.statusCode === 404)) throw error
        parentResearchId = undefined
      }
    }
    return runResponse(req, reply, runtime => parentResearchId
      ? service.followup(parentResearchId, original.question, profileId, { ...runtime, sources: original.sources, allowPrivateToModel: original.allowPrivateToModel })
      : service.research({ ...original, caller: 'api' }, runtime))
  })
  app.get(base + '/:researchId/markdown', async req => {
    const { researchId } = resultRef.pick({ researchId: true }).parse(req.params)
    const { profileId } = profileScope.parse(req.query)
    return { markdown: reportMarkdown(service.getResult(researchId, profileId), profileId) }
  })
  app.post(base + '/:researchId/answer/save', async (req, reply) => {
    const { researchId } = resultRef.pick({ researchId: true }).parse(req.params)
    const { profileId } = profileScope.parse(req.body)
    const result = service.getResult(researchId, profileId)
    const { domain } = service.getRequest(researchId, profileId)
    const saved = await service.saveDocument({ title: result.question.slice(0, 300), content: reportMarkdown(result, profileId),
      note: 'Ответ исследования ' + researchId }, { profileId, caller: 'user', domain }, clientGone(reply))
    return reply.code(saved.deduplicated ? 200 : 201).send(saved)
  })
  app.get(base + '/:researchId/sources/:sourceId', async req => {
    const { researchId, sourceId } = sourceRef.omit({ profileId: true }).parse(req.params)
    return service.getSource(researchId, sourceId, profileScope.parse(req.query).profileId)
  })
  app.post(base + '/:researchId/sources/:sourceId/save', async (req, reply) => {
    const ref = sourceRef.omit({ profileId: true }).parse(req.params)
    const optionalProfile = z.strictObject({ profileId: profileIdSchema.optional() })
    const query = optionalProfile.parse(req.query)
    const body = optionalProfile.extend({ note: noteSchema.optional() }).parse(req.body ?? {})
    if (query.profileId && body.profileId && query.profileId !== body.profileId) throw new ResearchError('Профили в URL и теле запроса различаются.')
    const result = await service.saveSource({ ...ref, note: body.note },
      { profileId: query.profileId ?? body.profileId ?? 'default', caller: 'user' }, true, clientGone(reply))
    return reply.code(result.deduplicated ? 200 : 201).send(result)
  })
  app.post(base + '/:researchId/followup', async (req, reply) => {
    const { researchId } = followupRef.pick({ researchId: true }).parse(req.params)
    const body = followupRef.omit({ researchId: true }).parse(req.body)
    return runResponse(req, reply, runtime => service.followup(researchId, body.question, body.profileId,
      { ...runtime, allowPrivateToModel: body.allowPrivateToModel, sources: body.sources }))
  })
  app.post(docs, { bodyLimit: 4 * Math.ceil(maxBytes / 3) + 8192 }, async (req, reply) => {
    if (!(req.body as { contentBase64?: string } | null)?.contentBase64 && Buffer.byteLength(JSON.stringify(req.body) ?? '') > maxBytes) {
      throw new ResearchError('Запрос с текстом превышает 2 МиБ.', 413)
    }
    const result = await service.upload(req.body, clientGone(reply))
    return reply.code(result.deduplicated ? 200 : 201).send(result)
  })
  app.get(docs, async req => {
    const { profileId, origin } = profileScope.extend({ origin: originSchema.optional() }).parse(req.query)
    return service.knowledge.list(profileId, origin)
  })
  app.delete(docs + '/:id', async (req, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params)
    service.knowledge.remove(profileScope.parse(req.query).profileId, id)
    return reply.code(204).send()
  })
}
