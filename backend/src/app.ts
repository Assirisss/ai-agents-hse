import Fastify from 'fastify'
import { registerFinanceRoutes } from './finance/routes.js'
import { FinanceError } from './finance/schema.js'
import type { FinanceChatService } from './finance/chat.js'
import type { PaymentService } from './finance/payments.js'
import type { FinanceService } from './finance/service.js'
import { ZodError } from 'zod'
import { ResearchError } from './trends/schema.js'
import { TrendResearchService } from './trends/service.js'
import { registerTrendRoutes } from './trends/routes.js'
import { RunpodBiRefNet, PhotoProcessingError, registerPhotoRoutes, type BackgroundRemover } from './wardrobe/photos.js'
import { WardrobeAgentError, WardrobeAgentService } from './wardrobe/agent.js'
import { registerWardrobeAgentRoutes } from './wardrobe/agent-routes.js'
import type { ResearchPlanner } from './trends/planner.js'
import { OpenRouterWardrobeVision, type WardrobeVision } from './wardrobe/vision.js'
import { registerWardrobeWeatherRoutes, WardrobeWeatherService } from './wardrobe/weather.js'
import { registerSecondBrainRoutes, SecondBrainWardrobe } from './wardrobe/secondbrain.js'
import { registerWardrobeDataRoutes } from './wardrobe/data-routes.js'
import { WardrobeStore } from './wardrobe/store.js'
import { PlanningError } from './planning/schema.js'
import { registerPlanningRoutes } from './planning/routes.js'
import type { PlanningService } from './planning/service.js'
import type { HealthService } from './health/service.js'
import { registerHealthRoutes } from './health/routes.js'
import { HealthError } from './health/schema.js'

type AppOptions = {
  publicUrl?: string
  remover?: BackgroundRemover
  wardrobePlanner?: ResearchPlanner
  vision?: WardrobeVision
  weather?: WardrobeWeatherService
  secondBrain?: SecondBrainWardrobe
  /** Persistent wardrobe; tests get an in-memory one. */
  wardrobeStore?: WardrobeStore
  planning?: PlanningService
  finance?: FinanceService
  financeChat?: FinanceChatService
  payments?: PaymentService
  health?: HealthService
}

export function createApp(service = new TrendResearchService(), options: AppOptions = {}) {
  const { remover = new RunpodBiRefNet(), wardrobePlanner, vision = new OpenRouterWardrobeVision(), planning, finance, financeChat, payments } = options
  const app = Fastify({ logger: false, bodyLimit: 8192, requestTimeout: 15000 })
  const publicOrigin = options.publicUrl ? new URL(options.publicUrl).origin : undefined
  app.addHook('onRequest', async (request, reply) => {
    if (request.headers.origin) {
      try {
        const origin = new URL(request.headers.origin)
        if (!['http:', 'https:'].includes(origin.protocol) ||
          (!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) && origin.origin !== publicOrigin)) {
          return reply.code(403).send({ error: 'Недопустимый источник запроса' })
        }
      } catch { return reply.code(403).send({ error: 'Недопустимый источник запроса' }) }
    }
  })
  app.addHook('onSend', async (_request, reply) => { if (!reply.hasHeader('Cache-Control')) reply.header('Cache-Control', 'no-store') })
  app.get('/api/health', async () => ({ status: 'ok' }))
  if (options.health) registerHealthRoutes(app, options.health)
  registerTrendRoutes(app, service)
  app.register(async (scope) => registerPhotoRoutes(scope, remover))
  const stylist = new WardrobeAgentService(wardrobePlanner, (input, signal) => service.search(input, { signal }), facts => {
    service.memory.saveModuleContext('default', { module: 'wardrobe', source: 'Сводка из чата гардероба', facts })
  })
  registerWardrobeAgentRoutes(app, stylist, vision)
  registerWardrobeWeatherRoutes(app, options.weather ?? new WardrobeWeatherService())
  const secondBrain = options.secondBrain ?? new SecondBrainWardrobe()
  registerSecondBrainRoutes(app, secondBrain)
  const wardrobeStore = options.wardrobeStore ?? new WardrobeStore()
  registerWardrobeDataRoutes(app, wardrobeStore, secondBrain)
  app.addHook('onClose', async () => wardrobeStore.close())
  app.register(async (scope) => registerFinanceRoutes(scope, finance, financeChat, payments))
  if (planning) {
    registerPlanningRoutes(app, planning)
    app.addHook('onClose', async () => planning.close())
  }
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      const issues = error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }))
      if (request.url.startsWith('/api/sport')) return reply.code(400).send({ error: 'Проверьте заполнение полей: названия, даты и допустимые числовые значения.', issues })
      // Planning forms show the first message as is, so it has to be readable.
      if (request.url.startsWith('/api/planning')) return reply.code(400).send({ error: issues[0]?.message && !/^(Invalid|Expected|Unrecognized)/.test(issues[0].message) ? issues[0].message : `Некорректное поле ${issues[0]?.path || ''}`.trim(), issues })
      return reply.code(400).send({ error: 'Некорректные параметры запроса', issues })
    }
    if (error instanceof ResearchError || error instanceof PlanningError || error instanceof FinanceError || error instanceof HealthError) return reply.code(error.statusCode).send({ error: error.message })
    if (error instanceof PhotoProcessingError || error instanceof WardrobeAgentError) return reply.code(error.statusCode).send({ error: error.message })
    const status = typeof error === 'object' && error && 'statusCode' in error ? Number(error.statusCode) : 500
    if (request.url.startsWith('/api/sport')) return reply.code(status >= 400 && status < 500 ? status : 500).send({ error: status === 413 ? 'Запись или фотография слишком большая' : status === 400 ? 'Некорректный запрос' : 'Не удалось выполнить запрос раздела «Спорт и питание»' })
    return reply.code(status >= 400 && status < 500 ? status : 500).send({ error: status === 413 ? 'Слишком большой запрос' : status === 400 ? 'Некорректный JSON' : status === 415 ? 'Ожидается application/json' : (request.url.startsWith('/api/planning') ? 'Ошибка раздела «Дела и календарь»' : request.url.startsWith('/api/finance') ? 'Ошибка финансового сервиса' : 'Ошибка службы исследований') })
  })
  return app
}
