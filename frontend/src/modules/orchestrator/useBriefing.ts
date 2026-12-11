import { useEffect, useState } from 'react'
import type { Briefing, OrchestratorSettings } from '../../../../shared/orchestrator'
import { errorText, getBriefing, getSettings } from './api'

const minute = 60_000

export function useBriefing(revision = 0) {
  const [briefing, setBriefing] = useState<Briefing | null>(null)
  const [settings, setSettings] = useState<OrchestratorSettings | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Activity disconnects this effect (including the interval and listener) outside «Сегодня».
  useEffect(() => {
    const controller = new AbortController()
    let lastFetch = 0
    let fetching = false
    async function load(background: boolean) {
      if (fetching || document.visibilityState !== 'visible') return
      fetching = true
      lastFetch = Date.now()
      try {
        const [next, config] = await Promise.all([getBriefing(controller.signal, !background), getSettings(controller.signal).catch(() => null)])
        if (!controller.signal.aborted) {
          setSettings(config)
          setBriefing(next)
          setError('')
        }
      } catch (cause) {
        if (!controller.signal.aborted && !background) setError(errorText(cause))
      } finally {
        fetching = false
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load(false)
    const interval = window.setInterval(() => void load(true), 5 * minute)
    const onVisible = () => {
      if (Date.now() - lastFetch > minute) void load(lastFetch !== 0)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      controller.abort()
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [attempt, revision])

  function refresh(settingsChanged = false) {
    if (settingsChanged) setBriefing(null)
    setError('')
    setLoading(true)
    setAttempt(value => value + 1)
  }
  return { briefing, settings, error, loading, refresh }
}
