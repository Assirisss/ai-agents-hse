import Fastify from 'fastify'
import { OrchestratorError } from './orchestrator/schema.js'
import { OrchestratorService } from './orchestrator/agent.js'
import { OrchestratorStore } from './orchestrator/store.js'
import { registerOrchestratorRoutes } from './orchestrator/routes.js'
import { moduleSources } from './research/connectors/modules.js'
import { registerResearchRoutes } from './research/routes.js'
import { KnowledgeStore } from './research/knowledge/store.js'
import { ResearchService } from './research/service.js'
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
import { ProductResearch } from './research/products.js'
import { OpenRouterWebSearch } from './research/connectors/openrouter-search.js'
import { gatewayFromEnvironment } from './llm/gateway.js'
import { PublicSearch } from './trends/web.js'
import { registerWardrobeAgentRoutes } from './wardrobe/agent-routes.js'
import type { ResearchPlanner } from './trends/planner.js'
import { wardrobeVisionFromEnvironment, type WardrobeVision } from './wardrobe/vision.js'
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
  orchestrator?: OrchestratorService
  orchestratorStore?: OrchestratorStore
  orchestratorPlanner?: ResearchPlanner
  now?: () => Date
  research?: ResearchService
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

export function createApp(trends?: TrendResearchService, options: AppOptions = {}) {
  const service = trends ?? new TrendResearchService(undefined, undefined, undefined, { memory: options.research?.trendMemory })
  const { remover = new RunpodBiRefNet(), wardrobePlanner, vision = wardrobeVisionFromEnvironment(), planning, finance, financeChat, payments } = options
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
  registerTrendRoutes(app, service)
  const research = options.research || new ResearchService(new KnowledgeStore(':memory:'), { trends: service.memory, collector: service.collector, planner: service.conversationPlanner(),
    modules: moduleSources({ planning: planning?.store, finance: finance?.store, health: options.health?.store, trends: service.memory }) })
  if (options.health) {
    options.health.coach.research = research
    registerHealthRoutes(app, options.health)
  }
  if (options.research) {
    if (planning) planning.research = research
    if (financeChat) financeChat.research = research
  }
  registerResearchRoutes(app, research)
  app.addHook('onClose', async () => research.close())
  app.register(async (scope) => registerPhotoRoutes(scope, remover))
  const wardrobeStore = options.wardrobeStore ?? new WardrobeStore()
  const publicSearch = new PublicSearch(undefined, process.env.TREND_SEARXNG_URL || undefined)
  const gateway = gatewayFromEnvironment(process.env)
  const productKey = gateway.provider === 'openrouter' ? gateway.apiKey : undefined
  const productWeb = productKey && process.env.RESEARCH_WEB_SEARCH !== 'off'
    ? new OpenRouterWebSearch(productKey, research.knowledge.db, publicSearch, process.env.RESEARCH_WEB_MODEL || undefined, Number(process.env.RESEARCH_WEB_DAILY_LIMIT || 150))
    : publicSearch
  const products = new ProductResearch(productWeb, { save: (card, image) => wardrobeStore.saveProduct(card, image), get: id => wardrobeStore.product(id) })
  const stylist = new WardrobeAgentService(wardrobePlanner, (input, signal) => service.search(input, { signal }), facts => {
    service.memory.saveModuleContext('default', { module: 'wardrobe', source: 'Сводка из чата гардероба', facts })
  }, options.now, products)
  registerWardrobeAgentRoutes(app, stylist, vision)
  const weather = options.weather ?? new WardrobeWeatherService()
  registerWardrobeWeatherRoutes(app, weather)
  const secondBrain = options.secondBrain ?? new SecondBrainWardrobe()
  registerSecondBrainRoutes(app, secondBrain)
  const orchestrator = options.orchestrator ?? new OrchestratorService({
    research, planning, finance, financeChat, payments, health: options.health, wardrobeStore, weather, stylist,
  }, options.orchestratorStore ?? new OrchestratorStore(':memory:'), options.orchestratorPlanner, options.now)
  registerOrchestratorRoutes(app, orchestrator)
  app.addHook('onClose', async () => orchestrator.store.close())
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
    if (error instanceof OrchestratorError || error instanceof ResearchError || error instanceof PlanningError || error instanceof FinanceError || error instanceof HealthError) return reply.code(error.statusCode).send({ error: error.message })
    if (error instanceof PhotoProcessingError || error instanceof WardrobeAgentError) return reply.code(error.statusCode).send({ error: error.message })
    const status = typeof error === 'object' && error && 'statusCode' in error ? Number(error.statusCode) : 500
    // Unexpected failures are otherwise invisible: the logger is off and clients get a generic message.
    if (!(status >= 400 && status < 500)) console.error(`[${request.method} ${request.url.split('?')[0]}]`, error)
    if (request.url.startsWith('/api/orchestrator') && status >= 500) return reply.code(500).send({ error: 'Ошибка общего ассистента' })
    if (request.url.startsWith('/api/sport')) return reply.code(status >= 400 && status < 500 ? status : 500).send({ error: status === 413 ? 'Запись или фотография слишком большая' : status === 400 ? 'Некорректный запрос' : 'Не удалось выполнить запрос раздела «Спорт и питание»' })
    return reply.code(status >= 400 && status < 500 ? status : 500).send({ error: status === 413 ? 'Слишком большой запрос' : status === 400 ? 'Некорректный JSON' : status === 415 ? 'Ожидается application/json' : (request.url.startsWith('/api/planning') ? 'Ошибка раздела «Дела и календарь»' : request.url.startsWith('/api/finance') ? 'Ошибка финансового сервиса' : 'Ошибка службы исследований') })
  })
  return Object.assign(app, { orchestrator })
}
