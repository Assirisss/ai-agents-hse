import { Activity, useEffect, useState } from 'react'
import Sidebar, { type SectionId } from './components/Sidebar'
import OrchestratorPage from './modules/orchestrator/OrchestratorPage'
import PlanningPage from './modules/planning/PlanningPage'
import FinancePage from './modules/finance/FinancePage'
import HealthPage from './modules/health/HealthPage'
import WardrobePage from './modules/wardrobe/WardrobePage'
import type { StylistPrompt } from './modules/wardrobe/StylistDrawer'
import ResearchPage from './modules/research/ResearchPage'
import { initialSection, rememberSection, type SectionDestination } from './sectionRoute'
import './App.css'

const pages = [
  { id: 'planning', Page: PlanningPage },
  { id: 'finance', Page: FinancePage },
  { id: 'health', Page: HealthPage },
  { id: 'wardrobe', Page: WardrobePage },
  { id: 'research', Page: ResearchPage },
] as const
const sectionIds = ['assistant', ...pages.map(page => page.id)] as const

function landingSection() {
  const profile = new URLSearchParams(window.location.search).get('financeProfile')
  return profile === 'default' || profile === 'demo' ? 'finance' : 'assistant'
}

function readRoute() {
  const section = initialSection(sectionIds, landingSection(), { trends: 'research' })
  const draftId = ['planning', 'finance', 'health'].includes(section) ? new URLSearchParams(location.search).get('draftId') ?? undefined : undefined
  return { section, draftId, financeEvidence: undefined as SectionDestination['financeEvidence'], stylist: undefined as StylistPrompt | undefined }
}

export default function App() {
  const [route, setRoute] = useState(readRoute)
  const active = route.section
  useEffect(() => {
    const restore = () => setRoute(readRoute())
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])

  function selectSection(id: SectionId, destination?: SectionDestination) {
    const section = id === 'trends' ? 'research' : id
    rememberSection(section, landingSection(), [...sectionIds, 'trends'], destination?.draftId, !!destination)
    setRoute({ section, draftId: destination?.draftId, financeEvidence: destination?.financeEvidence, stylist: destination?.stylistText ? { text: destination.stylistText, nonce: Date.now(), products: destination.stylistProducts } : undefined })
  }

  function openFromAssistant(destination: SectionDestination) {
    selectSection(destination.domain, destination)
    const main = document.getElementById('main-content')
    main?.focus({ preventScroll: true })
    main?.scrollTo(0, 0)
    main?.scrollIntoView({ block: 'start' })
  }

  return (
    <div className="layout" data-section={active}>
      <a className="skip-link" href="#main-content">К содержимому</a>
      <Sidebar active={active} onSelect={selectSection} />
      <main className="content" id="main-content" tabIndex={-1}>
        <Activity mode={active === 'assistant' ? 'visible' : 'hidden'}>
          <div className="screen"><OrchestratorPage onOpenSection={openFromAssistant} /></div>
        </Activity>
        {pages.map(({ id, Page }) => (
          <Activity key={id} mode={active === id ? 'visible' : 'hidden'}>
            <div className="screen">{
              id === 'planning' ? <PlanningPage draftId={active === id ? route.draftId : undefined} onOpenSection={openFromAssistant} /> :
              id === 'finance' ? <FinancePage draftId={active === id ? route.draftId : undefined} incomingEvidence={active === id ? route.financeEvidence : undefined} /> :
              id === 'wardrobe' ? <WardrobePage stylistRequest={active === id ? route.stylist : undefined} /> :
              id === 'health' ? <HealthPage draftId={active === id ? route.draftId : undefined} /> : <Page />
            }</div>
          </Activity>
        ))}
      </main>
    </div>
  )
}
