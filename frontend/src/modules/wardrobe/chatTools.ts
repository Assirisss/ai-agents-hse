import type { WardrobeClientArguments, WardrobeClientCall, WardrobeClientResult } from '../../../../shared/wardrobe-tools'
import type { AgentGarment, WardrobeAction, WardrobeGarmentDraft } from '../../../../shared/wardrobe-agent'
import type { Garment, GarmentPhoto, WardrobeRepository } from './types'
import type { ChatAsset, ChatAssets } from './chatAssets'
import { inspectChatPhoto, PhotoInspectionError } from './chatPhotos'
import { removePhotoBackground } from './photoProcessor'
import { loadPhoto } from './serverRepository'

const metadata = ({ id, name, category, color, season, brand, notes, updatedAt }: Garment): AgentGarment => ({ id, name, category, color, season, brand, notes, updatedAt })
const fields = ['name', 'category', 'color', 'season', 'brand', 'notes'] as const
async function sha256(bytes: BufferSource) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}
function changes(value: unknown): Partial<WardrobeGarmentDraft> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Нужны поля карточки вещи.')
  if (Object.keys(value).some(key => !fields.includes(key as typeof fields[number]))) throw new Error('Неизвестное поле карточки.')
  return Object.fromEntries(fields.filter(key => key in value).map(key => [key, (value as Record<string, unknown>)[key]]))
}
export function createChatToolExecutor(options: {
  repository: WardrobeRepository; assets: ChatAssets; allowedImageIds: string[]
  apply: (action: WardrobeAction, photo?: GarmentPhoto) => Promise<string | { message: string; recordId?: string }>
  photoPolicy?: { requiresCutout: boolean; allowAdd: boolean; targetIds: string[] }
  inspect?: typeof inspectChatPhoto; removeBackground?: typeof removePhotoBackground
  onResult?: (result: WardrobeClientResult) => void
}) {
  const allowed = new Set(options.allowedImageIds)
  const completed = new Map<string, WardrobeClientResult>()
  const inspections = new Map<string, Awaited<ReturnType<typeof inspectChatPhoto>>>()
  const fingerprints = new Map<string, Promise<string>>()
  const backgroundFailures = new Map<string, WardrobeClientResult>()
  async function source(id: unknown): Promise<ChatAsset> {
    if (typeof id !== 'string' || id.length > 100) throw new Error('Укажите реальный imageId из вложений или поиска гардероба.')
    if (id.startsWith('garment:')) {
      const garment = (await options.repository.list()).find(item => item.id === id.slice(8))
      if (!garment) throw new Error('Вещь удалена или не найдена.')
      return { id, name: garment.name, photo: await loadPhoto(garment.photo), createdAt: garment.createdAt }
    }
    if (!allowed.has(id)) throw new Error('Изображение не относится к этому диалогу.')
    const asset = await options.assets.get(id)
    if (!asset) throw new Error('Вложение недоступно. Прикрепите фотографию ещё раз.')
    return asset
  }
  function fingerprint(asset: ChatAsset) {
    const existing = fingerprints.get(asset.id)
    if (existing) return existing
    const hash = asset.photo.original.arrayBuffer().then(sha256)
    fingerprints.set(asset.id, hash)
    return hash
  }
  async function targetGuard(asset: ChatAsset, hash: string): Promise<WardrobeClientResult | undefined> {
    const targets = options.photoPolicy?.targetIds ?? []
    if (targets.length && !targets.includes(asset.id)) {
      const matches = await Promise.all(targets.map(async id => {
        const target = await options.assets.get(id)
        return target && await fingerprint(target) === hash
      }))
      if (!matches.some(Boolean)) return { ok: false, code: 'cutout_mismatch', error: 'Это фото относится к другому сообщению.' }
    }
  }
  async function cutoutGuard(asset: ChatAsset, hash: string): Promise<WardrobeClientResult | undefined> {
    const mismatch = await targetGuard(asset, hash)
    if (mismatch) return mismatch
    if (options.photoPolicy?.requiresCutout && asset.photo.processing !== 'background-removed') {
      return backgroundFailures.get(hash) ?? { ok: false, code: 'cutout_required', error: 'Сначала уберите фон у выбранного фото. Вещь ещё не добавлена.' }
    }
  }
  async function inspect(asset: ChatAsset, focus: string, signal: AbortSignal) {
    const key = `${asset.id}:${focus}`
    const previous = inspections.get(key) ?? asset.inspections?.find(item => item.focus === focus)?.result ?? (!focus ? asset.inspections?.at(-1)?.result : undefined)
    if (previous) return previous
    const result = await (options.inspect ?? inspectChatPhoto)({ ...asset, id: crypto.randomUUID() }, focus, signal)
    inspections.set(key, result)
    if (result.status === 'recognized' && !asset.id.startsWith('garment:')) {
      asset.inspections = [...(asset.inspections ?? []).filter(item => item.focus !== focus), { focus, result }].slice(-3)
      await options.assets.put(asset)
    }
    return result
  }
  return async (call: WardrobeClientCall, signal: AbortSignal): Promise<WardrobeClientResult> => {
    if (completed.has(call.id)) return completed.get(call.id)!
    signal.throwIfAborted()
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(call.id)) throw new Error('Некорректный ID действия.')
    const args = call.arguments as WardrobeClientArguments
    if (!args || typeof args !== 'object') throw new Error('Некорректные параметры инструмента.')
    const focus = typeof args.focus === 'string' ? args.focus.slice(0, 500) : ''
    let result: WardrobeClientResult
    if (call.name === 'wardrobe_inspect_image' || call.name === 'wardrobe_add_from_image') {
      const asset = await source(args.imageId)
      let actionId = ''
      if (call.name === 'wardrobe_add_from_image') {
        if (options.photoPolicy && !options.photoPolicy.allowAdd) return { ok: false, code: 'add_not_requested', error: 'Пользователь попросил обработать фото без добавления вещи.' }
        const hash = await fingerprint(asset)
        const blocked = await cutoutGuard(asset, hash)
        if (blocked) return blocked
        signal.throwIfAborted()
        const originalActionId = `image-${hash}`
        const cutoutActionId = originalActionId + '-cutout'
        const cleaned = asset.photo.processing === 'background-removed'
        actionId = cleaned ? cutoutActionId : originalActionId
        const existingIds = new Set([`stylist-${originalActionId}`, `stylist-${cutoutActionId}`, `stylist-image-${asset.id}`])
        const existing = (await options.repository.list()).find(item => existingIds.has(item.id))
        if (existing) {
          const upgrade = cleaned && existing.photo.processing !== 'background-removed'
          if (upgrade) {
            const version = existing.updatedAt.replace(/[^0-9]/g, '').slice(0, 20)
            const action: WardrobeAction = { id: `cutout-${hash}-${version}`, kind: 'update', garmentId: existing.id, expectedUpdatedAt: existing.updatedAt,
              draft: metadata(existing), reason: 'Удаление фона у ранее добавленной вещи', replacePhoto: true }
            signal.throwIfAborted()
            await options.apply(action, asset.photo)
          }
          const summary = upgrade
            ? `Фото вещи «${existing.name}» обновлено. Повторная запись не создана.`
            : `Вещь «${existing.name}» уже в гардеробе. Повторная запись не создана.`
          const garment = upgrade ? (await options.repository.list()).find(item => item.id === existing.id) ?? existing : existing
          const result: WardrobeClientResult = { ok: true, garment: metadata(garment), receipt: { id: call.id, tool: call.name, summary, garmentId: existing.id, imageId: asset.id } }
          completed.set(call.id, result)
          options.onResult?.(result)
          return result
        }
      }
      let inspection: WardrobeClientResult['inspection']
      let fallbackDraft: WardrobeGarmentDraft | undefined
      try {
        const { status, draft, description, uncertainties } = await inspect(asset, focus, signal)
        inspection = { status, draft, description, uncertainties }
      }
      catch (cause) {
        if (signal.aborted) throw cause
        if (!(cause instanceof PhotoInspectionError)) throw cause
        fallbackDraft = call.name === 'wardrobe_add_from_image' && cause.code !== 'vision_invalid_image' ? args.fallbackDraft : undefined
        if (!fallbackDraft) {
          return { ok: false, error: cause.message, code: cause.code, retryable: cause.retryable, image: { id: asset.id, name: asset.name.slice(0, 120), processing: asset.photo.processing } }
        }
      }
      signal.throwIfAborted()
      result = { ok: true, inspection }
      if (call.name === 'wardrobe_add_from_image') {
        const draft = inspection?.status === 'recognized' ? inspection.draft : fallbackDraft
        if (!draft) return { ok: false, inspection, error: 'Вещь не добавлена. ' + (inspection?.description ?? 'Укажите, какая вещь на фото.') }
        const action: WardrobeAction = { id: actionId, kind: 'garment', draft: { ...draft, ...changes(args.overrides ?? {}) },
          reason: inspection?.description ?? 'Название и цвет вещи указаны пользователем' }
        signal.throwIfAborted()
        const applied = await options.apply(action, asset.photo)
        const summary = typeof applied === 'string' ? applied : applied.message
        const recordId = typeof applied === 'string' ? undefined : applied.recordId
        const saved = (await options.repository.list()).find(item => item.id === (recordId ?? `stylist-${actionId}`))
        if (!saved) throw new Error('Вещь после добавления была удалена. Повтор не восстанавливает её.')
        result = { ok: true, inspection, garment: metadata(saved), receipt: { id: call.id, tool: call.name, summary, garmentId: saved.id, imageId: asset.id } }
      }
    } else if (call.name === 'wardrobe_remove_background') {
      const asset = await source(args.imageId)
      const hash = await fingerprint(asset)
      const mismatch = await targetGuard(asset, hash)
      if (mismatch) return mismatch
      const failed = backgroundFailures.get(hash)
      if (failed) return failed
      let id = asset.photo.processing === 'background-removed' ? asset.id : `cutout-${hash}`
      const previous = asset.photo.processing === 'background-removed' ? asset : await options.assets.get(id)
      try {
        if (!previous) {
          const processed = await (options.removeBackground ?? removePhotoBackground)(asset.photo.original, signal)
          if (processed.processing !== 'background-removed' || !processed.display.size) throw new Error('Сервис не вернул фото без фона.')
          signal.throwIfAborted()
          await options.assets.put({ id, name: asset.name, createdAt: new Date().toISOString(), sourceImageId: asset.id,
            photo: { ...processed, original: asset.photo.original }, inspections: asset.inspections })
        } else if (previous !== asset && previous.sourceImageId !== asset.id) {
          // The same bytes can be attached to a new message. Keep each cutout linked to its own attachment.
          id = `cutout-${await sha256(new TextEncoder().encode(`${asset.id}:${hash}`))}`
          if (!await options.assets.get(id)) {
            signal.throwIfAborted()
            await options.assets.put({ ...previous, id, name: asset.name, sourceImageId: asset.id,
              photo: { ...previous.photo, original: asset.photo.original } })
          }
        }
      } catch (cause) {
        if (signal.aborted) throw cause
        const failure: WardrobeClientResult = { ok: false, code: 'cutout_unavailable', retryable: true, error: 'Не удалось убрать фон. Исходное фото осталось в чате.' }
        backgroundFailures.set(hash, failure)
        return failure
      }
      allowed.add(id)
      result = { ok: true, image: { id, name: asset.name, processing: 'background-removed' }, receipt: { id: call.id, tool: call.name, summary: 'Фон удалён. Фото без фона готово.', imageId: id } }
    } else if (call.name === 'wardrobe_update_garment' || call.name === 'wardrobe_replace_photo') {
      if (options.photoPolicy?.requiresCutout) return { ok: false, code: 'add_only', error: 'Пользователь попросил добавить вещь с обработанным фото.' }
      const garment = (await options.repository.list()).find(item => item.id === args.garmentId)
      if (!garment) throw new Error('Вещь не найдена. Сначала найди её в гардеробе.')
      const replacement = call.name === 'wardrobe_replace_photo' ? await source(args.imageId) : undefined
      if (replacement) {
        const blocked = await cutoutGuard(replacement, await fingerprint(replacement))
        if (blocked) return blocked
      }
      const photo = replacement?.photo
      const draft = { ...metadata(garment), ...(photo ? {} : changes(args.changes)) }
      const action: WardrobeAction = { id: call.id, kind: 'update', garmentId: garment.id, expectedUpdatedAt: String(args.expectedUpdatedAt), draft, reason: 'Изменение по запросу в чате', ...(photo ? { replacePhoto: true } : {}) }
      signal.throwIfAborted()
      const applied = await options.apply(action, photo)
      const summary = typeof applied === 'string' ? applied : applied.message
      const saved = (await options.repository.list()).find(item => item.id === garment.id)
      if (!saved) throw new Error('Вещь удалена после изменения.')
      result = { ok: true, garment: metadata(saved), receipt: { id: call.id, tool: call.name, summary: photo ? `Фотография «${saved.name}» обновлена.` : summary, garmentId: saved.id } }
    } else throw new Error('Неизвестный инструмент гардероба.')
    completed.set(call.id, result)
    options.onResult?.(result)
    return result
  }
}
