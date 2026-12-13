import type { Agenda } from '../../../../shared/planning'
import type { WardrobeAgentReply, WardrobeChatMessage, WardrobeChatRequest, WardrobePhotoContinuation } from '../../../../shared/wardrobe-agent'
import type { WardrobeWeather } from '../../../../shared/wardrobe-context'
import type { WardrobeToolReceipt } from '../../../../shared/wardrobe-tools'
import { wardrobePhotoIntent } from '../../../../shared/wardrobe-photo-intent.mjs'
import { askStylist, conversationHistory, readAgentSnapshot, traceLabels } from './agentClient'
import { createChatAssets, type ChatAssets } from './chatAssets'
import type { PendingChatPhoto } from './chatPhotos'
import { createChatToolExecutor } from './chatTools'
import { addDays, todayString } from './data'
import { eventTime, tempRange } from './looks'
import { serverWardrobeRepository, WARDROBE_CHANGED } from './serverRepository'

let chatAssets: ChatAssets | undefined
export const wardrobeChatAssets = () => chatAssets ??= createChatAssets(serverWardrobeRepository.namespace)
export const wardrobeChatKey = serverWardrobeRepository.namespace + ':stylist-chat-v1'

async function optionalJson<T>(url: string, signal: AbortSignal): Promise<T | undefined> {
  try {
    const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]) })
    if (res.ok) return await res.json() as T
  } catch { /* Weather and calendar are optional context. */ }
}

async function dayContext(today: string, signal: AbortSignal): Promise<WardrobeChatRequest['dayContext']> {
  const [weather, agenda] = await Promise.all([
    optionalJson<WardrobeWeather>('/api/wardrobe/weather', signal),
    optionalJson<Agenda>(`/api/planning/agenda?from=${today}&days=2`, signal),
  ])
  const dates = [today, addDays(today, 1)]
  return {
    city: weather?.city,
    weather: dates.flatMap((date, index) => {
      const day = weather?.days?.find(item => item.date === date)
      return day ? [`${index ? 'завтра' : 'сегодня'}: ${tempRange(day)}, ощущается ${day.feelsMin}°, ${day.label.toLocaleLowerCase('ru')}, ветер ${day.windMax} м/с`] : []
    }).join('; ').slice(0, 400) || undefined,
    events: dates.flatMap((date, index) => (agenda?.days?.find(item => item.date === date)?.occurrences ?? []).map(event => ({
      time: `${index ? 'завтра ' : ''}${eventTime(event)}`.slice(0, 20), title: event.title.slice(0, 160),
    }))).slice(0, 12),
  }
}

export async function askWardrobePhoto({
  history, message, photos, photoContinuation, signal, onAttachments, onStatus, onReceipt,
}: {
  history: WardrobeChatMessage[]
  message: string
  photos: PendingChatPhoto[]
  photoContinuation?: WardrobePhotoContinuation
  signal: AbortSignal
  onAttachments: (attachments: NonNullable<WardrobeChatMessage['attachments']>) => void
  onStatus: (status: string) => void
  onReceipt: (receipt: WardrobeToolReceipt) => void
}) {
  const today = todayString()
  const assets = wardrobeChatAssets()
  const repository = serverWardrobeRepository
  const currentImageIds = photos.map(photo => photo.id)
  const intent = wardrobePhotoIntent(message)
  const lastPhotoIndex = history.findLastIndex(item => item.role === 'user' && item.attachments?.length)
  const previousCommand = history.slice(Math.max(lastPhotoIndex, 0)).findLast(item => {
    if (item.role !== 'user') return false
    const prior = wardrobePhotoIntent(item.text)
    return prior.forbidsAdd || !prior.retry && (prior.removing || prior.adding || prior.original)
  })
  const previousIntent = wardrobePhotoIntent(previousCommand?.text ?? '')
  const forbidsAdd = intent.forbidsAdd || intent.retryCutoutOnly || intent.retry && previousIntent.forbidsAdd
  const requiresCutout = !forbidsAdd && (intent.requiresCutout || !intent.original && !intent.removing &&
    (intent.retry || !!photoContinuation) && previousIntent.requiresCutout)
  const originalIds = currentImageIds.length ? currentImageIds : history[lastPhotoIndex]?.attachments?.map(item => item.id) ?? []
  const targetIds = photoContinuation ? [photoContinuation.imageId] : originalIds
  const references = history.flatMap(item => [
    ...(item.attachments ?? []).map(ref => ref.id),
    ...(item.reply?.actions ?? []).flatMap(action => 'imageId' in action && action.imageId ? [action.imageId] : []),
    ...(item.receipts ?? []).flatMap(receipt => receipt.imageId ? [receipt.imageId] : []),
  ])
  const priority = new Set([...originalIds, ...targetIds])
  const imageIds = [...new Set(references.filter(id => !priority.has(id))), ...priority].slice(-12)
  const turnId = crypto.randomUUID()
  const createdAt = new Date().toISOString()
  await Promise.all(photos.map(photo => assets.put({ ...photo, createdAt })))
  if (photos.length) onAttachments(photos.map(({ id, name }) => ({ id, name })))
  signal.throwIfAborted()
  const images = (await Promise.all(imageIds.map(id => assets.get(id).catch(() => undefined)))).filter(item => item !== undefined)
  if (!images.length) throw new Error('Фотография недоступна. Прикрепите её ещё раз.')
  const receipts: WardrobeToolReceipt[] = []
  const execute = createChatToolExecutor({
    repository, assets, allowedImageIds: images.map(image => image.id),
    photoPolicy: (forbidsAdd || requiresCutout || currentImageIds.length && intent.removing) && targetIds.length
      ? { requiresCutout, allowAdd: !forbidsAdd && (requiresCutout || intent.adding), targetIds } : undefined,
    async apply(action, photo) {
      const result = await repository.applyAgentActionWithReceipt(action, photo)
      window.dispatchEvent(new Event(WARDROBE_CHANGED))
      return result
    },
    onResult: result => {
      if (result.receipt) { receipts.push(result.receipt); onReceipt(result.receipt) }
    },
  })

  const saved = () => receipts.filter(receipt => receipt.tool === 'wardrobe_add_from_image' && receipt.garmentId)
  // A dropped connection can hide the final server reply after tools have already run.
  function interruptedReply(provider: string | null = null): WardrobeAgentReply {
    const cutout = receipts.findLast(receipt => receipt.tool === 'wardrobe_remove_background')
    const confirmed = saved()
    const completed = targetIds.length > 0 && new Set(confirmed.map(receipt => receipt.imageId)).size >= targetIds.length
    const summaries = [...new Set(receipts.map(receipt => receipt.summary))]
    const retryId = targetIds.length === 1 ? cutout?.imageId ?? targetIds[0] : undefined
    const hasCutout = !!cutout || images.some(image => image.id === retryId && image.photo.processing === 'background-removed')
    if (!completed) summaries.push(confirmed.length
      ? 'Часть вещей добавлена. Напишите «Повтори добавление», чтобы продолжить.'
      : hasCutout
        ? 'Вещь пока не добавлена. Напишите «Повтори добавление», чтобы продолжить с фото без фона.'
        : 'Не удалось завершить удаление фона. Вещь не добавлена, фото осталось в чате. Напишите «Повтори добавление», чтобы попробовать снова.')
    return {
      text: summaries.join('\n\n'), status: completed ? 'completed' : 'limited', provider, actions: [], sources: [], trace: [], warnings: [],
      ...(!completed && retryId ? { photoContinuation: { ...photoContinuation, imageId: retryId } } : {}),
    }
  }

  try {
    const [snapshot, context] = await Promise.all([
      readAgentSnapshot(repository), intent.removing || requiresCutout || photoContinuation ? undefined : dayContext(today, signal),
    ])
    const reply = await askStylist({
      message, turnId, history: conversationHistory(history), snapshot, today, allowTrends: true, trendTopic: 'мода и одежда', dayContext: context,
      currentImageIds, photoContinuation, attachments: images.map(({ id, name, photo, sourceImageId }) => ({
        id, name: name.slice(0, 120), processing: photo.processing, ...(sourceImageId ? { sourceImageId } : {}),
      })),
    }, signal, step => {
      if (step.phase === 'queued') onStatus('Жду обработки фото…')
      else if (step.tool && step.status === 'started') onStatus(traceLabels[step.tool] ?? 'Работаю с гардеробом…')
      else onStatus('Готовлю ответ…')
    }, execute)
    return requiresCutout && targetIds.length && reply.status === 'completed' && !saved().length ? interruptedReply(reply.provider) : reply
  } catch (cause) {
    if (signal.aborted || !requiresCutout || !targetIds.length) throw cause
    return interruptedReply()
  }
}
