import type { WardrobeCategory } from './wardrobe-agent.js'

export const garmentTypes = [
  ['tops', 'футболка', /футболк|\bt[ -]?shirt/iu],
  ['tops', 'поло', /(?<!\p{L})поло(?!\p{L})|\bpolo\b/iu],
  ['tops', 'рубашка', /рубаш|сорочк|(?<![-\p{L}])shirts?\b/iu],
  ['tops', 'блузка', /блуз|\bblouse/iu],
  ['tops', 'кардиган', /кардиган|\bcardigan/iu],
  ['tops', 'свитер', /свитер|джемпер|пуловер|водолазк|\bsweater|\bturtleneck/iu],
  ['tops', 'худи', /худи|толстовк|свитшот|\bhoodie|\bsweatshirt/iu],
  ['bottoms', 'джинсы', /(?<!\p{L})джинс(?:ы|ов|ам|ами|ах)?(?!\p{L})|\bjeans\b/iu],
  ['bottoms', 'брюки', /брюк|чинос|\btrousers|\bpants/iu],
  ['bottoms', 'шорты', /шорт|\bshorts\b/iu],
  ['bottoms', 'юбка', /юбк|\bskirt/iu],
  ['dresses', 'платье', /плать|\bdress(?:es)?\b/iu],
  ['outerwear', 'пальто', /пальто|\b(?:over)?coat\b/iu],
  ['outerwear', 'тренч', /тренч|\btrench/iu],
  ['outerwear', 'куртка', /куртк|\bjacket/iu],
  ['outerwear', 'бомбер', /бомбер|\bbomber/iu],
  ['outerwear', 'пиджак', /пиджак|\bblazer/iu],
  ['shoes', 'кроссовки', /кроссов|кед[ыаи]?(?!\p{L})|\bsneaker|\btrainers/iu],
  ['shoes', 'ботинки', /ботин|\bboots?\b/iu],
  ['shoes', 'лоферы', /лофер|\bloafers?\b/iu],
  ['shoes', 'балетки', /балетк|\bballet flats?/iu],
  ['shoes', 'туфли', /туфл|\bpumps\b/iu],
  ['shoes', 'обувь', /обув|\bshoes\b/iu],
  ['bags', 'сумка', /сумк|кроссбоди|тоут|\b(?:hand|crossbody )?bags?\b/iu],
  ['bags', 'рюкзак', /рюкзак|\bbackpack/iu],
  ['accessories', 'шарф', /шарф|\bscar(?:f|ves)/iu],
  ['accessories', 'ремень', /ремен|ремн|\bbelt/iu],
  ['accessories', 'шапка', /шапк|\bbeanie/iu],
] as const satisfies readonly (readonly [WardrobeCategory, string, RegExp])[]

const remove = /(?:^|[^\p{L}])(?:убер[иёе]|убрать|удали(?:ть)?|вырежи|вырезать|сделай|сделать)(?!\p{L})[^.!?]{0,45}фон(?!\p{L})/iu
const save = /(?:^|[^\p{L}])(?:(?:добавь|сохрани|запиши)(?:те)?|(?:можешь|можете|прошу)\s+(?:добавить|сохранить|записать))(?!\p{L})/iu
const saveNegated = /(?:^|[^\p{L}])не\s+(?:(?:нужно|надо)\s+)?(?:добав|сохран|запи)/iu
const otherDestination = /(?:^|[^\p{L}])(?:добав|сохран|запи)\p{L}*[^.!?;,]{0,60}\s+(?:в\s+(?:избранное|список\s+(?:желаний|покупок)|корзину|облачное\s+хранилище)|на\s+(?:компьютер|телефон|диск))(?!\p{L})/iu
const withoutBackground = /(?:^|[^\p{L}])без (?:заднего )?фона(?!\p{L})/iu
const saveOriginal = /(?:добав|сохран|запи)[\p{L}]*\s+(?:(?:его|её|ее|это|фото|фотографию|вещь)\s+)?(?:оригинал|как есть|с фоном|без обработки)|(?:без удаления фона|оставь фон|не\s+(?:(?:нужно|надо)\s+)?(?:убир|убер|убрат|удал|вырез)[\p{L}]*\s+(?:задний\s+)?фон)/iu
const retry = /^(?:повтори(?:ть)?(?: добавление| сохранение| обработку)?|(?:попробуй|давай)(?:\s+снова|\s+ещ[ёе] раз))(?:[.!?\s]|$)/iu
const retryCutoutOnly = /^повтори(?:ть)?\s+(?:обработку|удаление\s+фона)(?!\p{L})/iu
const questionOrCondition = /(?:^|[^\p{L}])(?:если|почему|зачем|как|стоит ли|можно ли|что будет|научи|объясни|расскажи)(?!\p{L})/iu
const approvedAsIs = /(?:^|[^\p{L}])как есть(?!\p{L})/iu
const removeNegated = /(?:^|[^\p{L}])не\s+(?:(?:нужно|надо)\s+)?(?:убир|убер|убрат|удал|вырез)[\p{L}]*\s+(?:задний\s+)?фон/iu
const actionCommand = /(?:^|[^\p{L}])(?:убери|удали|вырежи|сделай|добавь|сохрани|запиши)(?!\p{L})/iu
const commandDescription = /(?:^|[^\p{L}])(?:добавь|сохрани|запиши|добавить|сохранить|записать)(?:те)?\s+([^.!?;,]+?)(?=\s+(?:в\s+(?:(?:мой|наш)\s+)?(?:гардероб|шкаф)|без\s+(?:заднего\s+)?фона|и\s+(?:убери|удали|вырежи)|пожалуйста)(?!\p{L})|[.!?;,]|$)/iu
const wardrobeDestination = /^в\s+(?:(?:мой|наш)\s+)?(?:гардероб|шкаф)(?!\p{L})/iu
const commonTarget = /^(?:это|е[её]|его|их|(?:эту\s+)?вещь|(?:эти\s+)?вещи|(?:это\s+)?фото|(?:эту\s+)?фотографию|оригинал|как есть|без (?:заднего )?фона|пожалуйста)(?:\s+(?:как есть|с фоном|без обработки))?$/iu
const simpleDescription = /^[\p{L}\p{N}][\p{L}\p{N}\s'’«»"-]{0,99}$/u

export function wardrobePhotoIntent(text: string) {
  const direct = !questionOrCondition.test(text.replace(approvedAsIs, ''))
  const target = commandDescription.exec(text)?.[1].trim()
  const wardrobeTarget = !target || wardrobeDestination.test(target) || commonTarget.test(target) || garmentTypes.some(([, , pattern]) => pattern.test(target))
  const forbidsAdd = direct && saveNegated.test(text)
  const adding = direct && wardrobeTarget && save.test(text) && !forbidsAdd && !otherDestination.test(text)
  const original = direct && saveOriginal.test(text)
  const removing = direct && !original && !removeNegated.test(text) && (remove.test(text) || adding && withoutBackground.test(text))
  return {
    adding, removing, original, forbidsAdd, retry: direct && retry.test(text.trim()), retryCutoutOnly: direct && retryCutoutOnly.test(text.trim()),
    requiresCutout: adding && removing, explicit: direct && actionCommand.test(text),
  }
}

/** A concrete garment in an add command or in a short answer to a photo clarification. */
export function wardrobePhotoDetails(text: string): string | undefined {
  const clean = text.trim()
  if (questionOrCondition.test(clean) || otherDestination.test(clean) || clean.includes('?') || /(?:^|[^\p{L}])(?:не|или)(?!\p{L})/iu.test(clean)) return
  const command = commandDescription.exec(clean)?.[1]
  const description = (command ?? clean.replace(/^(?:это\s+|названи[её]\s*[:—-]\s*)/iu, '')).trim().replace(/[.!]+$/u, '')
  if (!simpleDescription.test(description) || description.split(/\s+/u).length > 9) return
  if (!command && /(?:^|[^\p{L}])(?:давай|привет|что|како[йея]|где|когда|нужн\p{L}*|ищ\p{L}*|найд\p{L}*|покаж\p{L}*|подбер\p{L}*|оден\p{L}*|надеть|надень|носить|опиш\p{L}*|убери|удали|сочета\p{L}*)(?!\p{L})/iu.test(description)) return
  if (garmentTypes.some(([, , pattern]) => pattern.test(description))) return description
  if (!command && /^(?:(?:т[её]мно|светло)-)?(?:бел|ч[её]рн|сер|бежев|коричнев|син|голуб|зел[её]н|красн|розов|ж[её]лт|фиолетов|разноцветн)(?:ый|ий|ой|ая|яя|ое|ее|ые|ие)$/iu.test(description)) return description
}
