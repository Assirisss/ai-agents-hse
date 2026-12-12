/**
 * Contract of the orchestrator: the general assistant that sits above the domain agents.
 *
 * Two entry points share the same domain reads:
 * - briefing: a deterministic, model-free picture of the day across sections, plus proactive insights
 *   computed by rules (site "Сегодня" screen, Telegram /brief and the optional morning message);
 * - ask: an interactive turn where the orchestrator decides which domain agents to delegate to and
 *   combines their answers. Domain agents keep their own tools and confirmation flows: the orchestrator
 *   never confirms a draft, it points the user to the section that owns it.
 */

import type { FinanceEvidence } from './finance.js'
import type { CalendarBlock } from './planning.js'
import type { WardrobeAgentReply, WardrobeProduct } from './wardrobe-agent.js'

export type OrchestratorDomain = 'planning' | 'finance' | 'health' | 'wardrobe' | 'research'

/** One computed fact for the briefing card of a section. `value` is already formatted for display. */
export type BriefingFact = {
  id: string
  label: string
  value: string
  /** Optional tone for the UI; never derived from a model. */
  tone?: 'neutral' | 'good' | 'warning' | 'critical'
}

export type DomainSnapshot = {
  domain: OrchestratorDomain
  title: string
  /** ok — data read; empty — section works but has nothing for the date; unavailable — not configured; error — read failed. */
  status: 'ok' | 'empty' | 'unavailable' | 'error'
  /** One-line summary rendered from facts by a template. */
  headline: string
  facts: BriefingFact[]
  /** ISO time the underlying data was observed (e.g. weather fetch, last trend report). */
  asOf: string | null
  /** Human-readable reason for unavailable/error; never a stack trace. */
  note?: string
}

/** Something the orchestrator noticed on its own by combining signals from one or more sections. */
export type Insight = {
  /** Stable for the same rule, profile and date: lets the UI and Telegram avoid repeating it. */
  id: string
  fingerprint: string
  date: string
  timeZone: string
  rule: string
  severity: 'info' | 'suggestion' | 'warning'
  domains: OrchestratorDomain[]
  title: string
  detail: string
  /** IDs of the facts the insight is based on, so the claim can be checked. */
  basedOn: string[]
  /** Optional next step the user can take with one click. */
  action?: InsightAction
}

export type InsightAction =
  | { kind: 'open'; domain: OrchestratorDomain; label: string }
  /** Sends `prompt` to the orchestrator as a user message (it may delegate further). */
  | { kind: 'ask'; label: string; prompt: string }
  | { kind: 'review_finance'; label: string; evidence: FinanceEvidence }
  | { kind: 'payment_draft'; label: string; paymentId: string; occurrence: string }
  | { kind: 'calendar_draft'; label: string; block: CalendarBlock }

/** Result of one proactive rule for the briefing date; lets the UI show what the assistant watches, not only what fired. */
export type InsightCheck = {
  rule: string
  title: string
  domains: OrchestratorDomain[]
  status: 'triggered' | 'clear' | 'skipped' | 'hidden'
  /** Human-readable reason for the result. */
  detail: string
}

export type Briefing = {
  profileId: string
  /** Local date `YYYY-MM-DD` in the profile time zone. */
  date: string
  timeZone: string
  generatedAt: string
  greeting: string
  sections: DomainSnapshot[]
  insights: Insight[]
  /** All six proactive rules in presentation order, including skipped rules. */
  checks: InsightCheck[]
  /** Plain text version for Telegram and screen readers; built by a template, no model. */
  text: string
}

export type OrchestratorHistoryMessage = { role: 'user' | 'assistant'; content: string }

export type OrchestratorAskRequest = {
  message: string
  /** Last messages of the website transcript, at most 12. */
  history?: OrchestratorHistoryMessage[]
  conversationId?: string
  /** Section where the general assistant was opened, used when the request has no explicit topic. */
  section?: OrchestratorDomain
  pendingDrafts?: { domain: 'planning' | 'finance' | 'health'; id: string }[]
  /** rules routes without the coordinator model. A section may still use its model. */
  mode?: 'auto' | 'rules'
}

/** One delegation to a domain agent or one deterministic read, shown to the user as a step. */
export type DelegationStep = {
  id: string
  domain: OrchestratorDomain | 'orchestrator'
  /** Tool / agent entry point that was called, e.g. planning.ask, finance.chat, research. */
  tool: string
  /** What the orchestrator asked the domain agent, in the user's language. */
  request: string
  status: 'ok' | 'limited' | 'error' | 'skipped'
  /** Short summary of what came back. */
  summary: string
  durationMs: number
}

/** A pending change proposed by a domain agent. Saving happens only in the owning section. */
export type PendingDraft = {
  domain: 'planning' | 'finance' | 'health'
  id: string
  title: string
  /** Where the user confirms it. */
  confirmIn: string
}

export type ModelUsage = { modelCalls: number | null; promptTokens: number | null; completionTokens: number | null; costUsd: number | null }

export type TurnTrace = {
  runId: string
  route: 'rules' | 'agent' | 'fallback'
  coordinatorProvider?: string | null
  coordinatorModel: string | null
  usage: ModelUsage
  coordinator: ModelUsage
  steps: (Pick<DelegationStep, 'domain' | 'tool' | 'durationMs' | 'status'> & { usage: ModelUsage | null })[]
  durationMs: number
  fallbackReason: string | null
}

export type OrchestratorReply = {
  id: string
  message: string
  answer: string
  modelSafeAnswer: string
  financeEvidence?: FinanceEvidence[]
  /** The same structured stylist reply shown in the wardrobe chat. */
  stylistReply?: WardrobeAgentReply
  stylistRequest?: string
  /** Product cards (photo, price, shop) the stylist found online for this turn; added to the wishlist only in the wardrobe. */
  stylistProducts?: WardrobeProduct[]
  trace: TurnTrace
  /** rules — answered by the deterministic router; agent — model chose delegations; fallback — model failed, rules answered. */
  route: 'rules' | 'agent' | 'fallback'
  steps: DelegationStep[]
  drafts: PendingDraft[]
  /** Insights relevant to this answer (subset of the briefing), the proactive part of a reply. */
  insights: Insight[]
  model: string | null
  notes: string[]
  createdAt: string
}

/** NDJSON events of POST /api/orchestrator/ask/stream. */
export type OrchestratorStreamEvent =
  | { type: 'progress'; step: DelegationStep | { id: string; domain: OrchestratorDomain | 'orchestrator'; tool: string; request: string; status: 'running' } }
  | { type: 'result'; reply: OrchestratorReply }
  | { type: 'error'; error: string }

export type OrchestratorSettings = {
  /** Sections included in the briefing. Finance and health are private: they are opt-in for Telegram. */
  domains: OrchestratorDomain[]
  /** Send the combined morning briefing to Telegram chats linked to this profile. */
  telegramMorning: boolean
  /** Sections allowed in Telegram messages (subset of domains). */
  telegramDomains: OrchestratorDomain[]
  /** Local time `HH:MM` of the morning briefing. */
  morningTime: string
}
