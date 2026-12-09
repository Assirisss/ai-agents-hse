import type { ToolTrace, TrendDomain, TrendSignal } from './trends.js'

export type SourceSelection = 'web' | 'news' | 'papers' | 'rss' | 'knowledge' | 'memory' | 'modules' | 'graph'
export type DocumentOrigin = 'user' | 'agent' | 'web'
export type ResearchDepth = 'quick' | 'standard' | 'deep'
/** answer: research a question; trends: same research plus deterministic growth signals (former search_trends). */
export type ResearchMode = 'answer' | 'trends'
export interface ResearchRequest {
  question: string
  mode?: ResearchMode
  /** Trends mode only: comparison window in days (1–30). */
  windowDays?: number
  profileId?: string
  domain?: TrendDomain
  sources?: SourceSelection[]
  depth?: ResearchDepth
  output?: 'facts' | 'brief' | 'report'
  allowPrivateToModel?: boolean
  saveToKnowledge?: 'off' | 'ask' | 'auto'
  remember?: boolean
  caller?: string
}
export interface ResearchSource {
  searchSnippet?: true
  origin?: DocumentOrigin
  id: string
  kind: Exclude<SourceSelection, 'papers'> | 'paper'
  title: string
  url?: string
  documentId?: string
  passages?: { startOffset: number; endOffset: number; text: string }[]
  publisherId?: string
  location?: string
  startOffset?: number
  endOffset?: number
  publishedAt?: string
  /** Primary inputs behind a computed aggregate or community summary, frozen in this research snapshot. */
  evidenceRefs?: string[]
  graphEdges?: { from: string; relation: string; to: string; evidenceRef: string }[]
  aggregate?: { name: 'expense_total' | 'overdue_tasks' | 'workout_count'; value: number; unit: 'kopecks' | 'count' }
  read: boolean
  snippet: string
}
export type ClaimSupport = 'read' | 'excerpt' | 'computed' | 'document'
export interface Claim {
  support?: ClaimSupport
  text: string
  sourceIds: string[]
  quotes: { sourceId: string; quote: string }[]
}
export interface ResearchStep extends ToolTrace {
  label?: string
  runId: string
  caller: string
  promptTokens?: number
  completionTokens?: number
}
export interface ResearchProgressEvent {
  runId: string
  tool: string
  step: 'search' | 'read' | 'model' | 'assess' | 'plan' | 'finish' | 'save'
  label: string
  status: 'started' | 'done' | 'failed'
  source?: string
  query?: string
  title?: string
  host?: string
  phase?: string
  count?: number
  coverage?: number
}
export interface ResearchTrends {
  windowDays: number
  referenceTime: string
  signals: TrendSignal[]
}
export interface ResearchResult {
  parentResearchId?: string
  knowledgeSuggestions?: { sourceId: string; note: string }[]
  researchId: string
  question: string
  mode: ResearchMode
  createdAt: string
  /** Present only in trends mode: growth signals computed by code, never by the model. */
  trends?: ResearchTrends
  status: 'completed' | 'limited' | 'failed'
  answer: string
  claims: Claim[]
  sources: ResearchSource[]
  gaps: string[]
  confidence: 'low' | 'medium' | 'high'
  stopReason: string
  trace: ResearchStep[]
  metrics: { providerSubmissions?: number; modelCostUsd?: number; webSearchRequests?: number; webSearchCostUsd?: number; durationMs: number; searches: number; reads: number; modelCalls: number; cachedCalls: number; promptTokens: number; completionTokens: number; errors: number }
}

export interface ResearchHistoryItem {
  researchId: string
  question: string
  mode: ResearchMode
  status: ResearchResult['status']
  createdAt: string
}
