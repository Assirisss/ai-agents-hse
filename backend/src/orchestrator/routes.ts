import { PassThrough } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import type { OrchestratorStreamEvent } from '../../../shared/orchestrator.js'
import type { OrchestratorService } from './agent.js'
import { askSchema, briefingQuery, feedbackSchema, OrchestratorError, profileQuery, settingsSchema } from './schema.js'

export function registerOrchestratorRoutes(app: FastifyInstance, service: OrchestratorService) {
  const base = '/api/orchestrator', limits = { bodyLimit: 256 * 1024 }
  app.get(base + '/briefing', async request => {
    const { profileId, date, fresh } = briefingQuery.parse(request.query)
    return service.briefing(profileId, date, fresh === '1')
  })
  app.get(base + '/settings', async request => service.store.settings(profileQuery.parse(request.query).profileId))
  app.put(base + '/settings', async request => service.store.saveSettings(profileQuery.parse(request.query).profileId, settingsSchema.parse(request.body)))
  app.post(base + '/insights/feedback', async request => {
    const { id, fingerprint, action } = feedbackSchema.parse(request.body)
    return service.recordFeedback(profileQuery.parse(request.query).profileId, id, fingerprint, action)
  })
  app.post(base + '/ask', limits, async (request, reply) => {
    const controller = new AbortController()
    const cancel = () => controller.abort()
    reply.raw.once('close', cancel)
    try { return await service.ask(profileQuery.parse(request.query).profileId, askSchema.parse(request.body), { signal: controller.signal }) }
    finally { reply.raw.off('close', cancel) }
  })
  app.post(base + '/ask/stream', limits, (request, reply) => {
    const { profileId } = profileQuery.parse(request.query), input = askSchema.parse(request.body)
    const controller = new AbortController(), output = new PassThrough()
    let completed = false
    const cancel = () => { if (!completed) controller.abort() }
    output.once('close', cancel)
    reply.raw.once('close', cancel)
    reply.type('application/x-ndjson; charset=utf-8').header('X-Accel-Buffering', 'no').send(output)
    const send = (event: OrchestratorStreamEvent) => {
      if (!output.destroyed && !controller.signal.aborted) output.write(JSON.stringify(event) + '\n')
    }
    void service.ask(profileId, input, { signal: controller.signal, onProgress: step => send({ type: 'progress', step }) })
      .then(result => send({ type: 'result', reply: result }), error => send({ type: 'error', error: error instanceof OrchestratorError ? error.message : 'Не удалось завершить ответ.' }))
      .finally(() => { completed = true; reply.raw.off('close', cancel); output.end() })
    return reply
  })
}
