import { expect, test, type Page } from '@playwright/test'
import type { ResearchResult } from '../../shared/research.ts'
import type { TrendProfile } from '../../shared/trends.ts'

const question = 'Какие практики команды стоит сохранить в следующем семестре?'
const result: ResearchResult = {
  researchId: '5b927ca1-4874-4308-b6b0-2200747d2310', question, mode: 'answer', createdAt: '2026-12-08T12:00:00Z',
  status: 'completed', confidence: 'high', stopReason: 'Основания проверены',
  answer: 'Команда выделила две практики, которые помогали держать общий темп работы.\n\n- **Короткие демо по пятницам.** Участники показывали работающую версию и сразу получали обратную связь. [doc:1]\n- **Журнал решений.** Запись контекста и причин выбора помогала вернуться к задаче после перерыва. [web:2]',
  claims: [{ text: 'Короткие демо по пятницам.', sourceIds: ['doc:1'], support: 'document',
    quotes: [{ sourceId: 'doc:1', quote: 'По пятницам участники показывали работающую версию.' }] }],
  knowledgeSuggestions: [{ sourceId: 'web:2', note: 'Описание журнала решений' }], sources: [
    { id: 'doc:1', title: 'Ретроспектива осеннего семестра', kind: 'knowledge', location: 'upload:' + JSON.stringify(['all', 'Архив · "Демо".md']) + ' · Команда / Итоги', read: true, snippet: 'На пятничных демо мы успевали обсудить результат до следующего спринта.', url: 'javascript:void(0)' },
    { id: 'web:2', title: 'Как команда ведёт журнал решений', kind: 'web', read: true, snippet: 'У каждого решения есть контекст, автор и дата.', url: 'https://example.org/decisions', publishedAt: '2026-12-01' },
    { id: 'doc:3', title: 'Заметки участников после демо', kind: 'knowledge', location: 'Команда / Встречи', read: true, snippet: 'Список вопросов после встречи.' },
    { id: 'web:4', title: 'Архив демонстраций', kind: 'web', read: false, snippet: 'Записи командных встреч.' },
  ],
  gaps: ['Отзывы собраны за один семестр.'], trace: [{ runId: 'r1', caller: 'api', tool: 'search_knowledge', label: 'Ищу в базе знаний «команда»', summary: 'Выполнено', status: 'ok', durationMs: 25 }],
  metrics: { durationMs: 12000, modelCalls: 0, promptTokens: 0, completionTokens: 0, searches: 1, reads: 1, cachedCalls: 0, errors: 0 },
}
const profile: TrendProfile = { id: 'demo', interests: ['ИИ в образовании'], goals: ['Учёба'], context: [], excludedTopics: [], experience: '', allowInterestQueries: false, updatedAt: result.createdAt }
async function mockApi(page: Page, legacy = false) {
  const documents: { id: string; title: string; domain: string; updatedAt: string }[] = []
  const results = new Map<string, ResearchResult>()
  const calls: { path: string; body: Record<string, unknown> | null; profile: string | null; method: string }[] = []
  const requests = new Map<string, Record<string, unknown>>()
  let rebuilt = false
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), method = req.method()
    const path = url.pathname.replace(/^\/api\/research/, '')
    const body = req.postData() ? req.postDataJSON() : null
    const json = (value: unknown) => route.fulfill({ json: value })
    const missing = () => route.fulfill({ status: 404, json: { error: 'Маршрут отсутствует' } })
    if (path === '/capabilities') return json({ sources: ['knowledge', 'memory', 'web', 'graph', 'rss'], planner: 'polza' })
    if (path.startsWith('/api/') && !path.startsWith('/api/trends/profiles/')) return missing()
    calls.push({ path, body, profile: body?.profileId ?? url.searchParams.get('profileId'), method })
    if (path === '/profile' || path === '/api/trends/profiles/demo') {
      if (legacy && path === '/profile') return missing()
      return json({ ...profile, ...body })
    }
    if (path === '/history') return legacy ? missing() : json([...results.values()].reverse())
    if (path.endsWith('/snapshot')) {
      const id = path.split('/')[1]
      return results.has(id) && !legacy ? json({ result: results.get(id), request: requests.get(id) }) : missing()
    }
    if (path.endsWith('/repeat')) return json({ ...results.get(path.split('/')[1]), researchId: 'repeated' })
    if (path.endsWith('/save')) return json({ deduplicated: path.endsWith('/answer/save') })
    if (path === '' || path.endsWith('/followup')) {
      // Like the server: without a mode, the wording of the question decides.
      const mode = body.mode ?? (/тренды/i.test(body.question) ? 'trends' : 'answer')
      const item: ResearchResult = { ...result, question: body.question, mode, researchId: 'result-' + (results.size + 1) }
      if (path.endsWith('/followup')) {
        item.parentResearchId = path.split('/')[1]
        item.knowledgeSuggestions = []
        item.answer = 'С даты первой встречи.'
        item.claims = [{ text: 'Дата указана в заметках.', sourceIds: ['doc:1'], quotes: [] }]
      }
      if (mode === 'trends') {
        item.trends = { windowDays: 7, referenceTime: item.createdAt, signals: [
          { id: 's1', title: 'Проектное обучение', signal: 'rising', growthPercent: 75, currentMentions: 7, previousMentions: 4, sourceCount: 3, evidenceIds: ['web:2'] },
        ] }
        item.answer = 'За неделю в выборке появилось **семь публикаций** о проектном обучении. За предыдущую неделю их было четыре. [signal-s1]\n\nАвторы обсуждают, как студенческие команды планируют спринты и показывают промежуточные результаты. [web:2]'
        item.sources = [
          { id: 'signal-s1', title: 'Проектное обучение за неделю', kind: 'rss', evidenceRefs: ['web:2'], read: true, snippet: 'В текущем окне семь публикаций из трёх изданий.' },
          { id: 'web:2', title: 'Как студенты проводят проектные спринты', kind: 'rss', read: false, snippet: 'Практики студенческих команд.', url: 'https://edu.example.org/sprints' },
          { id: 'web:3', title: 'Как оценивать результат проекта', kind: 'rss', read: false, snippet: 'Критерии и примеры оценивания.', url: 'https://example.org/projects' },
        ]
      }
      requests.set(item.researchId, { ...requests.get(item.parentResearchId || ''), ...body })
      results.set(item.researchId, item)
      return json(item)
    }
    if (path.includes('/sources/')) return json({ text: 'Полный текст из протокола команды.' })
    if (path === '/knowledge/documents') {
      if (method === 'GET') return json(documents)
      if (body.filename === 'rules.pdf') return route.fulfill({ status: 400, json: { error: 'Не удалось прочитать файл .pdf. Проверьте формат и защиту паролем.' } })
      documents.push({ id: 'doc-id', title: body.filename, domain: body.domain, updatedAt: result.createdAt })
      return json({ deduplicated: false })
    }
    if (path === '/knowledge/documents/doc-id' && method === 'DELETE') { documents.length = 0; return route.fulfill({ status: 204 }) }
    if (path === '/graph/rebuild' || path === '/graph/stats') {
      if (method === 'POST') rebuilt = true
      return json({ entities: rebuilt ? 1 : 0, edges: 0 })
    }
    if (path === '/graph/entities') return json(rebuilt && url.searchParams.get('q') === 'архив' ? [{ id: 'n', name: 'Архив профиля', domain: 'planning' }] : [])
    if (results.has(path.slice(1))) {
      if (method === 'GET') return json(results.get(path.slice(1)))
      if (method === 'DELETE') {
        if (legacy) return missing()
        results.delete(path.slice(1))
        return route.fulfill({ status: 204 })
      }
    }
    return missing()
  })
  return calls
}
async function shot(page: Page, name: string) {
  if (!process.env.RESEARCH_SHOTS) return
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: process.env.RESEARCH_SHOTS + '/' + name + '.png', animations: 'disabled' })
}
const composer = (page: Page) => page.getByRole('textbox', { name: /Задайте вопрос/ })

test('Вопрос, ссылки, журнал, уточнение и история профиля', async ({ page }) => {
  const calls = await mockApi(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?financeProfile=demo')
  await page.getByRole('navigation', { name: 'Разделы Graphite' }).getByRole('button', { name: 'Исследование' }).click()
  await expect(page.getByRole('button', { name: 'Поиск трендов' })).toHaveCount(0)
  const sources = page.getByRole('button', { name: /^Источники · / })
  await expect(sources).toContainText('Документы + Интернет')
  await shot(page, 'research-home')
  await sources.click()
  await expect(page.getByRole('switch', { name: 'Новости' })).toBeDisabled()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await expect(sources).toBeFocused()
  await composer(page).fill(question)
  await composer(page).press('Shift+Enter')
  await expect(composer(page)).toHaveValue(question + '\n')
  await composer(page).press('Enter')
  await expect(page.getByText('Короткие демо по пятницам.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Ретроспектива осеннего семестра/ })).toContainText('Мои документы · Команда / Итоги')
  expect(calls.find(c => c.path === '')?.body).toEqual({ question, profileId: 'demo', domain: 'all', depth: 'standard',
    output: 'brief', sources: ['knowledge', 'web'], allowPrivateToModel: false, windowDays: 7, remember: true, saveToKnowledge: 'auto' })
  await shot(page, 'research-answer')
  await page.getByRole('button', { name: /^Источник 1 ·/ }).click()
  await expect(page.getByRole('tooltip')).toHaveText('По пятницам участники показывали работающую версию.')
  await expect(page.locator('.rs-preview small')).toHaveText('Мои документы · Команда / Итоги')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Ещё источников: 1' }).click()
  const drawer = page.getByRole('dialog', { name: 'Источники' })
  await expect(drawer.locator('.rs-source-detail').first().locator('.rs-source-meta > span')).toHaveText('Мои документы · Команда / Итоги')
  await expect(drawer.locator('a[href^="javascript:"]')).toHaveCount(0)
  await expect(drawer.getByRole('link', { name: 'Открыть example.org' })).toHaveAttribute('rel', 'noopener noreferrer')
  await drawer.getByRole('button', { name: 'Открыть фрагмент' }).first().click()
  await expect(drawer.getByText('Полный текст из протокола команды.')).toBeVisible()
  await shot(page, 'research-sources')
  await page.keyboard.press('Escape')
  await page.getByText('Как искал', { exact: true }).click()
  await expect(page.getByText('Ищу в базе знаний «команда»')).toBeVisible()
  await page.getByRole('textbox', { name: 'Задать уточняющий вопрос' }).fill('С какой даты?')
  await page.getByRole('button', { name: 'Отправить уточнение' }).click()
  await expect(page.getByText('С даты первой встречи.')).toBeVisible()
  await expect(page.getByRole('article', { name: 'Результат исследования' })).toHaveCount(2)
  await expect(page.getByText('Основания ответа')).toBeVisible()
  await page.getByRole('button', { name: 'Новое исследование' }).click()
  await page.getByRole('button', { name: new RegExp(question.slice(0, 20)) }).click()
  await expect(page.getByText('Короткие демо по пятницам.')).toBeVisible()
  expect(calls.every(c => c.profile === 'demo')).toBe(true)
})

test('Мобильная версия, тренды, резервные маршруты и документы', async ({ page }) => {
  const calls = await mockApi(page, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?section=trends&financeProfile=demo')
  await expect(page.getByRole('button', { name: /^Источники ·/ })).toBeVisible()
  await shot(page, 'research-mobile-390')
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Настройки' })).toContainText('модели через Polza AI при любой настройке')
  await page.getByLabel('Интересы профиля').fill('Проектное обучение')
  await page.getByLabel('Область').selectOption('planning')
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await page.getByRole('button', { name: 'Тренды: Проектное обучение' }).click()
  await composer(page).press('Enter')
  await page.getByRole('button', { name: /Растёт/ }).click()
  await expect(page.getByRole('button', { name: /^Как студенты проводят проектные спринты/ })).toHaveClass(/is-highlight/)
  await expect(page.getByText(/\+75% · 7 против 4 публикаций · 3 издателя/)).toBeVisible()
  await shot(page, 'research-mobile-trends')
  if (process.env.RESEARCH_SHOTS) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('.rs-conversation').evaluate(el => { el.scrollTop = 0 })
    await shot(page, 'research-trends')
    await page.setViewportSize({ width: 390, height: 844 })
  }
  expect(calls.find(c => c.path === '')?.body).toMatchObject({ question: 'Тренды: Проектное обучение', windowDays: 7, domain: 'planning', profileId: 'demo' })
  expect(calls.find(c => c.method === 'PUT' && c.path.endsWith('/profiles/demo'))?.body).toMatchObject({ goals: ['Учёба'], interests: ['Проектное обучение'] })
  await page.reload()
  await page.locator('.rs-recent > button').first().click()
  page.once('dialog', d => d.accept())
  await page.getByRole('button', { name: 'Удалить исследование' }).click()
  await expect(page.locator('.rs-recent > button')).toHaveCount(0)
  const fileChooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Добавить', exact: true }).click()
  await page.getByRole('button', { name: 'Загрузить документ' }).click()
  await (await fileChooser).setFiles({ name: 'rules.pdf', mimeType: 'application/pdf', buffer: Buffer.from('pdf') })
  const drawer = page.getByRole('dialog', { name: 'Мои документы' })
  await drawer.getByRole('button', { name: 'Загрузить документ' }).click()
  await expect(drawer.getByRole('alert')).toContainText('Не удалось прочитать файл .pdf')
  expect(calls.find(c => c.body?.filename === 'rules.pdf')?.body?.contentBase64).toBe(Buffer.from('pdf').toString('base64'))
  await drawer.getByLabel('Файл', { exact: true }).setInputFiles({ name: 'rules.md', mimeType: 'text/markdown', buffer: Buffer.from('# Архив') })
  await drawer.getByLabel('Область').selectOption('planning')
  await drawer.getByRole('button', { name: 'Загрузить документ' }).click()
  const remove = drawer.getByRole('button', { name: 'Удалить rules.md' })
  await expect(remove).toBeVisible()
  expect(calls.find(c => c.body?.filename === 'rules.md')?.body).toMatchObject({ filename: 'rules.md', content: '# Архив', domain: 'planning', profileId: 'demo' })
  page.once('dialog', d => d.dismiss())
  await remove.click()
  await expect(remove).toBeVisible()
  page.once('dialog', d => d.accept())
  await remove.click()
  await expect(drawer.getByText('В базе знаний пока нет документов.')).toBeVisible()
  await drawer.getByRole('button', { name: 'Перестроить' }).click()
  await expect(drawer.getByText('Граф перестроен.')).toBeVisible()
  await drawer.getByLabel('Поиск сущностей').fill('архив')
  await drawer.getByRole('button', { name: 'Найти' }).click()
  await expect(drawer.getByText('Архив профиля')).toBeVisible()
  expect(await drawer.evaluate(el => el.clientWidth)).toBe(390)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('Остановка и повторный запуск исследования', async ({ page }) => {
  await mockApi(page)
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/research', async route => { await pending; await route.abort().catch(() => {}) }, { times: 1 })
  await page.goto('/?section=research')
  await composer(page).fill(question)
  await page.getByRole('button', { name: 'Начать исследование' }).click()
  await page.getByRole('button', { name: 'Остановить' }).click()
  await expect(page.getByText('Исследование остановлено.')).toBeVisible()
  release()
  await page.getByRole('button', { name: 'Повторить', exact: true }).click()
  await expect(page.getByText('Короткие демо по пятницам.')).toBeVisible()
})

test('Удаление локально при наличии списка истории и отсутствии DELETE', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/research/result-*?*', async route => {
    if (route.request().method() === 'DELETE') return route.fulfill({ status: 404, json: {} })
    return route.fallback()
  })
  await page.goto('/?section=research')
  await composer(page).fill(question)
  await page.getByRole('button', { name: 'Начать исследование' }).click()
  await expect(page.getByText('Короткие демо по пятницам.')).toBeVisible()
  page.once('dialog', d => d.accept())
  await page.getByRole('button', { name: 'Удалить исследование' }).click()
  await expect(page.getByRole('heading', { name: /Что исследуем сегодня/ })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Скрыто только на этом устройстве' })).toBeVisible()
  const loaded = page.waitForResponse(response => response.url().includes('/api/research/history?'))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await loaded
  await expect(page.locator('.rs-recent')).toContainText('Здесь появятся ваши исследования')
  await expect(page.locator('.rs-recent > button')).toHaveCount(0)
})

test.describe('HTTP и браузер с изолированной базой знаний', () => {
  let fixture: import('node:child_process').ChildProcess
  let origin: string, parentId: string, privateId: string
  test.beforeAll(async () => {
    const { fork } = await import('node:child_process')
    const { fileURLToPath } = await import('node:url')
    fixture = fork(fileURLToPath(new URL('./research-fixture.mts', import.meta.url)), [], {
      cwd: fileURLToPath(new URL('../../backend/', import.meta.url)), execArgv: ['--import', 'tsx'], stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    })
    const ready = await new Promise<{ url: string; privateId: string; parentId: string }>((resolve, reject) => {
      fixture.once('message', message => resolve(message as { url: string; privateId: string; parentId: string }))
      fixture.once('exit', code => reject(new Error('HTTP fixture exited: ' + code)))
    })
    origin = ready.url; parentId = ready.parentId; privateId = ready.privateId
  })
  test.afterAll(() => { fixture?.kill() })
  test.beforeEach(async ({ page, baseURL }) => {
    // Serve Vite assets at the fixture origin. API streams go straight to the socket.
    await page.route(origin + '/**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname.startsWith('/api/')) return route.continue()
      const response = await route.fetch({ url: baseURL + url.pathname + url.search })
      await route.fulfill({ response })
    })
    await page.goto(origin + '/?section=research')
  })

  test('Остановка потока закрывает сокет и прерывает коннектор', async ({ page }) => {
    await composer(page).fill('Проверяем остановку поиска')
    await composer(page).press('Enter')
    await expect(page.locator('.rs-progress [data-state="started"]').filter({ hasText: 'Ищу в интернете' })).toBeVisible()
    await page.getByRole('button', { name: 'Остановить' }).click()
    await expect(page.getByRole('alert')).toContainText('Исследование остановлено.')
    await expect.poll(async () => {
      const observed = new Promise<boolean>(resolve => fixture.once('message', data => resolve(Boolean((data as { cancelled: boolean }).cancelled))))
      fixture.send('cancelled')
      return observed
    }).toBe(true)
  })

  test('Недоступный источник даёт статус ошибки и объяснение рядом с ответом', async ({ page }) => {
    await page.getByRole('button', { name: /^Источники ·/ }).click()
    await page.getByRole('switch', { name: 'Мои документы' }).uncheck()
    await page.keyboard.press('Escape')
    await composer(page).fill('Почему произошёл сбой архива?')
    await composer(page).press('Enter')
    await expect(page.locator('.rs-verdict.rs-failed')).toContainText('Исследование не удалось')
    await expect(page.locator('.rs-verdict')).toContainText('Источник временно недоступен.')
    await expect(page.locator('.rs-verdict').getByRole('button', { name: 'Повторить' })).toBeVisible()
    await page.locator('.rs-trace summary').click()
    await expect(page.locator('.rs-trace .is-failed').first()).toContainText('Источник временно недоступен.')
  })

  test('Поток показывает реальные шаги и переживает переход в другой раздел', async ({ page }) => {
    await composer(page).fill('Как хранится архив документов?')
    await composer(page).press('Enter')
    const step = page.locator('.rs-progress [data-state="started"]').filter({ hasText: 'Ищу в интернете' })
    await expect(step).toContainText('архив документов')
    await expect(page.locator('.rs-progress [data-state="done"]').first()).toBeVisible()
    await page.getByRole('button', { name: 'Финансы', exact: true }).click()
    await page.getByRole('button', { name: 'Исследование', exact: true }).click()
    await expect(step).toBeVisible()
    await page.getByRole('button', { name: 'Финансы', exact: true }).click()
    fixture.send('release')
    await expect.poll(async () => (await (await page.request.get(origin + '/api/research/history')).json())[0].question).toBe('Как хранится архив документов?')
    await page.getByRole('button', { name: 'Исследование', exact: true }).click()
    await expect(page.locator('.rs-report')).toBeVisible()
    await expect(page.locator('.rs-answer')).toContainText('семь дней')
  })

  test('История за пределами 30 записей, повтор снимка и приватность продолжения', async ({ page }) => {
    await page.getByRole('button', { name: 'Все исследования' }).click()
    const history = page.getByRole('dialog', { name: 'Все исследования' })
    await history.getByRole('button', { name: 'Далее' }).click()
    await expect(history.getByText('Страница 2')).toBeVisible()
    await history.getByRole('searchbox').fill('ЗАКРЫТЫЙ')
    await history.getByRole('button', { name: /Закрытый архив/ }).click()
    await expect(page.locator('.rs-follow-scope')).toContainText('Мои документы · Личные выдержки остаются в профиле')
    const repeat = page.waitForRequest(r => r.url().endsWith('/' + privateId + '/repeat'))
    await page.getByRole('button', { name: 'Повторить исследование' }).click()
    expect((await repeat).postDataJSON()).toEqual({ profileId: 'default' })
    await expect(page.locator('.rs-report')).toHaveCount(2)
    const latest = async () => (await (await page.request.get(origin + '/api/research/history')).json())[0].researchId
    const snapshot = async () => (await page.request.get(origin + '/api/research/' + await latest() + '/snapshot')).json()
    expect((await snapshot()).request).toMatchObject({ sources: ['knowledge'], depth: 'quick', allowPrivateToModel: true, output: 'facts', saveToKnowledge: 'ask' })
    const follow = page.waitForRequest(r => r.url().endsWith('/followup'))
    await page.getByRole('textbox', { name: 'Задать уточняющий вопрос' }).fill('Какие сроки для отдела?')
    await page.getByRole('button', { name: 'Отправить уточнение' }).click()
    expect((await follow).postDataJSON()).toMatchObject({ sources: ['knowledge'], allowPrivateToModel: false })
    await expect(page.locator('.rs-report')).toHaveCount(3)
    expect((await snapshot()).request.allowPrivateToModel).toBe(false)
    await page.reload()
    await page.locator('.rs-recent > button').filter({ hasText: 'Какие сроки для отдела?' }).click()
    await expect(page.locator('.rs-question')).toHaveCount(2)
    await expect(page.locator('.rs-question').first()).toContainText('Закрытый архив')
  })

  test('Цитата, таблица, рекомендации, повторное сохранение и переносимый Markdown', async ({ page, context }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.getByRole('button', { name: /Срок хранения документов/ }).click()
    await expect(page.getByText('Неполный ответ')).toBeVisible()
    await expect(page.locator('.rs-verdict')).toContainText('Один первоисточник')
    await expect(page.locator('.rs-answer table td').last()).toHaveText('7')
    await expect(page.locator('.rs-support')).toHaveText('по выдержке')
    const cite = page.locator('.rs-citation')
    expect((await cite.boundingBox())!.height).toBeGreaterThanOrEqual(28)
    await cite.click()
    await expect(page.getByRole('tooltip')).toHaveText('Архив хранится семь дней.')
    await page.getByRole('button', { name: 'Открыть источник' }).click()
    const drawer = page.getByRole('dialog', { name: 'Источники' })
    await expect(drawer.locator('.is-highlight')).toContainText('Регламент архива')
    await expect(drawer.getByRole('button', { name: 'Сохранить в базу' })).toBeVisible()
    await drawer.getByRole('button', { name: 'Закрыть' }).click()
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(page.locator('.rs-save-suggestions')).toContainText('Сохранено в базу')
    await page.getByRole('button', { name: 'Сохранить ответ' }).click()
    await expect(page.locator('.rs-export')).toContainText('Сохранено в базу')
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
    await page.getByRole('button', { name: 'Копировать ответ' }).click()
    await expect(page.getByText('Ответ скопирован')).toBeVisible()
    const markdown = await page.evaluate(() => navigator.clipboard.readText())
    expect(markdown).toContain('семь дней. [1]')
    expect(markdown).toContain('1. Регламент архива — https://example.org/archive')
    expect(markdown).not.toContain('[web-archive]')
    expect(markdown).toContain(parentId)
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Скачать .md' }).click()
    const file = await download
    const { readFile } = await import('node:fs/promises')
    expect(await readFile((await file.path())!, 'utf8')).toBe(markdown)
    await page.reload()
    await page.getByRole('button', { name: /Срок хранения документов/ }).click()
    await page.locator('.rs-source-card').click()
    await page.getByRole('button', { name: 'Сохранить в базу' }).click()
    await expect(page.getByRole('dialog')).toContainText('Уже в базе знаний')
  })

  test('Настройки запоминания и сохранения переживают перезагрузку профиля', async ({ page }) => {
    await page.getByRole('button', { name: 'Настройки', exact: true }).click()
    const drawer = page.getByRole('dialog', { name: 'Настройки' })
    await drawer.getByLabel('Сохранение источников в базу знаний').selectOption('ask')
    await drawer.getByRole('switch', { name: /Запоминать исследования/ }).uncheck()
    await drawer.getByRole('button', { name: 'Сохранить' }).click()
    await page.reload()
    await page.getByRole('button', { name: 'Настройки', exact: true }).click()
    await expect(drawer.getByRole('switch', { name: /Запоминать исследования/ })).not.toBeChecked()
    await expect(drawer.getByLabel('Сохранение источников в базу знаний')).toHaveValue('ask')
    await drawer.getByRole('button', { name: 'Закрыть' }).click()
    await page.getByRole('button', { name: /^Глубина/ }).click()
    await page.getByRole('button', { name: /^Быстро/ }).click()
    const sent = page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/api/research'))
    await composer(page).fill('Временная запись для проверки')
    await composer(page).press('Enter')
    expect((await sent).postDataJSON()).toMatchObject({ remember: false, saveToKnowledge: 'ask' })
    await expect(page.locator('.rs-report')).toBeVisible()
    await page.getByRole('button', { name: 'Новое исследование' }).click()
    await expect(page.locator('.rs-recent')).not.toContainText('Временная запись')
  })

  test('Перетаскивание DOCX передаёт двоичный файл и показывает ошибку разбора', async ({ page }) => {
    await page.getByRole('button', { name: 'Мои документы', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Мои документы' })
    const transfer = await page.evaluateHandle(() => {
      const transfer = new DataTransfer()
      transfer.items.add(new File(['bad zip'], 'archive.docx'))
      return transfer
    })
    await dialog.locator('.rs-drop').dispatchEvent('drop', { dataTransfer: transfer })
    const sent = page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/knowledge/documents'))
    await dialog.getByRole('button', { name: 'Загрузить документ' }).click()
    expect((await sent).postDataJSON()).toMatchObject({ filename: 'archive.docx', contentBase64: Buffer.from('bad zip').toString('base64') })
    await expect(dialog.getByRole('alert')).toContainText('Не удалось прочитать файл .docx')
    const { fileURLToPath } = await import('node:url')
    for (const filename of ['retention.docx', 'retention.pdf']) {
      await dialog.getByLabel('Файл', { exact: true }).setInputFiles(fileURLToPath(new URL('../../backend/src/tests/fixtures/research/' + filename, import.meta.url)))
      await dialog.getByRole('button', { name: 'Загрузить документ' }).click()
      await expect(dialog.getByRole('status').filter({ hasText: /Документ (добавлен|уже есть)/ })).toBeVisible()
    }
    await dialog.getByRole('button', { name: 'Закрыть' }).click()
    await expect(dialog).toHaveCount(0)
  })
})
