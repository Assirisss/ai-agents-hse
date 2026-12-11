import { askLimits } from '../../../shared/orchestrator-display.mjs'
import { z } from 'zod'
import { isDateKey } from '../planning/time.js'
import { profileIdSchema } from '../trends/schema.js'

export class OrchestratorError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message) }
}
export const domains = ['planning', 'finance', 'health', 'wardrobe', 'research'] as const
const domainList = z.array(z.enum(domains)).max(domains.length)
  .refine(items => new Set(items).size === items.length, 'Раздел указан дважды')
export const settingsSchema = z.strictObject({
  domains: domainList, telegramMorning: z.boolean(), telegramDomains: domainList,
  morningTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
}).refine(value => value.telegramDomains.every(domain => value.domains.includes(domain)), {
  path: ['telegramDomains'], message: 'В Telegram можно включить только выбранные разделы',
})
export const profileQuery = z.strictObject({ profileId: profileIdSchema.default('default') })
export const briefingQuery = profileQuery.extend({ fresh: z.literal('1').optional(), date: z.string().refine(isDateKey, 'Некорректная дата').optional() })
export const messageSchema = z.string().trim().min(1).max(askLimits.message)
export const askSchema = z.strictObject({
  message: messageSchema,
  conversationId: z.uuid().optional(),
  section: z.enum(domains).optional(),
  pendingDrafts: z.array(z.strictObject({ domain: z.enum(['planning', 'finance', 'health']), id: z.uuid() })).max(askLimits.drafts).optional(),
  history: z.array(z.strictObject({ role: z.enum(['user', 'assistant']), content: z.string().max(askLimits.content) })).max(askLimits.history).optional(),
  mode: z.enum(['rules', 'auto']).optional(),
})

export const feedbackSchema = z.strictObject({ id: z.string().max(160), fingerprint: z.string().regex(/^[a-f0-9]{64}$/), action: z.enum(['dismiss', 'snooze']) })
