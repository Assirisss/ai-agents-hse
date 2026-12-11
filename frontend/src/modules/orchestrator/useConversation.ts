import { useEffect, useRef, useState } from 'react'
import { askLimits, conversationContext, completedInsightAction } from '../../../../shared/orchestrator-display.mjs'
import type { OrchestratorAskRequest, OrchestratorReply } from '../../../../shared/orchestrator'
import { workspaceProfile } from '../../lib/profile'
import { ask, errorText, type ProgressStep } from './api'

type Turn = {
  id: number
  question: string
  reply?: OrchestratorReply
  error?: string
  steps?: ProgressStep[]
}
type Pending = { id: number; steps: ProgressStep[] }

function restore(key: string): Turn[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? '[]')
    if (Array.isArray(saved) && saved.every(turn => Number.isInteger(turn?.id) && typeof turn.question === 'string')) return saved
  } catch { /* Storage can be disabled or cleared between visits. */ }
  return []
}

export function useConversation() {
  const key = 'orchestrator.chat.v1.' + workspaceProfile()
  const [conversationId, setConversationId] = useState(() => {
    try { return sessionStorage.getItem(key + '.id') || crypto.randomUUID() } catch { return crypto.randomUUID() }
  })
  const [turns, setTurns] = useState<Turn[]>(() => restore(key))
  const [pending, setPending] = useState<Pending | null>(null)
  const active = useRef<AbortController | null>(null)

  useEffect(() => {
    try { sessionStorage.setItem(key + '.id', conversationId); sessionStorage.setItem(key, JSON.stringify(turns)) } catch { /* The in-memory conversation still works. */ }
  }, [key, turns, conversationId])
  useEffect(() => () => active.current?.abort(), [])

  async function send(text: string, section?: OrchestratorAskRequest['section']) {
    const question = text.trim()
    if (!question || question.length > askLimits.message || active.current) return false
    const controller = new AbortController()
    active.current = controller
    const id = (turns.at(-1)?.id ?? 0) + 1
    const turn = { id, question }
    setTurns(previous => [...previous, turn])
    let steps: ProgressStep[] = []
    setPending({ id, steps })
    function finish(outcome: Partial<Turn>) {
      setTurns(previous => previous.map(item => item.id === id ? { ...item, ...outcome } : item))
    }
    try {
      const reply = await ask({ message: question, conversationId, ...conversationContext(turns), section }, controller.signal, step => {
        if (controller.signal.aborted) return
        steps = steps.some(item => item.id === step.id)
          ? steps.map(item => item.id === step.id ? step : item)
          : [...steps, step]
        setPending({ id, steps })
      })
      controller.signal.throwIfAborted()
      finish({ reply })
      return completedInsightAction(reply)
    } catch (cause) {
      finish({ steps, error: controller.signal.aborted ? undefined : errorText(cause) })
      return false
    } finally {
      active.current = null
      setPending(null)
    }
  }
  function reset() {
    if (!active.current) { setConversationId(crypto.randomUUID()); setTurns([]) }
  }
  return { turns, pending, send, stop: () => active.current?.abort(), reset }
}
