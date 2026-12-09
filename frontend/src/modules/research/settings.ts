import type { ResearchRequest } from '../../../../shared/research'
import { workspaceProfile } from '../../lib/profile'
import { domainNames } from './labels'

export interface Settings {
  domain: NonNullable<ResearchRequest['domain']>
  output: NonNullable<ResearchRequest['output']>
  saveToKnowledge: NonNullable<ResearchRequest['saveToKnowledge']>
  allowPrivateToModel: boolean
  remember: boolean
  windowDays: number
}
const defaults: Settings = { domain: 'all', output: 'brief', allowPrivateToModel: false, windowDays: 7, remember: true, saveToKnowledge: 'auto' }
const key = () => 'research.settings.v1.' + workspaceProfile()

export function loadSettings(): Settings {
  try {
    const value = JSON.parse(localStorage.getItem(key()) ?? 'null')
    if (!value) return defaults
    return {
      domain: Object.hasOwn(domainNames, value.domain) ? value.domain : defaults.domain,
      output: ['brief', 'facts', 'report'].includes(value.output) ? value.output : defaults.output,
      saveToKnowledge: ['auto', 'ask', 'off'].includes(value.saveToKnowledge) ? value.saveToKnowledge : defaults.saveToKnowledge,
      remember: value.remember !== false, allowPrivateToModel: value.allowPrivateToModel === true,
      windowDays: Number.isInteger(value.windowDays) && value.windowDays >= 1 && value.windowDays <= 30 ? value.windowDays : defaults.windowDays,
    }
  } catch { return defaults }
}

export function storeSettings(settings: Settings) {
  try { localStorage.setItem(key(), JSON.stringify(settings)) } catch { /* Applies to the current page. */ }
}
