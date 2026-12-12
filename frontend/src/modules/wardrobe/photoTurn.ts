import type { Agenda } from '../../../../shared/planning'
import type { WardrobeChatMessage, WardrobeChatRequest } from '../../../../shared/wardrobe-agent'
import type { WardrobeWeather } from '../../../../shared/wardrobe-context'
import type { WardrobeToolReceipt } from '../../../../shared/wardrobe-tools'
import { wardrobePhotoIntent } from '../../../../shared/wardrobe-photo-intent.mjs'
import { askStylist, conversationHistory, getStylistCapabilities, readAgentSnapshot, traceLabels } from './agentClient'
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
  history, message, photos, signal, onAttachments, onStatus, onReceipt,
}: {
  history: WardrobeChatMessage[]
  message: string
  photos: PendingChatPhoto[]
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
  const lastPhoto = history.findLast(item => item.role === 'user' && item.attachments?.length)
  const previousCommand = history.findLast(item => {
    if (item.role !== 'user') return false
    const prior = wardrobePhotoIntent(item.text)
    return prior.removing || prior.adding || prior.original
  })
  const previousIntent = wardrobePhotoIntent(previousCommand?.text ?? '')
  const requiresCutout = intent.requiresCutout || !intent.original && intent.retry && previousIntent.requiresCutout
  const targetIds = currentImageIds.length ? currentImageIds : lastPhoto?.attachments?.map(item => item.id) ?? []
  const references = history.flatMap(item => [
    ...(item.attachments ?? []).map(ref => ref.id),
    ...(item.reply?.actions ?? []).flatMap(action => 'imageId' in action && action.imageId ? [action.imageId] : []),
    ...(item.receipts ?? []).flatMap(receipt => receipt.imageId ? [receipt.imageId] : []),
  ])
  const imageIds = [...new Set([...references, ...currentImageIds])].slice(-12)
  const turnId = crypto.randomUUID()
  const createdAt = new Date().toISOString()
  const [capabilities, snapshot, context] = await Promise.all([
    getStylistCapabilities(signal), readAgentSnapshot(repository), dayContext(today, signal),
    Promise.all(photos.map(photo => assets.put({ ...photo, createdAt }))).then(() => {
      if (photos.length) onAttachments(photos.map(({ id, name }) => ({ id, name })))
    }),
  ])
  signal.throwIfAborted()
  if (!capabilities.configured) throw new Error('Подключите модель гардероба, чтобы разобрать фотографию.')
  const images = (await Promise.all(imageIds.map(id => assets.get(id).catch(() => undefined)))).filter(item => item !== undefined)
  if (!images.length) throw new Error('Фотография недоступна. Прикрепите её ещё раз.')
  const receipts: WardrobeToolReceipt[] = []
  let clarification: string | undefined
  const execute = createChatToolExecutor({
    repository, assets, allowedImageIds: images.map(image => image.id),
    photoPolicy: (requiresCutout || currentImageIds.length && intent.removing) && targetIds.length
      ? { requiresCutout, allowAdd: requiresCutout || intent.adding, targetIds } : undefined,
    async apply(action, photo) {
      const result = await repository.applyAgentActionWithReceipt(action, photo)
      window.dispatchEvent(new Event(WARDROBE_CHANGED))
      return result
    },
    onResult: result => {
      if (result.receipt) { receipts.push(result.receipt); onReceipt(result.receipt) }
    },
  })
  const reply = await askStylist({
    message, turnId, history: conversationHistory(history), snapshot, today, allowTrends: true, trendTopic: 'мода и одежда', dayContext: context,
    currentImageIds, attachments: images.map(({ id, name, photo, sourceImageId }) => ({
      id, name: name.slice(0, 120), processing: photo.processing, ...(sourceImageId ? { sourceImageId } : {}),
    })),
  }, signal, step => {
    if (step.phase === 'queued') onStatus('Жду обработки фото…')
    else if (step.tool && step.status === 'started') onStatus(traceLabels[step.tool] ?? 'Работаю с гардеробом…')
    else onStatus('Готовлю ответ…')
  }, async (call, toolSignal) => {
    const result = await execute(call, toolSignal)
    if (call.name === 'wardrobe_add_from_image' && !result.ok) clarification = result.inspection?.description
    return result
  })
  if (requiresCutout && !receipts.some(receipt => receipt.tool === 'wardrobe_add_from_image' && receipt.garmentId)) {
    const text = receipts.some(receipt => receipt.tool === 'wardrobe_remove_background')
      ? 'Фон удалён. Вещь пока не добавлена. ' + (clarification ?? 'Напишите «Повтори добавление», чтобы продолжить с фото без фона.')
      : 'Не удалось завершить удаление фона. Вещь не добавлена, фото осталось в чате. Напишите «Повтори добавление», чтобы попробовать снова.'
    return { ...reply, status: 'limited' as const, text, actions: [] }
  }
  return reply
}
