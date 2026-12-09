import type { OrchestratorDomain } from '../../../../shared/orchestrator'

export const domainNames = {
  planning: 'Дела и календарь',
  finance: 'Финансы',
  health: 'Спорт и питание',
  wardrobe: 'Гардероб',
  research: 'Исследование',
} satisfies Record<OrchestratorDomain, string>

export const domains = Object.keys(domainNames) as OrchestratorDomain[]
