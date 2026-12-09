export function stem(word: string) {
  const normalized = word.replaceAll('ё', 'е')
  const base = normalized.replace(/(?:иями|ями|ами|ого|его|ому|ему|ыми|ими|иях|ах|ях|ов|ев|ей|ам|ям|ом|ем|ую|юю|ая|яя|ое|ее|ий|ый|ой|ые|ие|а|я|ы|и|у|ю|е|о)$/u, '')
  return base.length >= 3 ? base : normalized
}
