import { Activity, lazy, Suspense, useEffect, useState } from 'react'
import type { SectionId } from './components/Sidebar'
import AssistantWorkspace from './modules/orchestrator/AssistantWorkspace'
import { initialSection, rememberSection, type SectionDestination } from './sectionRoute'
import { switchWorkspaceProfile, workspaceProfile } from './lib/profile'
import './App.css'

const PlanningPage = lazy(() => import('./modules/planning/PlanningPage'))
const FinancePage = lazy(() => import('./modules/finance/FinancePage'))
const HealthPage = lazy(() => import('./modules/health/HealthPage'))
const WardrobePage = lazy(() => import('./modules/wardrobe/WardrobePage'))
const ResearchPage = lazy(() => import('./modules/research/ResearchPage'))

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
  return { section, draftId, draftVisit: draftId ? performance.now() : undefined,
    financeEvidence: undefined as SectionDestination['financeEvidence'], wardrobe: undefined as (NonNullable<SectionDestination['wardrobe']> & { visit: number }) | undefined }
}

function DemoWardrobe() {
  return <section className="workspace-demo" aria-labelledby="demo-wardrobe-title">
    <h1 className="screen-title" id="demo-wardrobe-title">Гардероб</h1>
    <p>В демонстрационном профиле нет гардероба. Ваши вещи, фотографии и образы доступны в личном профиле.</p>
    <button className="or-button" type="button" onClick={() => switchWorkspaceProfile('default')}>Открыть личный профиль</button>
  </section>
}

export default function App() {
  const [route, setRoute] = useState(readRoute)
  const active = route.section
  const [visited, setVisited] = useState(() => new Set([active]))
  if (!visited.has(active)) setVisited(new Set(visited).add(active))
  useEffect(() => {
    const restore = () => setRoute(readRoute())
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])

  function selectSection(id: SectionId, destination?: SectionDestination) {
    const section = id === 'trends' ? 'research' : id
    rememberSection(section, landingSection(), [...sectionIds, 'trends'], destination?.draftId, !!destination)
    setRoute({ section, draftId: destination?.draftId, draftVisit: destination?.draftId ? performance.now() : undefined,
      financeEvidence: destination?.financeEvidence, wardrobe: destination?.wardrobe ? { ...destination.wardrobe, visit: performance.now() } : undefined })
    document.getElementById('main-content')?.scrollTo(0, 0)
    window.scrollTo(0, 0)
  }

  function openFromAssistant(destination: SectionDestination) {
    selectSection(destination.domain, destination)
    document.getElementById('main-content')?.focus({ preventScroll: true })
  }

  return (
    <AssistantWorkspace active={active} onSelect={selectSection} onOpenSection={openFromAssistant}>
      {pages.filter(({ id }) => visited.has(id) || active === id).map(({ id, Page }) => (
        <Activity key={id} mode={active === id ? 'visible' : 'hidden'}>
          <div className="screen">
            <Suspense fallback={<p className="workspace-loading" role="status">Открываем раздел…</p>}>
              {id === 'planning' ? <PlanningPage draftId={active === id ? route.draftId : undefined} onOpenSection={openFromAssistant} /> :
                id === 'finance' ? <FinancePage draftId={active === id ? route.draftId : undefined} incomingEvidence={active === id ? route.financeEvidence : undefined} /> :
                id === 'wardrobe' ? workspaceProfile() === 'demo' ? <DemoWardrobe /> : <WardrobePage destination={active === id ? route.wardrobe : undefined} /> :
                id === 'health' ? <HealthPage draftId={active === id ? route.draftId : undefined}
                  draftVisit={active === id ? route.draftVisit : undefined} /> : <Page />}
            </Suspense>
          </div>
        </Activity>
      ))}
    </AssistantWorkspace>
  )
}
