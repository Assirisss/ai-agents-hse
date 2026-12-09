import test from 'node:test'
import assert from 'node:assert/strict'
import { colorsOfWord, matchesText, searchGarments } from '../wardrobe/search.js'

const item = (name: string, color: string, category: string, season = 'all') => ({ name, color, category, season, brand: '', notes: '' })
const closet = [
  item('Серо-оливковый свитер с надписью', 'green', 'tops'),
  item('Изумрудное худи с принтом', 'green', 'tops'),
  item('Оливковый свитер в рубчик на полумолнии', 'green', 'tops', 'winter'),
  item('Зелёные джинсы-баллоны', 'green', 'bottoms'),
  item('Графитовое худи Tommy Sport', 'grey', 'tops'),
  item('Серые чиносы', 'grey', 'bottoms'),
  item('Коричневый замшевый харрингтон', 'brown', 'outerwear', 'autumn'),
  item('Белые широкие джинсы', 'white', 'bottoms', 'summer'),
]
const names = (query: string) => searchGarments(query, closet).items.map(entry => entry.name)

test('a colour word finds items of that colour whatever the title calls the shade', () => {
  assert.deepEqual(names('зелёный'), closet.filter(entry => entry.color === 'green').map(entry => entry.name))
  assert.deepEqual(names('с зеленым акцентом'), names('зелёный'))
  assert.deepEqual(names('green'), names('зелёный'))
})

test('shade words, word forms and categories narrow the search', () => {
  assert.deepEqual(names('оливковые'), ['Серо-оливковый свитер с надписью', 'Оливковый свитер в рубчик на полумолнии'])
  assert.deepEqual(names('зелёный свитер'), ['Серо-оливковый свитер с надписью', 'Оливковый свитер в рубчик на полумолнии'])
  assert.deepEqual(names('джинсами'), ['Зелёные джинсы-баллоны', 'Белые широкие джинсы'])
  assert.deepEqual(names('серый низ'), ['Серые чиносы'])
  assert.deepEqual(names('куртка'), ['Коричневый замшевый харрингтон'])
  assert.deepEqual(names('зимний свитер'), ['Серо-оливковый свитер с надписью', 'Оливковый свитер в рубчик на полумолнии'])
})

test('a query no item fully matches falls back to items matching any word', () => {
  const result = searchGarments('зелёная куртка', closet)
  assert.equal(result.relaxed, true)
  assert.ok(result.items.length > 0)
  assert.deepEqual(searchGarments('', closet), { items: closet, relaxed: false })
})

test('only real colour words count as colours', () => {
  assert.deepEqual(colorsOfWord('зеленые'), ['green'])
  assert.deepEqual(colorsOfWord('серо'), ['grey'])
  assert.equal(colorsOfWord('серьги'), null)
  assert.equal(colorsOfWord('синтетика'), null)
})

test('saved looks are found by word forms and colours', () => {
  assert.equal(matchesText('зелёный', 'Оливковый вечер', ''), true)
  assert.equal(matchesText('свитера', 'Свитер и чиносы', ''), true)
  assert.equal(matchesText('пальто', 'Свитер и чиносы', ''), false)
})
