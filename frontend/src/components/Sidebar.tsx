import type { ReactNode } from 'react'
import { Icon as WorkspaceIcon } from '../modules/research/icons'
import './Sidebar.css'

export type SectionId = 'assistant' | 'planning' | 'finance' | 'health' | 'wardrobe' | 'trends' | 'research'

const sections: { id: SectionId; label: string; icon: ReactNode }[] = [
  { id: 'assistant', label: 'Сегодня', icon: <><path d="M2 17h20M5 21h14M7 17a5 5 0 0 1 10 0M12 3v4M3.5 8.5l3 3m14-3-3 3" /></> },
  { id: 'planning', label: 'Дела и календарь', icon: <><rect x="4" y="6" width="16" height="15" rx="2" /><path d="M8 3v6m8-6v6M4 12h16m-11 4h2" /></> },
  { id: 'finance', label: 'Финансы', icon: <><rect x="3" y="5" width="18" height="15" rx="3" /><path d="M3 9h18m-6 6h3" /></> },
  { id: 'health', label: 'Спорт и питание', icon: <><path d="m5 7 12 10M3 9l4-5m10 16 4-5M8 3l1 1M15 20l1 1M2 7l1 1m18 8 1 1" /></> },
  { id: 'wardrobe', label: 'Гардероб', icon: <><path d="m8 5-5 3 3 5 2-1v8h8v-8l2 1 3-5-5-3c0 4-8 4-8 0Z" /></> },
  { id: 'research', label: 'Исследование', icon: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5M8 10.5h5m-2.5-2.5v5" /></> },
]

function Icon({ children }: { children: ReactNode }) {
  return <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true">{children}</svg>
}

type Props = {
  active: SectionId
  onSelect: (section: SectionId) => void
  onAsk: (opener: HTMLButtonElement) => void
  chatOpen: boolean
  pending: boolean
  hasConversation: boolean
}

export default function Sidebar({ active, onSelect, onAsk, chatOpen, pending, hasConversation }: Props) {
  function item(id: SectionId, label: string, icon: ReactNode) {
    return (
      <button
        key={id}
        type="button"
        className={`nav-item${active === id ? ' active' : ''}`}
        aria-current={active === id ? 'page' : undefined}
        onClick={() => onSelect(id)}
      >
        <Icon>{icon}</Icon><span>{label}</span>
      </button>
    )
  }

  return (
    <aside className="sidebar">
      <div className="lockup">
        <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
          <path d="m11 11 10 10" strokeWidth="1.5" />
          <circle cx="10" cy="10" r="3" />
          <circle cx="22" cy="22" r="3" />
        </svg>
        <span className="wordmark">Graphite</span>
      </div>
      <button className="graphite-launch" type="button" aria-label="Агент Graphite"
        aria-describedby="graphite-launch-status" aria-expanded={chatOpen} aria-controls="or-chat" aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K" onClick={event => onAsk(event.currentTarget)}>
        <WorkspaceIcon name="answer" size={19} />
        <span><strong>Агент Graphite</strong><small id="graphite-launch-status">
          {pending ? 'Готовит ответ' : hasConversation ? 'Продолжить разговор' : 'Задать вопрос'}
        </small></span>
        <kbd aria-hidden="true">{/Mac|iPhone|iPad|iPod/i.test(navigator.platform) ? '⌘K' : 'Ctrl+K'}</kbd>
      </button>
      <nav className="section-nav" aria-label="Разделы Graphite">
        {sections.map(({ id, label, icon }) => item(id, label, icon))}
      </nav>
    </aside>
  )
}
