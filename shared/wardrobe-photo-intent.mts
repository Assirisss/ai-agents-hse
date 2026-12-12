const remove = /(?:^|[^\p{L}])(?:убер[иёе]|убрать|удали(?:ть)?|вырежи|вырезать|сделай|сделать)(?!\p{L})[^.!?]{0,45}фон(?!\p{L})/iu
const save = /(?:^|[^\p{L}])(?:добав[ьил][\p{L}]*|сохран[иия][\p{L}]*|запиш[и][\p{L}]*|записать)(?!\p{L})/iu
const saveNegated = /(?:^|[^\p{L}])не\s+(?:(?:нужно|надо)\s+)?(?:добав|сохран|запи)/iu
const withoutBackground = /(?:^|[^\p{L}])без (?:заднего )?фона(?!\p{L})/iu
const saveOriginal = /(?:добав|сохран|запи)[\p{L}]*\s+(?:(?:его|её|ее|это|фото|фотографию|вещь)\s+)?(?:оригинал|как есть|с фоном|без обработки)|(?:без удаления фона|оставь фон|не\s+(?:(?:нужно|надо)\s+)?(?:убир|убер|убрат|удал|вырез)[\p{L}]*\s+(?:задний\s+)?фон)/iu
const retry = /^(?:повтори(?:ть)?(?: добавление| сохранение| обработку)?|(?:попробуй|давай)(?:\s+снова|\s+ещ[ёе] раз))(?:[.!?\s]|$)/iu

export function wardrobePhotoIntent(text: string) {
  const adding = save.test(text) && !saveNegated.test(text)
  const original = saveOriginal.test(text)
  const removing = !original && (remove.test(text) || adding && withoutBackground.test(text))
  return { adding, removing, original, retry: retry.test(text), requiresCutout: adding && removing }
}
