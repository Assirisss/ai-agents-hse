import { createHash, randomUUID } from 'node:crypto'
import type { WardrobeAgentProgress, WardrobeAgentReply, WardrobeChatRequest, WardrobeGarmentDraft, WardrobePhotoContinuation } from '../../../shared/wardrobe-agent.js'
import { wardrobeDisplayText } from '../../../shared/wardrobe-display.mjs'
import { garmentTypes, wardrobePhotoDetails, wardrobePhotoIntent } from '../../../shared/wardrobe-photo-intent.mjs'
import type { WardrobeClientArguments, WardrobeClientCall, WardrobeClientResult } from '../../../shared/wardrobe-tools.js'
import { clientToolResultSchema } from './client-schema.js'
import { previousPhotoTurn } from './photo-policy.js'
import { colorsOfWord, words } from './search.js'

type Attachment = NonNullable<WardrobeChatRequest['attachments']>[number]
type PhotoCommand = { image?: Attachment; remove: boolean; add: boolean; description?: string }

export function wardrobePhotoCommand(request: WardrobeChatRequest): PhotoCommand | undefined {
  if (!request.currentImageIds) return
  const current = wardrobePhotoIntent(request.message)
  const previousPhoto = previousPhotoTurn(request.history)
  const previousText = previousPhoto.messages.findLast(message => {
    const intent = wardrobePhotoIntent(message)
    return intent.forbidsAdd || intent.explicit && (intent.adding || intent.removing) && !intent.retry
  })
  const previous = wardrobePhotoIntent(previousText ?? '')
  const attachments = request.attachments ?? []
  const fresh = request.currentImageIds.length > 0
  const targets = fresh ? request.currentImageIds : previousPhoto.ids
  const pendingId = request.photoContinuation?.imageId
  const pending = !fresh && pendingId && targets.length === 1
    ? attachments.find(item => item.id === pendingId && (targets.includes(item.id) || item.sourceImageId && targets.includes(item.sourceImageId)))
    : undefined
  const details = wardrobePhotoDetails(request.message)
  const continuing = pending && previous.adding && !current.original && (current.retry || details && !current.removing)
  const retrying = !fresh && current.retry && (previous.removing || previous.original && previous.adding)
  const intent = current.original && current.adding ? current : continuing || retrying ? previous : current
  if (!continuing && !retrying && !(current.explicit && (current.removing || current.original && current.adding))) return
  const add = intent.adding && !current.retryCutoutOnly && !current.forbidsAdd
  if (!intent.removing && !add) return
  // Choosing a catalog item or interpreting a reference across multiple photos requires a target from the user.
  if (!targets.length || targets.length > 1) return
  if (/(?:замени(?:ть)?|поменяй|смени|сменить|обнови)\s+(?:(?:это|старое|текущее)\s+)?(?:фото|фотографи[юя])/iu.test(request.message)) return
  if (!fresh && /(?:фото|фотографи[июя]|сним(?:ок|ка|ке))\s+(?:моего|моей|моих|сохран[её]нн\p{L}*)|в\s+(?:мо[её]м\s+|сво[её]м\s+)?гардеробе/iu.test(request.message)) return
  const original = attachments.find(item => targets.includes(item.id))
  const existingCutout = attachments.find(item => item.processing === 'background-removed' && item.sourceImageId && targets.includes(item.sourceImageId))
  const image = continuing ? pending : intent.removing ? existingCutout ?? original : original
  const savedDescription = continuing ? request.photoContinuation?.description : wardrobePhotoDetails(previousText ?? '')
  const description = details && !garmentTypes.some(([, , pattern]) => pattern.test(details)) && savedDescription
    ? `${details} ${savedDescription}`.slice(0, 100)
    : details ?? (continuing || retrying ? savedDescription : undefined)
  return { image, remove: intent.removing, add, description }
}

function explicitFields(description?: string): Partial<WardrobeGarmentDraft> | undefined {
  if (!description) return
  const matches = garmentTypes.filter(([, , pattern]) => pattern.test(description))
  if (matches.length !== 1) return
  const [category] = matches[0]
  const colors = [...new Set(words(description).flatMap(word => colorsOfWord(word) ?? []))]
  // Convert the common accusative endings of an add command for display on the card.
  const name = description.replace(/\p{L}+/gu, word => word.replace(/ую$/iu, 'ая').replace(/юю$/iu, 'яя').replace(/ку$/iu, 'ка'))
  return { name: name[0].toLocaleUpperCase('ru') + name.slice(1), category, ...(colors.length === 1 && { color: colors[0] }) }
}

export async function runWardrobePhotoCommand(
  request: WardrobeChatRequest,
  { image, remove, add, description }: PhotoCommand,
  clientExecute: (call: WardrobeClientCall) => Promise<WardrobeClientResult>,
  signal: AbortSignal,
  progress?: (event: WardrobeAgentProgress) => void,
): Promise<WardrobeAgentReply> {
  const startedAt = Date.now()
  const trace: WardrobeAgentReply['trace'] = []
  const turnId = request.turnId ?? randomUUID()
  const reply = (text: string, status: WardrobeAgentReply['status'], photoContinuation?: WardrobePhotoContinuation): WardrobeAgentReply => ({
    text, status, provider: null, actions: [], sources: [], trace, warnings: [], ...(photoContinuation && { photoContinuation }),
    metrics: { modelCalls: 0, toolCalls: trace.length, durationMs: Date.now() - startedAt, promptTokens: 0, completionTokens: 0, costUsd: 0, models: [] },
  })

  async function execute(name: WardrobeClientCall['name'], args: WardrobeClientArguments) {
    signal.throwIfAborted()
    const time = Date.now()
    progress?.({ phase: 'tool', tool: name, status: 'started' })
    const id = createHash('sha256').update(turnId + name + JSON.stringify(args)).digest('hex')
    let result: WardrobeClientResult
    try {
      result = clientToolResultSchema.parse(await clientExecute({ id, name, arguments: args }))
      if (result.ok && (result.receipt?.id !== id || result.receipt.tool !== name)) throw new Error('Инструмент не подтвердил действие.')
      if (result.ok && name === 'wardrobe_remove_background' && (result.image?.processing !== 'background-removed' || result.image.id === args.imageId || result.receipt?.imageId !== result.image.id)) throw new Error('Инструмент не вернул фото без фона.')
      if (result.ok && name === 'wardrobe_add_from_image' && !result.receipt?.garmentId) throw new Error('Инструмент не подтвердил сохранение вещи.')
    } catch {
      signal.throwIfAborted()
      result = { ok: false, error: 'Инструмент не подтвердил действие.' }
    }
    const status = result.ok ? 'ok' : 'error'
    trace.push({ tool: name, status, summary: result.ok ? result.receipt!.summary.slice(0, 250) : (result.error ?? 'Действие не завершено.').slice(0, 250), durationMs: Date.now() - time })
    progress?.({ phase: 'tool', tool: name, status })
    return result
  }

  if (!image) return reply('Фотография недоступна. Прикрепите её ещё раз.', 'limited')
  let imageId = image.id
  const continuation = () => ({ imageId, ...(description && { description }) })
  if (remove && image.processing !== 'background-removed') {
    const result = await execute('wardrobe_remove_background', { imageId })
    if (!result.ok || !result.image) return add
      ? reply('Не удалось удалить фон. Новая запись с этой фотографией не создана. Оригинал остался в чате. Напишите «Повтори добавление» или «Сохрани оригинал».', 'limited', continuation())
      : reply('Не удалось удалить фон. Оригинал остался в чате. Напишите «Повтори обработку».', 'limited')
    imageId = result.image.id
  }
  if (!add) return reply('Фон удалён. Фото без фона готово.', 'completed')

  const fields = explicitFields(description)
  const fallbackDraft = fields?.name && fields.category && fields.color
    ? { name: fields.name, category: fields.category, color: fields.color, season: 'all' as const, brand: '', notes: '' }
    : undefined
  const overrides = fields?.category && { category: fields.category, ...(fields.color && { color: fields.color }) }
  const result = await execute('wardrobe_add_from_image', { imageId, ...(description && { focus: description }), ...(fallbackDraft && { fallbackDraft }), ...(overrides && { overrides }) })
  const summary = result.receipt?.summary
  if (result.ok && summary) return reply([remove && 'Фон удалён.', summary].filter(Boolean).join(' '), 'completed')
  const kept = remove ? 'Фон удалён. Фото без фона осталось в чате.' : 'Исходное фото осталось в чате.'
  if (result.inspection?.status === 'not_clothing') return reply(`${kept} На фото не распознана одежда, обувь или аксессуар.`, 'limited')
  if (result.inspection?.status === 'needs_clarification') {
    const question = wardrobeDisplayText(result.inspection.description).split(/(?<=[.!?])\s+/u).find(sentence => sentence.endsWith('?'))
    return reply(`${kept} ${question ?? 'Какую вещь на фото добавить?'}`, 'limited', continuation())
  }
  if (result.code === 'vision_invalid_image') return reply(`${kept} Не удалось прочитать фото для распознавания. Прикрепите его ещё раз.`, 'limited')
  if (result.code?.startsWith('vision_')) return reply(`${kept} Распознавание сейчас недоступно. Напишите название и цвет вещи, например «белая футболка».`, 'limited', continuation())
  return reply(`${kept} Вещь пока не добавлена. Напишите «Повтори добавление», чтобы продолжить.`, 'limited', continuation())
}
