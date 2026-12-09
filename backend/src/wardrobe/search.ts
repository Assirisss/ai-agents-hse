/**
 * Text search the stylist uses over the wardrobe. A query such as «зелёный свитер» or
 * «оливковые вещи» is split into words; each word has to match the item's colour, category,
 * season, name, brand or notes. Russian word endings and ё/е are ignored, and colour words
 * match both the stored colour and shades named in the title («изумрудное», «оливковый»).
 */
type Color = 'black' | 'white' | 'grey' | 'beige' | 'brown' | 'blue' | 'green' | 'red' | 'pink' | 'yellow' | 'purple' | 'multicolor'
type Category = 'tops' | 'bottoms' | 'outerwear' | 'dresses' | 'shoes' | 'bags' | 'accessories'
type Season = 'all' | 'spring' | 'summer' | 'autumn' | 'winter'

export type SearchableGarment = { name: string; brand: string; notes: string; color: string; category: string; season: string }

/** Adjective stems of colours and shades, and the stored colours each one means. */
const colorStems: [string, Color[]][] = [
  ['черн', ['black']], ['угольн', ['black']],
  ['бел', ['white']], ['молочн', ['white', 'beige']], ['кремов', ['beige', 'white']], ['айвори', ['white', 'beige']],
  ['сер', ['grey']], ['графитов', ['grey']], ['антрацитов', ['grey']], ['меланжев', ['grey']], ['пепельн', ['grey']],
  ['бежев', ['beige']], ['песочн', ['beige']], ['кэмел', ['beige', 'brown']], ['светл', ['white', 'beige']],
  ['коричнев', ['brown']], ['шоколадн', ['brown']], ['табачн', ['brown']], ['терракотов', ['brown', 'red']],
  ['син', ['blue']], ['голуб', ['blue']], ['темно-син', ['blue']], ['индиго', ['blue']], ['нэви', ['blue']],
  ['зелен', ['green']], ['оливков', ['green']], ['изумрудн', ['green']], ['хаки', ['green']], ['мятн', ['green']],
  ['салатов', ['green']], ['бутылочн', ['green']], ['болотн', ['green']], ['фисташков', ['green']],
  ['красн', ['red']], ['бордов', ['red']], ['бордо', ['red']], ['вишнев', ['red']], ['винн', ['red']],
  ['розов', ['pink']], ['пудров', ['pink']], ['желт', ['yellow']], ['горчичн', ['yellow']],
  ['фиолетов', ['purple']], ['сиренев', ['purple']], ['лилов', ['purple']],
  ['разноцветн', ['multicolor']], ['пестр', ['multicolor']],
]
/** Plain colour names search the stored colour; shades («оливковый», «голубой») only items named that way. */
const baseStems = new Set(['черн', 'бел', 'сер', 'бежев', 'коричнев', 'син', 'зелен', 'красн', 'розов', 'желт', 'фиолетов', 'разноцветн'])
const englishColors: Record<string, Color> = {
  black: 'black', white: 'white', grey: 'grey', gray: 'grey', beige: 'beige', brown: 'brown', blue: 'blue', navy: 'blue',
  green: 'green', olive: 'green', khaki: 'green', red: 'red', pink: 'pink', yellow: 'yellow', purple: 'purple', multicolor: 'multicolor',
}
const adjectiveEnding = /^(ый|ий|ой|ая|яя|ое|ее|ые|ие|ого|его|ому|ему|ую|юю|ых|их|ым|им|ыми|ими|ом|ем|ей|о|е|а)?$/

/** General words for a whole category; exact types («свитер», «джинсы») are found by the item's title. */
const categoryWords: Record<Category, string[]> = {
  tops: ['верх', 'кофта', 'кофты'],
  bottoms: ['низ', 'штаны', 'брюки'],
  outerwear: ['верхняя', 'куртка', 'куртки'],
  dresses: ['платье', 'платья'],
  shoes: ['обувь'],
  bags: ['сумка', 'сумки'],
  accessories: ['аксессуар', 'аксессуары'],
}
const seasonWords: Record<Exclude<Season, 'all'>, string[]> = {
  winter: ['зима', 'зимний', 'теплый', 'холод'], summer: ['лето', 'летний', 'жара'],
  autumn: ['осень', 'осенний', 'демисезон'], spring: ['весна', 'весенний', 'демисезон'],
}
const stopWords = new Set(['и', 'или', 'с', 'со', 'в', 'во', 'на', 'для', 'по', 'под', 'к', 'из', 'от', 'мне', 'мой', 'моя', 'мои', 'мое', 'есть', 'какие', 'какой', 'что', 'вещь', 'вещи', 'вещей', 'одежда', 'одежды', 'цвет', 'цвета', 'цветом', 'оттенок', 'оттенка', 'оттенков', 'акцент', 'акцентом', 'акцентами', 'тон', 'тона', 'тонах', 'все', 'всё', 'любой', 'любые', 'образ', 'образа', 'item', 'items'])

export function words(text: string): string[] {
  return text.toLocaleLowerCase('ru').replaceAll('ё', 'е').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

function colorWord(word: string): { colors: Color[]; base: boolean } | null {
  if (englishColors[word]) return { colors: [englishColors[word]], base: true }
  for (const [stem, colors] of colorStems) {
    if (word.startsWith(stem) && adjectiveEnding.test(word.slice(stem.length))) return { colors, base: baseStems.has(stem) }
  }
  return null
}

/** The stored colours a word names, or null when it is not a colour word. */
export function colorsOfWord(word: string): Color[] | null {
  return colorWord(word)?.colors ?? null
}

/** Same word up to its ending: «свитера» ~ «свитер», «джинсами» ~ «джинсы». */
function sameWord(a: string, b: string) {
  if (a === b) return true
  const shorter = Math.min(a.length, b.length)
  if (shorter < 4) return false
  let common = 0
  while (common < shorter && a[common] === b[common]) common += 1
  return common >= Math.max(4, shorter - 2)
}

function matchesWord(word: string, item: SearchableGarment, own: string[]) {
  const color = colorWord(word)
  if (color?.base) return color.colors.includes(item.color as Color) || own.some(other => colorsOfWord(other)?.some(value => color.colors.includes(value)))
  if (color) return own.some(other => sameWord(word, other))
  if (own.some(other => sameWord(word, other))) return true
  if ((categoryWords[item.category as Category] ?? []).some(other => sameWord(word, other))) return true
  const seasons = item.season === 'all' ? Object.values(seasonWords).flat() : seasonWords[item.season as Exclude<Season, 'all'>] ?? []
  return seasons.some(other => sameWord(word, other))
}

/**
 * Items matching every meaningful word of the query. When nothing matches all of them,
 * items matching any word are returned with `relaxed: true`.
 */
export function searchGarments<T extends SearchableGarment>(query: string, items: T[]): { items: T[]; relaxed: boolean } {
  const terms = words(query).filter(word => !stopWords.has(word) && word.length > 1)
  if (!terms.length) return { items, relaxed: false }
  const own = new Map(items.map(item => [item, words(`${item.name} ${item.brand} ${item.notes}`)]))
  const all = items.filter(item => terms.every(term => matchesWord(term, item, own.get(item)!)))
  if (all.length) return { items: all, relaxed: false }
  return { items: items.filter(item => terms.some(term => matchesWord(term, item, own.get(item)!))), relaxed: true }
}

/** Plain word search for records without a colour or category, such as saved looks. */
export function matchesText(query: string, ...values: string[]) {
  const terms = words(query).filter(word => !stopWords.has(word) && word.length > 1)
  if (!terms.length) return true
  const own = words(values.join(' '))
  return terms.every(term => {
    const color = colorWord(term)
    return own.some(other => sameWord(term, other) || (!!color?.base && !!colorsOfWord(other)?.some(value => color.colors.includes(value))))
  })
}
