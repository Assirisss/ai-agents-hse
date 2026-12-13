import type { WardrobeChatRequest } from '../../../shared/wardrobe-agent.js'
import { wardrobePhotoIntent } from '../../../shared/wardrobe-photo-intent.mjs'
import type { WardrobeClientArguments, WardrobeClientResult, WardrobeClientToolName } from '../../../shared/wardrobe-tools.js'

export const attachmentMarker = '\nИзображения: '

export function previousPhotoTurn(history: WardrobeChatRequest['history']) {
  const index = history.findLastIndex(item => item.role === 'user' && item.content.includes(attachmentMarker))
  if (index < 0) return { ids: [], messages: [] }
  try {
    const ids: unknown = JSON.parse(history[index].content.split(attachmentMarker)[1].split('\n')[0])
    return {
      ids: Array.isArray(ids) ? ids.flatMap(item => typeof item?.id === 'string' ? [item.id] : []) : [],
      messages: history.slice(index).flatMap(turn => turn.role === 'user' ? [turn.content.split(attachmentMarker)[0]] : []),
    }
  } catch { return { ids: [], messages: [] } }
}

export function wardrobePhotoPolicy(request: WardrobeChatRequest, hasGarment: (id: string) => boolean) {
  const current = wardrobePhotoIntent(request.message)
  const previousPhoto = previousPhotoTurn(request.history)
  const previous = current.retry && !request.currentImageIds?.length ? previousPhoto.messages.map(wardrobePhotoIntent)
    .findLast(intent => intent.forbidsAdd || (intent.adding || intent.removing) && !intent.retry) : undefined
  const intent = current.original || current.removing ? current : previous ?? current
  const attachments = new Map(request.attachments?.map(image => [image.id, image]))
  const targets = new Set(request.currentImageIds?.length ? request.currentImageIds : previousPhoto.ids)
  const explicitReplacement = /(?:замени(?:ть)?|поменяй|сменить|смени|обнови)\s+(?:(?:это|старое|текущее)\s+)?(?:фото|фотографи[юя])/iu.test(request.message)
  const explicitUpdate = /(?:измен[иия]|поменяй|исправь|обнови|переименуй)[^.!?]{0,35}(?:карточ|описан|назван|цвет|категор|сезон|бренд|замет)/iu.test(request.message)
  const cutouts = new Map<string, string>()
  const cutoutFailures = new Set<string>()
  const saved = new Set<string>()
  let saveError: string | undefined

  const origin = (id: string) => cutouts.get(id) ?? attachments.get(id)?.sourceImageId ?? id
  const isCutout = (id: string) => cutouts.has(id) || attachments.get(id)?.processing === 'background-removed'
  const known = (id: string) => cutouts.has(id) || attachments.has(id) || id.startsWith('garment:') && hasGarment(id.slice(8))
  const selected = (id: string) => !targets.size || targets.has(id) || targets.has(origin(id))

  function authorize(tool: WardrobeClientToolName, args: WardrobeClientArguments) {
    const { imageId, garmentId } = args
    if (imageId && !known(imageId)) throw new Error('Фотография недоступна в этом диалоге. Используй реальное вложение или вещь из каталога.')
    if (tool === 'wardrobe_inspect_image') return
    if (tool === 'wardrobe_update_garment') {
      if ((attachments.size || intent.removing) && !explicitUpdate) throw new Error('Пользователь не просил редактировать описание вещи.')
      return
    }
    if (!imageId) return
    if (tool === 'wardrobe_remove_background') {
      if (!intent.removing) throw new Error('Пользователь не просил удалять фон.')
      if (!selected(imageId)) throw new Error('Убери фон на фотографии текущего запроса.')
      if (cutoutFailures.has(origin(imageId))) throw new Error('Удаление фона для этой фотографии уже не удалось в текущем запросе.')
      return
    }
    if (tool === 'wardrobe_add_from_image') {
      if (!intent.adding || current.forbidsAdd || current.retryCutoutOnly) throw new Error('Пользователь не просил сохранять вещь.')
      if (!selected(imageId) || origin(imageId).startsWith('garment:')) throw new Error('Для добавления используй вложение текущего запроса.')
      if (intent.requiresCutout && !isCutout(imageId)) throw new Error('Сначала успешно удали фон, затем используй imageId результата. Исходник сохранять нельзя.')
      if (intent.original && isCutout(imageId)) throw new Error('Пользователь попросил сохранить исходную фотографию.')
      return
    }
    const matchingStoredPhoto = imageId.startsWith('garment:') ? imageId === 'garment:' + garmentId : origin(imageId) === 'garment:' + garmentId
    if (!selected(imageId) || !(explicitReplacement || intent.removing && matchingStoredPhoto)) throw new Error('Пользователь не просил подменять фото этой вещи.')
    if (origin(imageId).startsWith('garment:') && !matchingStoredPhoto) throw new Error('Источник фотографии относится к другой вещи.')
    if (intent.removing && !isCutout(imageId)) throw new Error('Для замены сначала успешно удали фон и используй обработанное фото.')
  }

  function track(tool: WardrobeClientToolName, args: WardrobeClientArguments, result?: WardrobeClientResult) {
    const { imageId } = args
    if (!imageId) return result
    if (tool === 'wardrobe_remove_background') {
      if (result?.ok && result.image?.processing === 'background-removed' &&
        (!known(result.image.id) || isCutout(result.image.id))) {
        cutouts.set(result.image.id, origin(imageId))
      } else {
        cutoutFailures.add(origin(imageId))
        if (result?.ok) return { ok: false, error: 'Обработчик не вернул фото без фона.' }
      }
    }
    if (tool === 'wardrobe_add_from_image' || tool === 'wardrobe_replace_photo') {
      if (result?.ok && result.receipt?.tool === tool && result.receipt.garmentId) {
        saved.add(origin(imageId))
        cutoutFailures.delete(origin(imageId))
      } else if (result?.inspection) saveError = result.inspection.description
    }
    return result
  }

  function outcome(receipts: string[]) {
    if (!intent.requiresCutout) return undefined
    if (saved.size && !cutoutFailures.size) return { text: [...new Set(receipts)].join('\n\n'), completed: true }
    if (cutoutFailures.size || !cutouts.size && ![...attachments.values()].some(image => isCutout(image.id) && selected(image.id))) {
      const text = [...new Set(receipts), 'Не удалось удалить фон. Новая запись с этой фотографией не создана. Оригинал остался в чате.',
        'Можно повторить обработку или отдельно написать «сохрани оригинал».'].join('\n\n')
      return { text, completed: false }
    }
    const text = [...new Set(receipts), 'Вещь пока не добавлена в гардероб.', saveError ?? 'Можно написать «повтори добавление», чтобы сохранить обработанное фото.'].join('\n\n')
    return { text, completed: false }
  }

  return { authorize, track, outcome }
}
