import type { FinanceEvidence } from '../../shared/finance'
import type { OrchestratorDomain } from '../../shared/orchestrator'
import type { WardrobeProduct } from '../../shared/wardrobe-agent'

/** Where the general assistant sends the user; `stylistProducts` are cards the stylist already found, shown again without a new search. */
export type SectionDestination = { domain: OrchestratorDomain; draftId?: string; financeEvidence?: FinanceEvidence; stylistText?: string; stylistProducts?: WardrobeProduct[] }

/** The open section lives in `?section=` so a reload, a bookmark or a shared link opens the same place. */
export function initialSection<T extends string>(known: readonly T[], fallback: T, aliases: Record<string, T> = {}): T {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('section') ?? window.location.hash.slice(1)
  const section = aliases[raw] ?? raw
  if ((known as readonly string[]).includes(section)) return section as T
  return fallback
}

/** Records the section without adding a history entry; the default section keeps a clean URL. */
export function rememberSection(section: string, defaultSection: string, sectionNames: readonly string[] = [], draftId?: string, push = false) {
  const url = new URL(window.location.href)
  if (section === defaultSection) url.searchParams.delete('section')
  else url.searchParams.set('section', section)
  if (draftId) url.searchParams.set('draftId', draftId)
  else url.searchParams.delete('draftId')
  // An old-style `#section` link is replaced by the query parameter; other anchors stay.
  if (sectionNames.includes(url.hash.slice(1))) url.hash = ''
  window.history[push ? 'pushState' : 'replaceState'](window.history.state, '', url)
}
