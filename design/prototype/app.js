const modules = {
  planning: { name: 'Дела и календарь', short: 'Дела', title: 'План на день', icon: 'calendar', action: 'Добавить' },
  finance: { name: 'Финансы', short: 'Финансы', title: 'Мои расходы', icon: 'wallet', action: 'Добавить расход', list: 'Последние расходы', detail: 'Категория' },
  health: { name: 'Спорт и питание', short: 'Спорт', title: 'Спорт и питание', icon: 'activity', action: 'Записать', list: 'Дневник активности', detail: 'Категория' },
  wardrobe: { name: 'Гардероб', short: 'Гардероб', title: 'Мой гардероб', icon: 'shirt', action: 'Добавить вещь', list: 'Мои вещи', detail: 'Категория' },
  trends: { name: 'Поиск трендов', short: 'Тренды', title: 'Поиск трендов', icon: 'trend', action: 'Новая заметка', list: 'Сохранённые материалы', detail: 'Тема' },
}
const paths = {
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v5m10-5v5M3 11h18m-13 5h3"/>',
  wallet: '<path d="M4 7V6a2 2 0 0 1 2-2h12v4"/><rect x="3" y="7" width="18" height="14" rx="3"/><path d="M21 12h-5v4h5"/>',
  activity: '<path d="M2 12h5l3-8 4 16 3-8h5"/>',
  shirt: '<path d="m8 4-6 4 3 5 3-2v10h8V11l3 2 3-5-6-4c0 4-8 4-8 0Z"/>',
  trend: '<path d="m3 17 7-7 4 4 7-9m-6 0h6v6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', next: '<path d="m9 5 7 7-7 7"/>', prev: '<path d="m15 5-7 7 7 7"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>', check: '<path d="m4 12 5 5L20 6"/>', send: '<path d="M4 18 19 5M8 5h11v11"/>',
}
const icon = name => '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24">' + paths[name] + '</svg>'
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const dayKey = date => [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
const dayOf = key => new Date(key + 'T12:00:00')
function shift(key, days) {
  const day = dayOf(key)
  day.setDate(day.getDate() + days)
  return dayKey(day)
}
const format = (key, options) => dayOf(key).toLocaleDateString('ru-RU', options)
const currency = new Intl.NumberFormat('ru-RU', {style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 2})
const rub = n => currency.format(n)
const today = dayKey(new Date())
const storageKey = 'graphite.design.workspace.v2'

function sample() {
  return {
    events: [
      {id:'e1', date:today, time:'09:30', title:'Планирование недели', detail:'Работа', color:'blue'},
      {id:'e2', date:today, time:'13:00', title:'Обед с командой', detail:'Личное', color:'gray'},
      {id:'e3', date:today, time:'18:30', title:'Тренировка в зале', detail:'Спорт', color:'light'},
      {id:'e4', date:shift(today,1), time:'11:00', title:'Обзор прототипа', detail:'Работа', color:'blue'},
    ],
    tasks: [
      {id:'t1', date:today, title:'Отправить прототип команде', done:false},
      {id:'t2', date:today, title:'Записаться на тренировку', done:false},
      {id:'t3', date:today, title:'Собрать вопросы к встрече', done:true},
    ],
    finance: [
      {id:'f1', date:today, title:'Кофе и завтрак', detail:'Кафе', value:540},
      {id:'f2', date:shift(today,-1), title:'Поездка в метро', detail:'Транспорт', value:75},
      {id:'f3', date:shift(today,-2), title:'Продукты на неделю', detail:'Продукты', value:3260},
    ],
    health: [
      {id:'h1', date:today, title:'Утренняя пробежка', kind:'workout', detail:'Бег', value:35},
      {id:'h3', date:today, title:'Овсянка с ягодами', kind:'meal', detail:'Завтрак', value:320},
      {id:'h2', date:shift(today,-2), title:'Силовая тренировка', kind:'workout', detail:'Зал', value:50},
    ],
    wardrobe: [
      {id:'w1', date:today, title:'Шерстяное пальто', detail:'Верхняя одежда'},
      {id:'w2', date:today, title:'Базовая рубашка', detail:'Рубашки'},
      {id:'w3', date:today, title:'Чёрные джинсы', detail:'Брюки'},
    ],
    trends: [
      {id:'r1', date:today, title:'Инструменты для агентов', detail:'Проектирование агентов', url:'https://www.anthropic.com/research/writing-tools-for-agents'},
      {id:'r2', date:shift(today,-1), title:'Управление контекстом', detail:'Память', url:'https://www.anthropic.com/research/effective-context-engineering-for-ai-agents'},
    ],
  }
}
function readWorkspace(key) {
  const data = JSON.parse(localStorage.getItem(key))
  const lists = ['events', 'tasks', 'finance', 'health', 'wardrobe', 'trends']
  return data && lists.every(name => Array.isArray(data[name])) ? data : null
}

function load() {
  try {
    const current = readWorkspace(storageKey)
    if (current) return current
    const previous = readWorkspace('graphite.design.workspace.v1')
    if (previous) {
      // In v1 the health diary only contained workouts, measured in minutes.
      previous.health = previous.health.map(item => ({...item, kind: 'workout'}))
      return previous
    }
  } catch { /* A disabled browser store still permits an in-memory session. */ }
  return sample()
}

const db = load()
function calendarDateFromUrl() {
  const value = new URL(location.href).searchParams.get('day')
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayKey(dayOf(value)) === value) return value
  return today
}
let date = calendarDateFromUrl()
let section = route()
const phrases = {}
const examples = {
  planning: [['Созвон', 'завтра в 15:00 созвон с командой'], ['Отчёт', 'в пятницу в 10 отчёт'], ['Покупки', 'сегодня купить продукты']],
  finance: [['Кофе', 'кофе 540'], ['Метро', 'сегодня метро 75']],
  health: [['Пробежка', 'сегодня пробежка 35 мин'], ['Завтрак', 'овсянка 320 ккал']],
  wardrobe: [['Пальто', 'шерстяное пальто, верхняя одежда'], ['Джинсы', 'синие джинсы, брюки']],
  trends: [['Технологии', 'голосовые ассистенты, технологии'], ['Дизайн', 'цвет сезона, дизайн']],
}
const $ = selector => document.querySelector(selector)
const workspace = $('#workspace')
const modal = $('#modal')
let pendingUndo
let toastTimer
let draftSource

function route() {
  const name = location.hash.slice(1)
  return Object.hasOwn(modules, name) ? name : 'planning'
}

function renderNavigation() {
  $('#navigation').innerHTML = Object.entries(modules).map(([id, m]) => `
    <a class="nav-link" href="#${id}" aria-label="${m.name}" ${section === id ? 'aria-current="page"' : ''}>
      ${icon(m.icon)}<span class="nav-full">${m.name}</span><span class="nav-short">${m.short}</span>
    </a>`).join('')
}

function quickInput() {
  const choices = examples[section]
  const text = phrases[section] || ''
  return `<form class="compose" id="quick">
    <label for="phrase">Быстрый ввод</label>
    <div class="input-row"><input id="phrase" name="phrase" type="text" autocomplete="off" maxlength="180"
      value="${escape(text)}" placeholder="${choices[0][1]}">
      <button class="action submit-phrase" type="submit" ${text.trim() ? '' : 'disabled'} aria-label="В черновик"><span>В черновик</span>${icon('send')}</button></div>
    <div class="chips"><span>Примеры</span>${choices.map(([label, phrase]) =>
      `<button type="button" data-example="${phrase}" title="${phrase}">${label}</button>`).join('')}</div>
  </form>`
}

function render() {
  const mod = modules[section]
  document.title = mod.name + ' · Graphite'
  $('#section-name').textContent = mod.name
  workspace.innerHTML = `<div class="page-head"><h1>${mod.title}</h1>
    <button class="quiet manual" data-action="add">${icon('plus')}${mod.action}</button></div>
    ${quickInput()}${section === 'planning' ? calendar() : collection()}`
}

function dayButton(d) {
  const onDay = item => item.date === d
  const occupied = db.events.some(onDay) || db.tasks.some(onDay)
  const label = format(d, { weekday: 'long', day: 'numeric', month: 'long' })
  return `<button class="day" data-date="${d}" aria-label="${label}${occupied ? ', есть записи' : ', свободно'}"
    aria-pressed="${d === date}" ${d === today ? 'aria-current="date"' : ''}>
    <span>${format(d, {weekday: 'short'})}</span><strong>${dayOf(d).getDate()}</strong>
    <i class="${occupied ? 'dot' : ''}"></i></button>`
}

function weekPicker() {
  const monday = shift(date, -((dayOf(date).getDay() + 6) % 7))
  const sunday = shift(monday, 6)
  const shortDate = {day: 'numeric', month: 'short'}
  const first = format(monday, monday.slice(0, 7) === sunday.slice(0, 7) ? {day: 'numeric'} : shortDate)
  const month = format(date, {day: 'numeric', month: 'long'}).split(' ')[1]
  return `<section class="calendar" aria-label="Выбор дня">
    <div class="date-leaf"><div class="leaf-head"><span>${date === today ? 'Сегодня, ' : ''}${format(date, {weekday: 'long'})}</span>${icon('calendar')}</div>
      <time datetime="${date}"><strong>${dayOf(date).getDate()}</strong>${month}</time></div>
    <div class="week"><div class="week-head"><h2>${first} — ${format(sunday, shortDate)}</h2>
      <div class="controls">${date !== today ? `<button class="today" data-date="${today}">Сегодня</button>` : ''}
        <button class="arrow" data-step="-7" aria-label="Предыдущая неделя">${icon('prev')}</button>
        <button class="arrow" data-step="7" aria-label="Следующая неделя">${icon('next')}</button></div></div>
      <div class="days">${Array.from({length: 7}, (_, i) => dayButton(shift(monday, i))).join('')}</div></div></section>`
}

function eventRow(e) {
  return `<li><button class="entry" data-event="${escape(e.id)}"><time>${escape(e.time)}</time>
    <i class="bar ${e.color === 'gray' ? 'gray' : e.color === 'light' ? 'light' : ''}"></i>
    <span><strong>${escape(e.title)}</strong><small>${escape(e.detail)}</small></span>${icon('next')}</button></li>`
}

function taskRow(t) {
  return `<li><button class="check" data-toggle="${escape(t.id)}" aria-pressed="${Boolean(t.done)}">
    <span class="box">${t.done ? icon('check') : ''}</span><span class="task-name">${escape(t.title)}</span>
    ${t.time ? `<time>${escape(t.time)}</time>` : ''}</button></li>`
}

function dayList(heading, count, rows, emptyText, action, label) {
  return `<section class="card"><div class="card-head"><h2>${heading}</h2><span class="count">${count}</span></div>
    ${rows.length ? `<ul class="entries">${rows.join('')}</ul>` : `<p class="empty">${emptyText}</p>`}
    <button class="list-add" data-action="${action}">${icon('plus')}${label}</button></section>`
}

function calendar() {
  const events = db.events.filter(e => e.date === date).sort((a, b) => a.time.localeCompare(b.time))
  const tasks = db.tasks.filter(t => t.date === date)
  const schedule = dayList('Расписание', events.length, events.map(eventRow), 'На этот день событий пока нет.', 'event', 'Добавить событие')
  const checklist = dayList('Задачи', `${tasks.filter(t => t.done).length} из ${tasks.length}`, tasks.map(taskRow),
    'На этот день задач пока нет.', 'task', 'Добавить задачу')
  return `${weekPicker()}<div class="columns">${schedule}${checklist}</div>`
}

function recordMetrics(records) {
  const total = (items) => items.reduce((sum, item) => sum + item.value, 0)
  if (section === 'finance') return [['Всего расходов', rub(total(records))], ['Операций', records.length]]
  if (section === 'health') return [
    ['Тренировки', total(records.filter(r => r.kind === 'workout')) + ' мин'],
    ['Питание', total(records.filter(r => r.kind === 'meal')) + ' ккал'],
  ]
  const categories = new Set(records.map(r => r.detail)).size
  return section === 'wardrobe' ? [['Вещей', records.length], ['Категорий', categories]] :
    [['Материалов', records.length], ['Тем', categories]]
}

function recordRow(r) {
  let amount = ''
  if (section === 'finance') amount = rub(r.value)
  if (section === 'health') amount = r.value + (r.kind === 'meal' ? ' ккал' : ' мин')
  return `<li><button class="record" data-record="${escape(r.id)}">
    <span class="record-symbol">${icon(modules[section].icon)}</span>
    <span class="record-copy"><strong>${escape(r.title)}</strong><small>${escape(r.detail)} · ${format(r.date, {day: 'numeric', month: 'short'})}</small></span>
    <span class="amount">${escape(amount)}</span>${icon('next')}</button></li>`
}

function collection() {
  const records = [...db[section]].sort((a, b) => b.date.localeCompare(a.date))
  const metrics = recordMetrics(records).map(([label, value]) =>
    `<div class="metric"><dt>${label}</dt><dd>${value}</dd></div>`).join('')
  return `<dl class="metrics">${metrics}</dl><section class="card"><div class="card-head"><h2>${modules[section].list}</h2></div>
    ${records.length ? `<ul class="entries">${records.map(recordRow).join('')}</ul>` : '<p class="empty">Записей пока нет.</p>'}</section>`
}

// Weekdays are resolved against the local clock, including today if it matches.
const weekdays = ['воскресенье', 'понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу']
const dayPattern = /(?:^|\s)(сегодня|завтра|послезавтра|(?:во?\s+)?(?:понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье))(?=\s|$)/i
const timePattern = /(?:^|\s)(?:в\s+([01]?\d|2[0-3])(?::([0-5]\d))?|([01]?\d|2[0-3]):([0-5]\d))(?=\s|$)/i

function parseDate(text, fallback) {
  const found = text.match(dayPattern)
  if (!found) return {text, date: fallback, note: section === 'planning' ? 'Подставлена дата выбранного дня.' : 'Подставлена сегодняшняя дата.'}
  const day = found[1].toLowerCase().replace(/^во?\s+/, '')
  const offsets = {сегодня: 0, завтра: 1, послезавтра: 2}
  const offset = offsets[day] ?? ((weekdays.indexOf(day) - dayOf(today).getDay() + 7) % 7)
  return {text: text.replace(found[0], ' ').trim(), date: shift(today, offset)}
}

function parsePlan(text, item, notes) {
  const time = text.match(timePattern)
  item.kind = time ? 'event' : 'task'
  item.time = time ? (time[1] || time[3]).padStart(2, '0') + ':' + (time[2] || time[4] || '00') : ''
  notes.push(time ? 'По времени предложен тип «Событие».' : 'Время не распознано. Предложен тип «Задача» без времени.')
  return time ? text.replace(time[0], ' ') : text
}

function parseAmount(text, item, notes) {
  const finance = section === 'finance'
  const pattern = finance ? /(?:^|\s)(\d+(?:[.,]\d{1,2})?)\s*(?:₽|руб\.?)?$/i :
    /(?:^|\s)(\d+)\s*(мин(?:ут[ыа]?)?|ккал)$/i
  const match = text.match(pattern)
  if (match) item.value = Number(match[1].replace(',', '.'))
  else notes.push(finance ? 'Укажите сумму расхода.' : 'Укажите длительность или калорийность.')
  if (!finance) {
    item.kind = match?.[2].toLowerCase() === 'ккал' ? 'meal' : 'workout'
    notes.push('Предложен тип «' + (item.kind === 'meal' ? 'Питание' : 'Тренировка') + '».')
  }
  return match ? text.replace(match[0], '') : text
}

function parsePhrase(phrase) {
  const parsed = parseDate(phrase, section === 'planning' ? date : today)
  const notes = parsed.note ? [parsed.note] : []
  const item = {date: parsed.date}
  let text = parsed.text
  if (section === 'planning') text = parsePlan(text, item, notes)
  else {
    if (section === 'finance' || section === 'health') text = parseAmount(text, item, notes)
    const [name, ...detail] = text.split(',')
    item.detail = detail.join(',').trim() || 'Без категории'
    if (!detail.length) notes.push(`${modules[section].detail} по умолчанию — «Без категории».`)
    text = name
  }
  item.title = text.trim().replace(/\s+/g, ' ')
  notes.push(item.title ? 'Остаток фразы перенесён в название.' : 'Введите название.')
  return {item, notes}
}

function openDialog(title, body, focus = '[data-action="close"]') {
  $('#dialog-content').innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${title}</h2>
    <button class="arrow" data-action="close" aria-label="Закрыть">${icon('close')}</button></div>${body}`
  if (!modal.open) modal.showModal()
  modal.querySelector(focus)?.focus()
}

function safeUrl(value) {
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) ? url.href : ''
  } catch { return '' }
}

function selectField(label, choices, value, locked = false) {
  const options = choices.map(([key, name]) => `<option value="${key}" ${key === value ? 'selected' : ''}>${name}</option>`)
  return `<label>${label}<select name="kind" ${locked ? 'disabled' : ''}>${options.join('')}</select></label>`
}

function dateField(value) {
  return `<label>Дата<input name="date" type="date" required value="${escape(value)}"></label>`
}

function planningFields(item) {
  const kind = item.kind || 'event'
  const select = selectField('Тип записи', [['event', 'Событие'], ['task', 'Задача']], kind, Boolean(item.id))
  return `${select}<div class="form-row">${dateField(item.date || date)}
    <label><span id="time-label">Время${kind === 'task' ? ' (необязательно)' : ''}</span>
    <input type="time" name="time" ${kind === 'event' ? 'required' : ''} value="${escape(item.time)}"></label></div>`
}

function valueLabel(kind) {
  if (section === 'finance') return 'Сумма, ₽'
  return kind === 'meal' ? 'Энергия, ккал' : 'Длительность, мин'
}

function recordFields(item) {
  const numeric = ['finance', 'health'].includes(section)
  const select = section === 'health' ? selectField('Тип записи',
    [['workout', 'Тренировка'], ['meal', 'Питание']], item.kind || 'workout') : ''
  const url = safeUrl(item.url)
  return `${select}<label>${modules[section].detail}<input name="detail" maxlength="120" required value="${escape(item.detail)}"></label>
    <div class="form-row">${dateField(item.date || today)}
    ${numeric ? `<label><span id="value-label">${valueLabel(item.kind)}</span>
      <input name="value" type="number" step="${section === 'finance' ? '0.01' : '1'}" min="${section === 'finance' ? '0.01' : '1'}"
      max="99999999" required value="${escape(item.value)}"></label>` : ''}</div>
    ${section === 'trends' ? `<label>Источник (необязательно)<input type="url" name="url" value="${escape(url)}" placeholder="https://"></label>
      ${url ? `<a class="source-link" href="${escape(url)}" target="_blank" rel="noopener noreferrer">Открыть источник ↗</a>` : ''}` : ''}`
}

function openDraft(item = {}, notes = [], phrase = '') {
  draftSource = phrase
  const explanation = notes.length ? `<div class="parse-note"><q>${escape(phrase)}</q>
    <p>${escape(notes.join(' '))}</p></div>` : ''
  const heading = section === 'planning' ? 'Черновик записи' : {
    finance: 'Черновик расхода', health: 'Черновик записи', wardrobe: 'Черновик вещи', trends: 'Черновик заметки',
  }[section]
  openDialog(heading, `<form id="draft" data-id="${escape(item.id)}">
    <p class="draft-status"><i></i>Изменения ещё не сохранены</p>${explanation}
    <label>Название<input name="title" required maxlength="180" value="${escape(item.title)}"></label>
    ${section === 'planning' ? planningFields(item) : recordFields(item)}
    <div class="actions"><button type="button" class="quiet" data-action="close">Отменить</button>
      <button type="submit" class="action">Сохранить</button></div></form>`, '[name="title"]')
}

function showGuide() {
  openDialog('О шаблоне', `<div class="dialog-body"><p>Graphite объединяет план на день, расходы, спорт и питание, гардероб и исследования.</p>
    <p>Введите фразу, откройте черновик и проверьте поля. «Сохранить» добавит запись в выбранный раздел.</p>
    <p class="subtle">Разбор работает по локальным правилам. Записи хранятся в этом браузере.</p>
    <button class="quiet" data-action="reset-review">Сбросить пример</button></div>`)
}

function confirmReset() {
  openDialog('Сбросить пример?', `<div class="dialog-body"><p>Все записи в этом прототипе будут заменены исходным примером на сегодня.</p>
    <div class="actions"><button class="quiet" data-action="close">Отменить</button>
    <button class="action" data-action="reset">Сбросить пример</button></div></div>`, '.actions .quiet')
}

function rememberDate(next) {
  date = next
  const url = new URL(location.href)
  if (date === today) url.searchParams.delete('day')
  else url.searchParams.set('day', date)
  history.replaceState(history.state, '', url)
}

function selectDate(next, focusSelector) {
  rememberDate(next)
  render()
  $(focusSelector)?.focus({preventScroll: true})
}

function clearToast() {
  clearTimeout(toastTimer)
  pendingUndo = undefined
  $('#message').textContent = ''
  $('#undo').hidden = true
}

function persist(message, undo) {
  clearToast()
  try { localStorage.setItem(storageKey, JSON.stringify(db)) }
  catch { message += ' · только в этой вкладке' }
  $('#message').textContent = message
  pendingUndo = undo
  $('#undo').hidden = !undo
  if (!undo) toastTimer = setTimeout(clearToast, 5000)
}

function resetSample() {
  Object.assign(db, sample())
  for (const key of Object.keys(phrases)) delete phrases[key]
  rememberDate(today)
  modal.close()
  render()
  persist('Пример восстановлен')
}

function reveal(selector) {
  const row = $(selector)
  if (!row) return
  row.focus({preventScroll: true})
  row.scrollIntoView({block: 'nearest'})
  row.classList.add('saved')
  setTimeout(() => row.classList.remove('saved'), 2400)
}

function collectRecord(form) {
  const fields = new FormData(form)
  const kind = form.elements.kind?.value
  const record = {id: form.dataset.id || crypto.randomUUID(), title: fields.get('title').trim(), date: fields.get('date')}
  if (section === 'planning') {
    record.time = fields.get('time')
    if (kind === 'task') record.done = false
    else Object.assign(record, {detail: 'Календарь', color: 'blue'})
    return kind === 'task' ? {record, list: db.tasks, attribute: 'toggle'} : {record, list: db.events, attribute: 'event'}
  }
  record.detail = fields.get('detail').trim()
  if (section === 'health') record.kind = kind
  if (fields.has('value')) record.value = Number(fields.get('value'))
  if (fields.has('url')) record.url = safeUrl(fields.get('url'))
  return {record, list: db[section], attribute: 'record'}
}

function validateDraft(form) {
  for (const name of ['title', 'detail']) {
    const input = form.elements[name]
    if (input && !input.value.trim()) input.value = ''
  }
  const url = form.elements.url
  if (url) url.setCustomValidity(url.value && !safeUrl(url.value) ? 'Укажите адрес HTTP или HTTPS' : '')
  return form.reportValidity()
}

function saveDraft(form) {
  if (!validateDraft(form)) return
  const {record, list, attribute} = collectRecord(form)
  const index = list.findIndex(item => item.id === record.id)
  const previous = list[index]
  if (previous) {
    if (attribute === 'event') Object.assign(record, {detail: previous.detail, color: previous.color})
    list[index] = record
  } else list.unshift(record)

  const priorDate = date
  const selector = `[data-${attribute}="${CSS.escape(record.id)}"]`
  if (section === 'planning') rememberDate(record.date)
  if (draftSource) delete phrases[section]
  modal.close()
  render()
  persist('Сохранено · ' + record.title, () => {
    const position = list.findIndex(item => item.id === record.id)
    if (previous) list[position] = previous
    else list.splice(position, 1)
    if (section === 'planning') rememberDate(priorDate)
    render()
    persist('Сохранение отменено')
    if (previous && $(selector)) reveal(selector)
    else $('#phrase').focus()
  })
  reveal(selector)
}

function toggleTask(id) {
  const item = db.tasks.find(t => t.id === id)
  item.done = !item.done
  render()
  persist(item.done ? 'Задача выполнена' : 'Задача снова в работе')
  $(`[data-toggle="${CSS.escape(id)}"]`).focus({preventScroll: true})
}

document.addEventListener('click', event => {
  const button = event.target.closest('button')
  if (!button) return
  const data = button.dataset
  if (button.id === 'guide') return showGuide()
  if (button.id === 'undo') return pendingUndo?.()
  if (data.date) return selectDate(data.date, '.day[aria-pressed=true]')
  if (data.step) return selectDate(shift(date, Number(data.step)), `[data-step="${data.step}"]`)
  if (data.toggle) return toggleTask(data.toggle)
  if (data.event) return openDraft({...db.events.find(e => e.id === data.event), kind: 'event'})
  if (data.record) return openDraft(db[section].find(r => r.id === data.record))
  if (data.example) {
    $('#phrase').value = data.example
    $('#phrase').dispatchEvent(new Event('input', {bubbles: true}))
    $('#phrase').focus()
    return
  }
  switch (data.action) {
    case 'close': return modal.close()
    case 'reset-review': return confirmReset()
    case 'reset': return resetSample()
    case 'event':
    case 'task': return openDraft({kind: data.action})
    case 'add': return openDraft()
  }
})

document.addEventListener('input', ({target}) => {
  if (target.id === 'phrase') {
    phrases[section] = target.value
    target.form.querySelector('[type=submit]').disabled = !target.value.trim()
  }
  if (target.name === 'url') target.setCustomValidity('')
})

document.addEventListener('change', ({target}) => {
  if (target.name !== 'kind') return
  if (section === 'health') {
    $('#value-label').textContent = valueLabel(target.value)
    target.form.elements.value.value = ''
  } else {
    const required = target.value === 'event'
    target.form.elements.time.required = required
    $('#time-label').textContent = required ? 'Время' : 'Время (необязательно)'
  }
})

document.addEventListener('submit', event => {
  event.preventDefault()
  if (event.target.id === 'draft') return saveDraft(event.target)
  const phrase = $('#phrase').value.trim()
  if (!phrase) return
  const {item, notes} = parsePhrase(phrase)
  openDraft(item, notes, phrase)
})

$('.skip').addEventListener('click', event => {
  event.preventDefault()
  $('#main').focus()
})

function normalizeRoute() {
  if (location.hash !== '#' + section) {
    const url = new URL(location.href)
    url.hash = section
    history.replaceState(history.state, '', url)
  }
}

window.addEventListener('hashchange', () => {
  section = route()
  date = calendarDateFromUrl()
  if (modal.open) modal.close()
  clearToast()
  normalizeRoute()
  renderNavigation()
  render()
  $('#main').scrollTop = 0
  $('.nav-link[aria-current]').focus({preventScroll: true})
})

normalizeRoute()
renderNavigation()
render()
