import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { createApp } from '../../backend/src/app.js'
import { FinanceChatService } from '../../backend/src/finance/chat.js'
import { FinanceService } from '../../backend/src/finance/service.js'
import { PaymentService } from '../../backend/src/finance/payments.js'
import { MemoryFinanceStore } from '../../backend/src/finance/store.js'
import { OrchestratorService } from '../../backend/src/orchestrator/agent.js'
import { OrchestratorStore } from '../../backend/src/orchestrator/store.js'
import { SecretBox } from '../../backend/src/planning/secrets.js'
import { PlanningService } from '../../backend/src/planning/service.js'
import { PlanningStore } from '../../backend/src/planning/store.js'
import type { OrchestratorAskRequest, OrchestratorReply } from '../../shared/orchestrator'
import type { CoachDraft } from '../../shared/health-agent'
import type { HealthCapabilities, HealthState } from '../../shared/health'
import type { AgentGarment, WardrobeAgentEvent, WardrobeAgentReply, WardrobeChatRequest, WardrobeGarmentDraft, WardrobeProduct } from '../../shared/wardrobe-agent'
import type { WardrobePhotoUpload } from '../../shared/wardrobe-data'
import type { WardrobeClientResult } from '../../shared/wardrobe-tools'

const assistantName = 'Агент Graphite'
const noUsage = { modelCalls: 0, promptTokens: null, completionTokens: null, costUsd: null }
function streamedReply(message: string, answer: string, drafts: OrchestratorReply['drafts'] = [], model?: { provider: string; id: string }, stylistReply?: WardrobeAgentReply) {
  const route = model ? 'agent' : 'rules'
  const usage = model ? { ...noUsage, modelCalls: 1 } : noUsage
  const reply: OrchestratorReply = {
    id: 'fixture', message, answer, modelSafeAnswer: answer, route, steps: [], drafts, insights: [],
    model: model?.id ?? null, notes: [], createdAt: '2026-12-09T08:00:00Z', stylistReply,
    trace: { runId: 'fixture', route, coordinatorModel: model?.id ?? null, coordinatorProvider: model?.provider, usage, coordinator: usage,
      steps: [], durationMs: 0, fallbackReason: null },
  }
  return { contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'result', reply }) + '\n' }
}

test('one agent keeps an active request and an unsent follow-up across sections', async ({ page }) => {
  const received = Promise.withResolvers<void>()
  const finishFirst = Promise.withResolvers<void>()
  const requests: OrchestratorAskRequest[] = []
  const askProfile: string[] = []
  await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'Изолированная проверка' } }))
  await page.route('**/api/orchestrator/ask/stream?*', async route => {
    const request = route.request().postDataJSON() as OrchestratorAskRequest
    requests.push(request)
    askProfile.push(new URL(route.request().url()).searchParams.get('profileId') ?? '')
    if (requests.length === 1) {
      received.resolve()
      await finishFirst.promise
    }
    const firstTurn = requests.length === 1
    const model = firstTurn ? { provider: 'polza', id: 'test/coordinator' } : undefined
    await route.fulfill(streamedReply(request.message, firstTurn ? 'Ответ первого раздела' : 'Ответ на продолжение', [], model))
  })
  const launcher = page.getByRole('button', { name: assistantName })
  const chat = page.getByRole('dialog', { name: assistantName })
  const input = chat.getByRole('textbox', { name: 'Сообщение Graphite' })
  const navigation = page.getByRole('navigation', { name: 'Разделы Graphite' })
  const first = 'Какой у меня прогресс?'
  const followup = 'А за прошлую неделю?'
  try {
    await page.goto('/?section=health&financeProfile=demo')
    await page.keyboard.press('Control+k')
    await expect(chat.getByText('Спорт и питание', { exact: true })).toBeVisible()
    await input.fill(first)
    await input.press('Enter')
    await received.promise
    await input.fill(followup)
    await chat.getByRole('button', { name: 'Закрыть разговор' }).click()
    await navigation.getByRole('button', { name: 'Исследование' }).click()
    await expect(page.getByRole('heading', { name: 'Исследование', exact: true })).toBeVisible()
    await expect(launcher).toHaveAccessibleDescription('Готовит ответ')
    await launcher.click()
    await expect(input).toHaveValue(followup)
    await expect(chat.getByRole('button', { name: 'Остановить' })).toBeVisible()
    finishFirst.resolve()
    await expect(chat.getByText('Ответ первого раздела')).toBeVisible()
    await expect(chat.getByText('агент · Polza AI · test/coordinator', { exact: true })).toBeVisible()
    await chat.getByText('Детали', { exact: true }).click()
    await expect(chat.getByText(/Координатор · Polza AI · test\/coordinator/)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(launcher).toBeFocused()
    await navigation.getByRole('button', { name: 'Дела и календарь' }).click()
    await page.getByRole('button', { name: 'Спросить Graphite' }).click()
    await expect(chat.getByText('Дела и календарь', { exact: true })).toBeVisible()
    await expect(chat.getByText('Ответ первого раздела')).toBeVisible()
    await input.press('Enter')
    await expect(chat.getByText('Ответ на продолжение')).toBeVisible()
    expect(requests.map(request => request.section)).toEqual(['health', 'planning'])
    expect(requests[1].conversationId).toBe(requests[0].conversationId)
    expect(requests[1].history).toEqual([{ role: 'user', content: first }, { role: 'assistant', content: 'Ответ первого раздела' }])
    expect(askProfile).toEqual(['demo', 'demo'])
    await page.reload()
    await launcher.click()
    await expect(chat.getByText('Ответ первого раздела')).toBeVisible()
    await expect(chat.getByText('Ответ на продолжение')).toBeVisible()
  } finally { finishFirst.resolve() }
})

for (const [provider, providerName, hasDisclosure] of [
  ['polza', 'Polza AI', true], ['openrouter', 'OpenRouter', true], ['runpod', 'Runpod', false],
] as const) {
  test(`Today and the health photo tool show the configured health provider ${providerName}`, async ({ page }) => {
    const date = '2026-12-09'
    const draft: CoachDraft = {
      kind: 'workouts', id: 'f5dded43-7743-40bb-a460-3edeecf5be40', savedId: null, date,
      targetMinutes: 20, workout: { name: 'Прогулка вечером', location: 'home', entries: [
        { name: 'Ходьба', exerciseId: 'walking', kind: 'cardio', bodyweight: false, sets: [], minutes: 20, distanceKm: null },
      ] },
    }
    const state: HealthState = {
      exercises: [{ id: 'walking', name: 'Ходьба', kind: 'cardio', bodyweight: false }],
      products: [], workouts: [], templates: [], meals: [], wellbeing: [],
      settings: { timeZone: 'Europe/Moscow', goals: { calories: null, protein: null, carbs: null, fat: null } },
    }
    const visitedDrafts: string[] = []
    const capabilities: HealthCapabilities = {
      ai: true, photoAttachments: true, provider, model: 'test/sport-model', aiUnavailable: null,
      monthlyRequests: { used: 0, limit: 100 },
    }
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/sport/state') return route.fulfill({ json: state })
      if (url.pathname === '/api/sport/capabilities') return route.fulfill({ json: capabilities })
      if (url.pathname.startsWith('/api/sport/agent/drafts/')) {
        visitedDrafts.push(url.pathname.split('/').at(-1)!)
        expect(url.searchParams.get('profileId')).toBe('demo')
        return route.fulfill({ json: draft })
      }
      if (url.pathname === '/api/orchestrator/ask/stream') {
        const request = route.request().postDataJSON() as OrchestratorAskRequest
        expect(request.section).toBeUndefined()
        return route.fulfill(streamedReply(request.message, 'Подготовил черновик прогулки.', [
          { id: draft.id, domain: 'health', title: draft.workout.name, confirmIn: 'Спорт и питание' },
        ]))
      }
      return route.fulfill({ status: 503, json: { error: 'Изолированная проверка' } })
    })
    await page.goto('/?section=assistant&financeProfile=demo')
    const question = page.getByRole('textbox', { name: 'Первый вопрос Graphite' })
    const disclosure = hasDisclosure
      ? `Если для ответа о спорте или питании понадобится модель, Graphite передаст вопрос и нужные данные дневника в ${providerName}.`
      : ''
    await expect(question).toHaveAccessibleDescription(disclosure)
    await question.fill('Запланируй прогулку на вечер')
    await page.getByRole('button', { name: 'Спросить Graphite' }).click()
    const chat = page.getByRole('dialog', { name: assistantName })
    await expect(chat.getByRole('textbox', { name: 'Сообщение Graphite' })).toHaveAccessibleDescription(disclosure)
    const draftLink = chat.getByRole('button', { name: /Открыть черновик в разделе/ })
    await draftLink.click()
    expect(new URL(page.url()).searchParams.get('draftId')).toBe(draft.id)
    const sheet = page.getByRole('dialog', { name: 'Проверка черновика' })
    await expect(sheet.getByRole('heading', { name: draft.workout.name })).toBeVisible()
    await page.reload()
    await expect(sheet.getByRole('heading', { name: draft.workout.name })).toBeVisible()
    await sheet.getByRole('button', { name: 'Закрыть' }).click()
    await page.getByRole('button', { name: assistantName }).click()
    await draftLink.click()
    await expect(sheet.getByRole('heading', { name: draft.workout.name })).toBeVisible()
    expect(visitedDrafts.every(id => id === draft.id)).toBe(true)
    await sheet.getByRole('button', { name: 'Закрыть' }).click()
    await page.getByRole('button', { name: 'Разобрать фото еды' }).click()
    const photo = page.getByRole('dialog', { name: 'Разбор фото еды' })
    await expect(photo.getByText(`Модель через ${providerName} · test/sport-model`)).toBeVisible()
    await expect(photo.getByRole('textbox', { name: 'Уточнение к фото' })).toHaveAccessibleDescription(
      hasDisclosure ? `При разборе фото и уточнения передаются в ${providerName}.` : '',
    )
  })
}

test('the mobile workspace gives demo users one agent and never reads the personal wardrobe', async ({ page }) => {
  const wardrobeRequests: string[] = []
  await page.setViewportSize({ width: 360, height: 800 })
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path.startsWith('/api/wardrobe')) wardrobeRequests.push(path)
    return route.fulfill({ status: 503, json: { error: 'Изолированная проверка' } })
  })
  await page.goto('/?section=wardrobe&financeProfile=demo')
  const nav = page.getByRole('navigation', { name: 'Разделы Graphite' })
  await expect(nav.getByRole('button')).toHaveCount(6)
  await expect(page.getByText(/В демонстрационном профиле нет гардероба/)).toBeVisible()
  const launcher = page.getByRole('button', { name: assistantName })
  await launcher.click()
  const chat = page.getByRole('dialog', { name: assistantName })
  await expect(chat.getByRole('textbox', { name: 'Сообщение Graphite' })).toBeInViewport()
  expect(Math.round((await chat.boundingBox())?.width ?? 0)).toBe(360)
  await chat.getByRole('button', { name: 'Закрыть разговор' }).click()
  await nav.getByRole('button', { name: 'Исследование' }).click()
  await expect(launcher).toBeInViewport()
  await nav.getByRole('button', { name: 'Гардероб' }).click()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Открыть личный профиль' })).toBeVisible()
  expect(wardrobeRequests).toEqual([])
})

test('wardrobe tools show the configured providers for chat and photo recognition', async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path.startsWith('/api/wardrobe/data/')) return route.fulfill({ json: [] })
    if (path === '/api/wardrobe/agent/capabilities') return route.fulfill({
      json: { configured: true, provider: 'polza', tools: [], vision: { configured: true, provider: 'polza' } },
    })
    if (path === '/api/wardrobe/photos/capabilities') return route.fulfill({ json: { configured: false } })
    return route.fulfill({ status: 404, json: {} })
  })
  await page.goto('/?section=wardrobe')
  await page.getByRole('button', { name: assistantName }).click()
  const drawer = page.getByRole('dialog', { name: assistantName })
  await expect(drawer).toContainText('Polza AI')
  await expect(drawer.getByRole('button', { name: 'Прикрепить фото' })).toBeVisible()
  await drawer.getByRole('button', { name: 'Закрыть разговор' }).click()
  await page.locator('.w-head').getByRole('button', { name: 'Добавить вещи', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Добавить вещи' })).toContainText('распознавание включено (Polza AI)')
})

test('floating wardrobe chat uses one turn for search, links, wishlist and cross-section follow-up', async ({ page }) => {
  const requests: OrchestratorAskRequest[] = []
  const saved: unknown[] = []
  const url = 'https://shop.example.com/shirt'
  const product: WardrobeProduct = {
    id: 'product-one', kind: 'product', shop: 'Магазин', reason: 'Лён подходит на лето.',
    draft: { name: 'Льняная рубашка', category: 'tops', priceMinor: 490_000, currency: 'RUB', priority: 'normal', url, notes: '' },
    source: { id: 'source-one', title: 'Страница товара', url, sourceName: 'Магазин', publishedAt: null, checkedAt: '2026-12-09T08:00:00Z' },
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/orchestrator/ask/stream') {
      const payload = request.postDataJSON() as OrchestratorAskRequest
      requests.push(payload)
      if (requests.length === 1) return route.fulfill(streamedReply(payload.message, 'Подобрал вариант.', [], undefined,
        { text: 'Подобрал вариант.', status: 'completed', provider: null, actions: [product], sources: [product.source], trace: [], warnings: [] }))
      return route.fulfill(streamedReply(payload.message, 'Продолжаю поиск.'))
    }
    if (path === '/api/wardrobe/data/actions') { saved.push(request.postDataJSON()); return route.fulfill({ json: { message: 'Добавлено в «Хочу купить»' } }) }
    if (path.startsWith('/api/wardrobe/data/')) return route.fulfill({ json: [] })
    return route.fulfill({ status: 404, json: {} })
  })
  await page.goto('/?section=wardrobe')
  const launcher = page.getByRole('button', { name: assistantName })
  const launchBounds = (await launcher.boundingBox())!
  expect(1440 - launchBounds.x - launchBounds.width).toBeLessThan(32)
  expect(900 - launchBounds.y - launchBounds.height).toBeLessThan(32)
  const stylistButton = page.getByRole('button', { name: 'Спросить стилиста' })
  await stylistButton.click()
  const chat = page.getByRole('dialog', { name: assistantName })
  await expect(chat.getByText('Стилист гардероба', { exact: true })).toBeVisible()
  const panel = (await chat.boundingBox())!
  expect(panel.y + panel.height).toBeLessThan(launchBounds.y)
  const input = chat.getByRole('textbox', { name: 'Сообщение Graphite' })
  await input.fill('Найди летнюю рубашку')
  await input.press('Enter')
  await expect(chat.getByRole('link', { name: 'Открыть в магазине' })).toHaveAttribute('href', url)
  await expect(chat.getByRole('link', { name: 'Страница товара' })).toHaveAttribute('href', url)
  await chat.getByRole('button', { name: 'В список желаний' }).click()
  await expect(chat.getByText('Добавлено в «Хочу купить»')).toBeVisible()
  expect(saved).toHaveLength(1)
  expect(requests).toHaveLength(1)
  await chat.getByRole('button', { name: 'Закрыть разговор' }).click()
  await expect(stylistButton).toBeFocused()
  await launcher.click()
  await expect(chat.getByText('Найди летнюю рубашку', { exact: true })).toHaveCount(1)
  await page.getByRole('navigation', { name: 'Разделы Graphite' }).getByRole('button', { name: 'Исследование' }).click()
  await expect(chat.getByText('Исследование', { exact: true })).toBeVisible()
  await input.fill('Дай ещё варианты')
  await input.press('Enter')
  await expect(chat.getByText('Продолжаю поиск.')).toBeVisible()
  expect(requests.map(request => request.section)).toEqual(['wardrobe', 'research'])
  expect(requests[1].conversationId).toBe(requests[0].conversationId)
  expect(requests[1].history?.at(-1)?.content).toContain(url)
})

test('photo attachments use browser wardrobe tools inside the same conversation', async ({ page }) => {
  let photoRequest: WardrobeChatRequest | undefined
  let toolOutcome: unknown
  let followup: OrchestratorAskRequest | undefined
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/wardrobe/data/')) return route.fulfill({ json: [] })
    if (path === '/api/wardrobe/agent/capabilities') return route.fulfill({ json: { configured: true, provider: 'polza', tools: [] } })
    if (path === '/api/wardrobe/agent/photos/inspect') return route.fulfill({ json: {
      id: request.postDataJSON().id, status: 'recognized', draft: null, description: 'Рубашка из льна.', uncertainties: [], provider: 'polza',
    } })
    if (path === '/api/wardrobe/agent/chat/stream') {
      photoRequest = request.postDataJSON() as WardrobeChatRequest
      return route.fulfill({ contentType: 'application/x-ndjson', body: [
        { type: 'tool_request', token: 'fixture-photo', call: { id: 'photo-one', name: 'wardrobe_inspect_image', arguments: { imageId: photoRequest.currentImageIds?.[0] } } },
        { type: 'result', reply: { text: 'На фото льняная рубашка.', status: 'completed', provider: 'polza', actions: [], sources: [], trace: [], warnings: [] } },
      ].map(event => JSON.stringify(event)).join('\n') + '\n' })
    }
    if (path === '/api/wardrobe/agent/tool-results/fixture-photo') {
      toolOutcome = request.postDataJSON()
      return route.fulfill({ json: { saved: true } })
    }
    if (path === '/api/orchestrator/ask/stream') {
      followup = request.postDataJSON() as OrchestratorAskRequest
      return route.fulfill(streamedReply(followup.message, 'Проверил календарь.'))
    }
    return route.fulfill({ status: 404, json: {} })
  })
  await page.goto('/?section=wardrobe')
  await page.getByRole('button', { name: assistantName }).click()
  const chat = page.getByRole('dialog', { name: assistantName })
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL())
  await chat.locator('input[type="file"]').setInputFiles({ name: 'shirt.png', mimeType: 'image/png', buffer: Buffer.from(png.split(',')[1], 'base64') })
  await expect(chat.getByRole('img', { name: 'shirt.png' })).toBeVisible()
  await chat.getByRole('button', { name: 'Отправить вопрос' }).click()
  await expect(chat.getByText('На фото льняная рубашка.')).toBeVisible()
  await expect(chat.getByRole('img', { name: 'shirt.png' })).toHaveCount(1)
  expect(photoRequest?.attachments?.[0]?.id).toBe(photoRequest?.currentImageIds?.[0])
  expect(toolOutcome).toMatchObject({ callId: 'photo-one', result: { ok: true, inspection: { status: 'recognized' } } })
  await page.getByRole('navigation', { name: 'Разделы Graphite' }).getByRole('button', { name: 'Дела и календарь' }).click()
  const input = chat.getByRole('textbox', { name: 'Сообщение Graphite' })
  await input.fill('Что у меня завтра по календарю?')
  await input.press('Enter')
  await expect(chat.getByText('Проверил календарь.')).toBeVisible()
  expect(followup?.history?.at(-1)).toEqual({ role: 'assistant', content: 'На фото льняная рубашка.' })
})

test('an unavailable cutout cannot save the original or leave a misleading success in the chat', async ({ page }) => {
  const modelWarning = 'Не удалось получить корректный ответ модели.'
  const toolResults: { result: { ok: boolean; code?: string } }[] = []
  let writes = 0
  let inspections = 0
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/wardrobe/data/actions') { writes++; return route.fulfill({ json: { message: 'Вещь добавлена.' } }) }
    if (path.startsWith('/api/wardrobe/data/')) return route.fulfill({ json: [] })
    if (path === '/api/wardrobe/agent/capabilities') return route.fulfill({ json: { configured: true, provider: 'polza', tools: [] } })
    if (path === '/api/wardrobe/photos/remove-background') return route.fulfill({ status: 503, json: { error: 'Обработчик недоступен' } })
    if (path === '/api/wardrobe/agent/photos/inspect') { inspections++; return route.fulfill({ status: 500, json: {} }) }
    if (path.startsWith('/api/wardrobe/agent/tool-results/')) {
      toolResults.push(request.postDataJSON())
      return route.fulfill({ json: { saved: true } })
    }
    if (path === '/api/wardrobe/agent/chat/stream') {
      const payload: WardrobeChatRequest = request.postDataJSON()
      const imageId = payload.currentImageIds?.[0]
      return route.fulfill({ contentType: 'application/x-ndjson', body: [
        { type: 'tool_request', token: 'clean', call: { id: 'clean', name: 'wardrobe_remove_background', arguments: { imageId } } },
        { type: 'tool_request', token: 'add', call: { id: 'add', name: 'wardrobe_add_from_image', arguments: { imageId } } },
        { type: 'result', reply: { text: 'Вещь добавлена.', status: 'completed', provider: 'polza', actions: [], sources: [], trace: [], warnings: [modelWarning] } },
      ].map(event => JSON.stringify(event)).join('\n') + '\n' })
    }
    return route.fulfill({ status: 404, json: {} })
  })
  await page.goto('/?section=wardrobe')
  await page.getByRole('button', { name: 'Спросить стилиста' }).click()
  const chat = page.getByRole('dialog', { name: assistantName })
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL())
  await chat.locator('input[type="file"]').setInputFiles({ name: 'jacket.png', mimeType: 'image/png', buffer: Buffer.from(png.split(',')[1], 'base64') })
  await expect(chat.getByRole('img', { name: 'jacket.png' })).toBeVisible()
  await chat.getByRole('textbox', { name: 'Сообщение Graphite' }).fill('Убери фон и добавь')
  await chat.getByRole('button', { name: 'Отправить вопрос' }).click()
  await expect(chat.getByText(/Вещь не добавлена, фото осталось в чате/)).toBeVisible()
  await expect(chat.getByText('Вещь добавлена.', { exact: true })).toHaveCount(0)
  await expect(chat.getByText(modelWarning, { exact: true })).toHaveCount(0)
  expect(toolResults.map(({ result }) => [result.ok, result.code])).toEqual([[false, 'cutout_unavailable'], [false, 'cutout_unavailable']])
  expect(writes).toBe(0)
  expect(inspections).toBe(0)
})

test('a photo can be retried after reload and saved with explicit details when recognition is down', async ({ page }) => {
  const cutoutFailed = 'Не удалось убрать фон. Напишите «Повтори добавление», чтобы продолжить с этим снимком.'
  const detailsNeeded = 'Фон удалён. Напишите название и цвет вещи, чтобы добавить её.'
  const added = 'Вещь «Синяя куртка» добавлена с фото без фона.'
  const draft: WardrobeGarmentDraft = { name: 'Синяя куртка', category: 'outerwear', color: 'blue', season: 'all', brand: '', notes: '' }
  const messages: WardrobeChatRequest[] = []
  const results: { callId: string; result: WardrobeClientResult }[] = []
  const writes: { garment: AgentGarment; photo: WardrobePhotoUpload }[] = []
  let original: Buffer
  let display: Buffer
  let cutoutId: string
  let reattachedCutoutId: string
  let submissions = 0
  let inspections = 0
  function response(...events: WardrobeAgentEvent[]) {
    return { contentType: 'application/x-ndjson', body: events.map(event => JSON.stringify(event)).join('\n') + '\n' }
  }
  function result(text: string, status: WardrobeAgentReply['status'], imageId?: string): WardrobeAgentEvent {
    return { type: 'result', reply: { text, status, provider: null, actions: [], sources: [], trace: [], warnings: [],
      ...(imageId ? { photoContinuation: { imageId } } : {}) } }
  }
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/wardrobe/data/actions') {
      const write = request.postDataJSON() as typeof writes[number]
      writes.push(write)
      return route.fulfill({ json: { message: added, recordId: write.garment.id } })
    }
    if (path === '/api/wardrobe/data/garments') return route.fulfill({ json: writes.map(({ garment, photo }) => ({
      ...garment, photo: { processing: photo.processing, displayUrl: '/api/wardrobe/test-cutout.png', originalUrl: '/api/wardrobe/test-original.png' },
    })) })
    if (path === '/api/wardrobe/test-cutout.png') return route.fulfill({ contentType: 'image/png', body: display })
    if (path === '/api/wardrobe/test-original.png') return route.fulfill({ contentType: 'image/png', body: original })
    if (path.startsWith('/api/wardrobe/data/')) return route.fulfill({ json: [] })
    if (path === '/api/wardrobe/agent/capabilities') return route.fulfill({ json: { configured: false, provider: null, tools: [] } })
    if (path === '/api/wardrobe/photos/remove-background') {
      submissions++
      return submissions === 1
        ? route.fulfill({ status: 503, json: { error: 'Обработчик недоступен' } })
        : route.fulfill({ json: { id: 'fixture', status: 'succeeded' } })
    }
    if (path === '/api/wardrobe/photos/jobs/fixture/result') return route.fulfill({ contentType: 'image/png', body: display })
    if (path === '/api/wardrobe/agent/photos/inspect') {
      inspections++
      return route.fulfill({ status: 503, json: { error: 'Сервис распознавания недоступен', code: 'vision_unavailable', retryable: true } })
    }
    if (path.startsWith('/api/wardrobe/agent/tool-results/')) {
      results.push(request.postDataJSON())
      return route.fulfill({ json: { saved: true } })
    }
    if (path === '/api/wardrobe/agent/chat/stream') {
      const payload = request.postDataJSON() as WardrobeChatRequest
      messages.push(payload)
      const imageId = messages[0].currentImageIds![0]
      if (messages.length === 1) return route.fulfill(response(
        { type: 'tool_request', token: 'failed', call: { id: 'failed', name: 'wardrobe_remove_background', arguments: { imageId } } },
        result(cutoutFailed, 'limited', imageId),
      ))
      if (messages.length === 2) return route.fulfill(response(
        { type: 'tool_request', token: 'cutout', call: { id: 'cutout', name: 'wardrobe_remove_background', arguments: { imageId } } },
        { type: 'tool_request', token: 'inspect', call: { id: 'inspect', name: 'wardrobe_add_from_image', arguments: { imageId: cutoutId } } },
        result(detailsNeeded, 'limited', cutoutId),
      ))
      if (messages.length === 3) {
        const reattachedId = payload.currentImageIds![0]
        reattachedCutoutId = 'cutout-' + createHash('sha256').update(reattachedId + ':' + cutoutId.slice('cutout-'.length)).digest('hex')
        return route.fulfill(response(
          { type: 'tool_request', token: 'cached', call: { id: 'cached', name: 'wardrobe_remove_background', arguments: { imageId: reattachedId } } },
          { type: 'tool_request', token: 'inspect-copy', call: { id: 'inspect-copy', name: 'wardrobe_add_from_image', arguments: { imageId: reattachedCutoutId } } },
          result(detailsNeeded, 'limited', reattachedCutoutId),
        ))
      }
      return route.fulfill(response(
        { type: 'tool_request', token: 'save', call: { id: 'save', name: 'wardrobe_add_from_image', arguments: { imageId: reattachedCutoutId, fallbackDraft: draft } } },
        result(added, 'completed'),
      ))
    }
    return route.fulfill({ status: 404, json: {} })
  })
  await page.goto('/?section=wardrobe')
  await page.getByRole('button', { name: 'Спросить стилиста' }).click()
  const chat = page.getByRole('dialog', { name: assistantName })
  const input = chat.getByRole('textbox', { name: 'Сообщение Graphite' })
  const [originalData, displayData] = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 12
    canvas.height = 12
    const context = canvas.getContext('2d')!
    context.fillStyle = 'blue'
    context.fillRect(0, 0, 12, 12)
    const original = canvas.toDataURL()
    context.clearRect(0, 0, 4, 12)
    return [original, canvas.toDataURL()]
  })
  original = Buffer.from(originalData.split(',')[1], 'base64')
  display = Buffer.from(displayData.split(',')[1], 'base64')
  cutoutId = 'cutout-' + createHash('sha256').update(original).digest('hex')
  await chat.locator('input[type="file"]').setInputFiles({ name: 'jacket.png', mimeType: 'image/png', buffer: original })
  await expect(chat.getByRole('img', { name: 'jacket.png' })).toBeVisible()
  await input.fill('Привет, удали фон и добавь вещь в гардероб')
  await input.press('Enter')
  await expect(chat.getByText(cutoutFailed, { exact: true })).toHaveCount(1)
  expect(writes).toHaveLength(0)
  expect(inspections).toBe(0)

  await page.reload()
  await page.getByRole('button', { name: 'Спросить стилиста' }).click()
  await expect(chat.getByRole('img', { name: 'jacket.png' })).toHaveCount(1)
  await input.fill('Повтори добавление')
  await input.press('Enter')
  await expect(chat.getByText(detailsNeeded, { exact: true })).toHaveCount(1)
  await expect(chat.getByText('Фон удалён. Фото без фона готово.', { exact: true })).toHaveCount(0)
  await expect(chat.getByRole('img', { name: 'Фото без фона' })).toBeVisible()
  const originalId = messages[0].currentImageIds![0]
  expect(messages[1].currentImageIds).toEqual([])
  expect(messages[1].photoContinuation).toEqual({ imageId: originalId })
  expect(messages[1].attachments).toContainEqual({ id: originalId, name: 'jacket.png', processing: 'original' })
  expect(writes).toHaveLength(0)

  await chat.locator('input[type="file"]').setInputFiles({ name: 'jacket-copy.png', mimeType: 'image/png', buffer: original })
  await expect(chat.getByRole('img', { name: 'jacket-copy.png' })).toBeVisible()
  await input.fill('Удали фон и добавь в гардероб')
  await input.press('Enter')
  await expect(chat.getByText(detailsNeeded, { exact: true })).toHaveCount(2)
  const reattachedId = messages[2].currentImageIds![0]
  expect(reattachedId).not.toBe(originalId)
  expect(messages[2].photoContinuation).toBeUndefined()
  expect(submissions).toBe(2)

  await input.fill('Синяя куртка')
  await input.press('Enter')
  await expect(chat.getByText(added, { exact: true })).toHaveCount(1)
  await expect(chat.getByRole('button', { name: 'Открыть вещь' })).toBeVisible()
  expect(messages[3].currentImageIds).toEqual([])
  expect(messages[3].photoContinuation).toEqual({ imageId: reattachedCutoutId! })
  expect(messages[3].attachments).toContainEqual({ id: cutoutId, name: 'jacket.png', processing: 'background-removed', sourceImageId: originalId })
  expect(messages[3].attachments).toContainEqual({ id: reattachedCutoutId!, name: 'jacket-copy.png', processing: 'background-removed', sourceImageId: reattachedId })
  expect(results).toMatchObject([
    { callId: 'failed', result: { ok: false, code: 'cutout_unavailable' } },
    { callId: 'cutout', result: { ok: true, image: { id: cutoutId } } },
    { callId: 'inspect', result: { ok: false, code: 'vision_unavailable' } },
    { callId: 'cached', result: { ok: true, image: { id: reattachedCutoutId! } } },
    { callId: 'inspect-copy', result: { ok: false, code: 'vision_unavailable' } },
    { callId: 'save', result: { ok: true, garment: draft } },
  ])
  expect(submissions).toBe(2)
  expect(inspections).toBe(3)
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({
    garment: draft, photo: { processing: 'background-removed', original: original.toString('base64'), display: display.toString('base64') },
  })
})

test('wardrobe receipts keep the garment link without repeating the chat answer', async ({ page }) => {
  const cutout = 'Фон удалён. Фото без фона готово.'
  const added = 'Вещь «Футболка» добавлена с фото без фона.'
  const receiptOnly = 'Фото вещи проверено.'
  await page.addInitScript(({ cutout, added, receiptOnly }) => {
    sessionStorage.setItem('orchestrator.chat.v1.default', JSON.stringify([{
      id: 1, question: 'Убери фон и добавь',
      wardrobe: { text: cutout + '\n\n**' + added + '**', status: 'completed', actions: [], sources: [], warnings: [] },
      receipts: [
        { id: 'cutout', tool: 'wardrobe_remove_background', summary: cutout },
        { id: 'add', tool: 'wardrobe_add_from_image', summary: added, garmentId: 'shirt' },
        { id: 'check', tool: 'wardrobe_inspect_image', summary: receiptOnly },
      ],
    }]))
  }, { cutout, added, receiptOnly })
  await page.route('**/api/**', route => route.fulfill({ status: 404, json: {} }))
  await page.goto('/?section=wardrobe')
  await page.getByRole('button', { name: 'Спросить стилиста' }).click()
  const chat = page.getByRole('dialog', { name: assistantName })
  await expect(chat.getByText(cutout, { exact: true })).toHaveCount(1)
  await expect(chat.getByText(added, { exact: true })).toHaveCount(1)
  await expect(chat.getByText(receiptOnly, { exact: true })).toBeVisible()
  await expect(chat.getByRole('button', { name: 'Открыть вещь' })).toBeVisible()
})

for (const domain of ['planning', 'finance'] as const) {
  test(`drawer opens the exact ${domain} draft in the demo profile after reload and Back`, async ({ page }) => {
    const now = () => new Date('2026-12-09T05:00:00Z')
    const planning = new PlanningService(new PlanningStore(':memory:', SecretBox.ephemeral(), now), undefined, { clock: now })
    const finance = new FinanceService(new MemoryFinanceStore(), undefined, undefined, { now })
    const financeChat = new FinanceChatService(finance, undefined, now)
    const orchestrator = new OrchestratorService({ planning, finance, financeChat }, new OrchestratorStore(':memory:'), undefined, now)
    const api = createApp(undefined, { planning, finance, financeChat, orchestrator, now })
    try {
      await finance.createDraft('demo', { description: 'Другой черновик' })
      await page.route('**/api/**', async route => {
        const request = route.request(), url = new URL(request.url())
        if (!/^\/api\/(orchestrator|finance|planning)\//.test(url.pathname)) return route.fulfill({ status: 404, json: {} })
        const payload = request.postData() ?? undefined
        const response = await api.inject({ method: request.method() as 'GET' | 'POST' | 'DELETE',
          url: url.pathname + url.search, payload, headers: payload ? { 'content-type': 'application/json' } : {} })
        await route.fulfill({ status: response.statusCode, contentType: String(response.headers['content-type']), body: response.body })
      })
      await page.goto('/?section=assistant&financeProfile=demo')
      await page.getByRole('button', { name: 'Агент Graphite' }).click()
      const input = page.getByRole('textbox', { name: 'Сообщение Graphite' })
      await expect(input).toHaveAttribute('maxlength', '1000')
      await input.fill(domain === 'planning' ? 'Запланируй тренировку 2026-12-09 с 16:00 до 16:45' : '/expense 123,45 обед')
      await page.getByRole('button', { name: 'Отправить вопрос' }).click()
      await page.getByText('Детали', { exact: true }).click()
      const open = page.getByRole('button', { name: /Открыть черновик в разделе/ })
      await open.click()
      const url = new URL(page.url()), id = url.searchParams.get('draftId')!
      expect(id).toBeTruthy()
      expect(url.searchParams.get('section') ?? 'finance').toBe(domain)
      await page.reload()
      if (domain === 'planning') {
        const panel = page.locator('.pl-draft')
        await expect(panel.getByLabel('Окончание')).toHaveValue('16:45')
        await panel.getByLabel('Название').fill('Проверенная тренировка')
        await panel.getByRole('button', { name: 'Сохранить' }).click()
        await expect(page.getByText(/Сохранено: 1 соб/)).toBeVisible()
        expect(planning.store.events('demo')[0].title).toBe('Проверенная тренировка')
        expect(planning.store.draft('demo', id)).toBeNull()
      } else {
        const panel = page.locator('.finance-panel[aria-current=true]')
        await expect(panel).toBeFocused()
        const draft = await financeChat.pendingDraft('demo', id)
        expect(draft?.amount).toBe(12345)
        await expect(panel.getByLabel('Сумма, ₽', { exact: true })).toHaveValue('123,45')
      }
      await page.goBack()
      await expect(page.getByRole('button', { name: 'Сегодня', exact: true })).toHaveAttribute('aria-current', 'page')
      await page.getByRole('button', { name: 'Агент Graphite' }).click()
      await expect(page.getByRole('dialog', { name: 'Агент Graphite' }).getByRole('button', { name: /Открыть черновик в разделе/ })).toBeVisible()
    } finally { await api.close() }
  })
}

test('finance insights compare the displayed periods, open exact duplicate records and prepare a payment draft', async ({ page }) => {
  const now = () => new Date('2026-03-31T09:00:00Z')
  const store = new MemoryFinanceStore()
  const planning = new PlanningService(new PlanningStore(':memory:', SecretBox.ephemeral(), now), undefined, { clock: now })
  const finance = new FinanceService(store, undefined, undefined, { now })
  const financeChat = new FinanceChatService(finance, undefined, now)
  const payments = new PaymentService(store, finance, planning, { now })
  const api = createApp(undefined, { planning, finance, financeChat, payments, now })
  try {
    async function post(date: string, amount: number, description: string) {
      const draft = await finance.createDraft('demo', { kind: 'expense', date, amount, description, accountId: 'cash', categoryId: 'food' })
      return finance.confirmDraft('demo', draft.id)
    }
    await post('2026-02-28', 10_000, 'Февраль')
    await post('2026-03-28', 20_000, 'Март')
    await post('2026-03-31', 29_900, 'Такси')
    await post('2026-03-31', 29_900, 'Такси')
    await post('2026-03-31', 29_900, 'Другая покупка')
    const payment = await payments.create('demo', { title: 'Интернет', amount: 120_000, dueDate: '2026-04-02', accountId: 'cash', categoryId: 'home' })
    const before = await finance.state('demo')
    await page.route('**/api/**', async route => {
      const request = route.request(), url = new URL(request.url())
      if (!/^\/api\/(orchestrator|finance|planning)\//.test(url.pathname)) return route.fulfill({ status: 404, json: {} })
      const payload = request.postData() ?? undefined
      const response = await api.inject({ method: request.method() as 'GET' | 'POST',
        url: url.pathname + url.search, payload, headers: payload ? { 'content-type': 'application/json' } : {} })
      await route.fulfill({ status: response.statusCode, contentType: String(response.headers['content-type']), body: response.body })
    })
    await page.clock.setFixedTime(now())
    await page.goto('/?section=assistant&financeProfile=demo')
    await expect(page.locator('.or-insights').getByText('Расходы выросли на 100% к сопоставимому периоду прошлого месяца.')).toBeVisible()
    await page.getByRole('button', { name: 'Разобрать расходы', exact: true }).click()
    const chat = page.getByRole('dialog', { name: 'Агент Graphite' })
    await expect(chat.getByText(/За 2026-03-01 — 2026-03-28 учтено расходов/)).toBeVisible()
    await expect(chat.getByRole('button', { name: /Расходы 2026-03-01 — 2026-03-28 · операций: 1/ })).toBeVisible()
    await chat.getByRole('button', { name: 'Закрыть разговор' }).click()

    await page.getByRole('button', { name: 'Сверить операции', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Операции · 2' })).toBeVisible()
    await expect(page.getByText('Такси', { exact: true })).toHaveCount(2)
    await expect(page.getByText('Другая покупка', { exact: true })).toHaveCount(0)
    await page.goBack()

    await page.getByRole('button', { name: 'Уже оплатил — подготовить черновик' }).click()
    const panel = page.locator('.finance-panel[aria-current=true]')
    await expect(panel.getByLabel('Сумма, ₽', { exact: true })).toHaveValue('1200,00')
    const after = await finance.state('demo')
    expect(after.accounts).toEqual(before.accounts)
    expect(after.operations).toEqual(before.operations)
    const draftId = new URL(page.url()).searchParams.get('draftId')
    const retry = await payments.draft('demo', payment.id, '2026-04-02T09:00')
    expect(retry.id).toBe(draftId)
    await panel.getByRole('button', { name: 'Подтвердить запись' }).click()
    await expect.poll(async () => (await finance.state('demo')).operations.length).toBe(before.operations.length + 1)
    await expect(payments.draft('demo', payment.id, '2026-04-02T09:00')).rejects.toThrow('уже записана')
    const refreshed = await api.orchestrator.briefing('demo', undefined, true)
    expect(refreshed.insights.some(insight => insight.rule === 'payment_soon')).toBe(false)
  } finally { await api.close(); planning.close() }
})

test('calendar offers payment and two checked time blocks without a chat request', async ({ page }) => {
  const now = () => new Date('2026-12-09T08:00:00Z')
  const store = new MemoryFinanceStore()
  const planning = new PlanningService(new PlanningStore(':memory:', SecretBox.ephemeral(), now), undefined, { clock: now })
  const finance = new FinanceService(store, undefined, undefined, { now })
  const payments = new PaymentService(store, finance, planning, { now })
  const api = createApp(undefined, { planning, finance, payments, now })
  try {
    const task = planning.createTask('demo', { title: 'Отчёт', due: '2026-12-08', durationMinutes: 45 })
    const meeting = planning.createEvent('demo', { title: 'Встреча с командой', start: '2026-12-09T10:00:00Z', end: '2026-12-09T11:00:00Z' })
    const payment = await payments.create('demo', { title: 'Интернет', amount: 120_000, dueDate: '2026-12-09', time: '18:00', accountId: 'cash', categoryId: 'home' })
    const before = await finance.state('demo')
    await page.route('**/api/**', async route => {
      const request = route.request(), url = new URL(request.url())
      if (url.pathname === '/api/planning/capabilities') return route.fulfill({
        json: { ...planning.capabilities(), ai: { configured: true, provider: 'polza', model: 'test/calendar-model' } },
      })
      if (!/^\/api\/(orchestrator|finance|planning)\//.test(url.pathname)) return route.fulfill({ status: 404, json: {} })
      const payload = request.postData() ?? undefined
      const response = await api.inject({ method: request.method() as 'GET' | 'POST',
        url: url.pathname + url.search, payload, headers: payload ? { 'content-type': 'application/json' } : {} })
      await route.fulfill({ status: response.statusCode, contentType: String(response.headers['content-type']), body: response.body })
    })
    await page.clock.setFixedTime(now())
    await page.goto('/?section=planning&financeProfile=demo')
    const calendar = page.getByRole('region', { name: 'Ассистент предлагает' })
    const taskAction = calendar.getByRole('button', { name: 'Выделить время на задачу' })
    const prepAction = calendar.getByRole('button', { name: 'Запланировать подготовку' })
    await expect(taskAction).toBeVisible()
    await expect(prepAction).toBeVisible()
    await expect(calendar.getByRole('button', { name: /Уже оплатил/ })).toBeVisible()
    expect(planning.store.events('demo')).toEqual([meeting])
    expect((await finance.state('demo')).drafts).toEqual(before.drafts)

    await taskAction.click()
    const draft = page.locator('.pl-draft')
    await expect(draft.getByLabel('Название')).toHaveValue('Поработать над задачей: Отчёт')
    expect(planning.store.events('demo')).toEqual([meeting])
    await draft.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(taskAction).toHaveCount(0)
    expect(planning.store.task('demo', task.id)?.status).toBe('open')
    const taskBlock = planning.store.events('demo').find(event => event.calendarBlockFor?.kind === 'overdue_task')!
    expect(Date.parse(taskBlock.end) - Date.parse(taskBlock.start)).toBe(45 * 60_000)

    await prepAction.click()
    await expect(draft.getByLabel('Название')).toHaveValue('Подготовка: Встреча с командой')
    expect(planning.store.events('demo')).toHaveLength(2)
    await draft.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(prepAction).toHaveCount(0)
    const prep = planning.store.events('demo').find(event => event.calendarBlockFor?.kind === 'event_preparation')!
    expect(Date.parse(prep.end)).toBeLessThanOrEqual(Date.parse(meeting.start))
    expect(Date.parse(prep.start)).toBeGreaterThanOrEqual(Date.parse(taskBlock.end))

    await calendar.getByRole('button', { name: /Уже оплатил/ }).click()
    const paymentDraft = page.locator('.finance-panel[aria-current=true]')
    await expect(paymentDraft.getByLabel('Сумма, ₽', { exact: true })).toHaveValue('1200,00')
    expect((await finance.state('demo')).accounts).toEqual(before.accounts)
    await paymentDraft.getByRole('button', { name: 'Подтвердить запись' }).click()
    await expect.poll(async () => (await finance.state('demo')).operations.length).toBe(1)
    expect(planning.store.task('demo', payment.planningTaskId)?.status).toBe('done')
    await page.goBack()
    await expect(calendar.getByRole('button', { name: /Уже оплатил/ })).toHaveCount(0)
    await page.getByRole('tab', { name: 'Настройки' }).click()
    await expect(page.getByText(/Подключена модель test\/calendar-model \(Polza AI\)/)).toBeVisible()
  } finally { await api.close(); planning.close() }
})
