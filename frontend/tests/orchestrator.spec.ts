import { expect, test } from '@playwright/test'
import { createApp } from '../../backend/src/app.js'
import { FinanceChatService } from '../../backend/src/finance/chat.js'
import { FinanceService } from '../../backend/src/finance/service.js'
import { MemoryFinanceStore } from '../../backend/src/finance/store.js'
import { OrchestratorService } from '../../backend/src/orchestrator/agent.js'
import { OrchestratorStore } from '../../backend/src/orchestrator/store.js'
import { SecretBox } from '../../backend/src/planning/secrets.js'
import { PlanningService } from '../../backend/src/planning/service.js'
import { PlanningStore } from '../../backend/src/planning/store.js'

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
      await page.getByRole('button', { name: 'Открыть общего ассистента' }).click()
      const input = page.getByRole('textbox', { name: 'Вопрос общему ассистенту' })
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
      await expect(page.getByRole('button', { name: 'Открыть общего ассистента' })).toBeVisible()
    } finally { await api.close() }
  })
}
