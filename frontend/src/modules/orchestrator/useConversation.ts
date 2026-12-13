import { useEffect, useRef, useState } from 'react'
import { askLimits, conversationContext, completedInsightAction } from '../../../../shared/orchestrator-display.mjs'
import type { OrchestratorAskRequest, OrchestratorReply } from '../../../../shared/orchestrator'
import type { WardrobeAgentReply, WardrobeChatMessage } from '../../../../shared/wardrobe-agent'
import type { WardrobeToolReceipt } from '../../../../shared/wardrobe-tools'
import { wardrobePhotoDetails, wardrobePhotoIntent } from '../../../../shared/wardrobe-photo-intent.mjs'
import { workspaceProfile } from '../../lib/profile'
import { readChat } from '../wardrobe/agentClient'
import type { PendingChatPhoto } from '../wardrobe/chatPhotos'
import { askWardrobePhoto, wardrobeChatKey } from '../wardrobe/photoTurn'
import { ask, errorText, type ProgressStep } from './api'
import { safeExternalUrl } from './safeExternalUrl'

type Turn = {
  id: number
  question: string
  reply?: OrchestratorReply
  wardrobe?: WardrobeAgentReply
  attachments?: WardrobeChatMessage['attachments']
  receipts?: WardrobeToolReceipt[]
  actionResults?: WardrobeChatMessage['results']
  legacyAnswer?: string
  error?: string
  steps?: ProgressStep[]
}
type Pending = { id: number; steps: ProgressStep[]; status?: string }

function importWardrobeHistory(turns: Turn[]) {
  const originalSize = turns.length
  for (const message of readChat(wardrobeChatKey)) {
    const last = turns.at(-1)
    if (message.role === 'user') {
      turns.push({ id: (last?.id ?? 0) + 1, question: message.text, attachments: message.attachments })
    } else if (last && turns.length > originalSize) {
      if (message.receipts?.length) last.receipts = [...(last.receipts ?? []), ...message.receipts]
      else {
        last.wardrobe = message.reply
        last.legacyAnswer = message.reply ? undefined : message.text
        last.actionResults = message.results
      }
    }
  }
  return turns.filter(turn => !(turn.wardrobe?.actions.length && turns.some(previous => previous.id !== turn.id && previous.question === turn.question &&
    previous.reply?.stylistProducts?.some(product => turn.wardrobe?.actions.some(action => action.id === product.id)))))
}

function restore(key: string, personal: boolean): Turn[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? '[]')
    const turns = Array.isArray(saved) ? saved.filter(turn => Number.isInteger(turn?.id) && typeof turn.question === 'string') as Turn[] : []
    return personal && !sessionStorage.getItem(key + '.wardrobeImported') ? importWardrobeHistory(turns) : turns
  } catch { /* Storage can be disabled or cleared between visits. */ }
  return []
}

function photoHistory(turns: Turn[]): WardrobeChatMessage[] {
  return turns.flatMap(turn => {
    const reply = turn.wardrobe ?? turn.reply?.stylistReply
    if (!reply && !turn.attachments?.length && !turn.receipts?.length && !turn.legacyAnswer) return []
    const createdAt = turn.reply?.createdAt ?? ''
    const assistant = reply?.text ?? turn.legacyAnswer ?? ''
    return [
      { id: String(turn.id), role: 'user' as const, text: turn.question, attachments: turn.attachments, createdAt },
      ...(assistant || turn.receipts?.length ? [{
        id: `${turn.id}-reply`, role: 'assistant' as const, text: assistant, reply, receipts: turn.receipts, results: turn.actionResults, createdAt,
      }] : []),
    ]
  })
}

function sharedContext(turns: Turn[]) {
  const { pendingDrafts } = conversationContext(turns)
  const history = turns.slice(-32).flatMap(turn => {
    if (turn.reply) {
      const messages = conversationContext([turn]).history
      const answer = messages[1]
      const offers = turn.reply.stylistReply?.actions.flatMap(action => {
        if (action.kind !== 'product' || !action.source.checkedAt) return []
        const url = safeExternalUrl(action.source.url)
        return url && url.length < 400 ? [`${action.id} <${url}>`] : [action.id]
      }) ?? []
      if (answer && offers.length) {
        const links = [...new Set(offers)].slice(0, 6).join('\n')
        answer.content = answer.content.slice(0, askLimits.content - links.length - 40) + '\nУже показанные предложения:\n' + links
      }
      return messages
    }
    const answer = turn.wardrobe?.text ?? turn.legacyAnswer
    if (!answer && !turn.receipts?.length) return []
    return [
      { role: 'user' as const, content: turn.question.slice(0, askLimits.content) },
      { role: 'assistant' as const, content: [answer, ...(turn.receipts ?? []).map(receipt => receipt.summary)].filter(Boolean).join('\n').slice(0, askLimits.content) },
    ]
  }).slice(-askLimits.history)
  return { history, pendingDrafts }
}

export function useConversation() {
  const profile = workspaceProfile()
  const key = 'orchestrator.chat.v1.' + profile
  const [conversationId, setConversationId] = useState(() => {
    try { return sessionStorage.getItem(key + '.id') || crypto.randomUUID() } catch { return crypto.randomUUID() }
  })
  const [turns, setTurns] = useState<Turn[]>(() => restore(key, profile === 'default'))
  const [pending, setPending] = useState<Pending | null>(null)
  const active = useRef<AbortController | null>(null)

  useEffect(() => {
    try {
      sessionStorage.setItem(key + '.id', conversationId)
      sessionStorage.setItem(key, JSON.stringify(turns.slice(-40)))
      sessionStorage.setItem(key + '.wardrobeImported', '1')
    } catch { /* The in-memory conversation still works. */ }
  }, [key, turns, conversationId])
  useEffect(() => () => active.current?.abort(), [])

  async function send(text: string, section?: OrchestratorAskRequest['section'], photos: PendingChatPhoto[] = []) {
    const question = text.trim() || (photos.length ? 'Посмотри на прикреплённые фотографии.' : '')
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
      const recentPhoto = turns.slice(-6).some(turn => turn.attachments?.length)
      const photoIntent = wardrobePhotoIntent(question)
      const mentionsPhoto = /(?:эт[а-яё]{1,3}|прикрепл[её]нн[а-яё]+|предыдущ[а-яё]+|последн[а-яё]+) (?:фото|сним|изображен)/i.test(question) || photoIntent.removing
      const previous = turns.at(-1)
      const shortPhotoResponse = /^(?:да|давай|добавь|сохрани|повтори|замени|обнови)(?: (?:е[её]|его|это|вещь|в гардероб|вещь в гардероб))?[.!]?$/i
      const photoContinuation = !photos.length && previous?.wardrobe?.photoContinuation &&
        (photoIntent.retry || section === 'wardrobe' && wardrobePhotoDetails(question)) ? previous.wardrobe.photoContinuation : undefined
      const photoFollowUp = (section === 'wardrobe' || photoIntent.retry) && (previous?.attachments?.length || previous?.wardrobe) &&
        (shortPhotoResponse.test(question) || photoIntent.retry || photoIntent.original || photoIntent.forbidsAdd)
      if (profile === 'default' && (photos.length || photoContinuation || recentPhoto && (mentionsPhoto || photoFollowUp))) {
        const receipts: WardrobeToolReceipt[] = []
        const wardrobe = await askWardrobePhoto({
          message: question, history: photoHistory(turns), photos, photoContinuation, signal: controller.signal,
          onStatus: status => { if (!controller.signal.aborted) setPending({ id, steps, status }) },
          onAttachments: attachments => finish({ attachments }),
          onReceipt: receipt => { receipts.push(receipt); finish({ receipts: [...receipts] }) },
        })
        controller.signal.throwIfAborted()
        finish({ wardrobe })
        return wardrobe.status === 'completed'
      }
      const reply = await ask({ message: question, conversationId, ...sharedContext(turns), section }, controller.signal, step => {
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
  function recordWardrobeAction(actionId: string, message: string) {
    setTurns(previous => previous.map(turn =>
      (turn.wardrobe?.actions ?? turn.reply?.stylistReply?.actions ?? turn.reply?.stylistProducts)?.some(action => action.id === actionId)
        ? { ...turn, actionResults: { ...turn.actionResults, [actionId]: { status: 'applied', message } } } : turn))
  }
  return { turns, pending, send, stop: () => active.current?.abort(), reset, recordWardrobeAction }
}
