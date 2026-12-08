const modules = {
  planning: { name: 'Дела и календарь', short: 'Дела', title: 'План на день', icon: 'calendar', action: 'Добавить', unit: 'Событие' },
  finance: { name: 'Финансы', short: 'Финансы', title: 'Мои расходы', icon: 'wallet', action: 'Добавить расход', unit: 'Расход', list: 'Последние расходы', detail: 'Категория' },
  health: { name: 'Спорт и питание', short: 'Спорт', title: 'Тренировки', icon: 'activity', action: 'Записать', unit: 'Тренировка', list: 'Дневник тренировок', detail: 'Вид тренировки' },
  wardrobe: { name: 'Гардероб', short: 'Гардероб', title: 'Мой гардероб', icon: 'shirt', action: 'Добавить вещь', unit: 'Вещь', list: 'Мои вещи', detail: 'Категория' },
  trends: { name: 'Поиск трендов', short: 'Тренды', title: 'Исследования', icon: 'trend', action: 'Новая заметка', unit: 'Заметка', list: 'Сохранённые материалы', detail: 'Тема' },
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
const dayKey = date => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
const dayOf = key => new Date(key + 'T12:00:00')
const shift = (key, days) => { const date = dayOf(key); date.setDate(date.getDate() + days); return dayKey(date) }
const format = (key, options) => dayOf(key).toLocaleDateString('ru-RU', options)
const rub = n => new Intl.NumberFormat('ru-RU', {style: 'currency', currency: 'RUB', maximumFractionDigits: 2}).format(n)
const today = dayKey(new Date())
const storageKey = 'graphite.design.workspace.v1'

function sample() {
  return {
    events: [
      {id:'e1', date:today, time:'09:30', title:'Планирование недели', detail:'Работа', color:'blue'},
      {id:'e2', date:today, time:'13:00', title:'Обед с командой', detail:'Личное', color:'sand'},
      {id:'e3', date:today, time:'18:30', title:'Тренировка в зале', detail:'Спорт', color:'mint'},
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
      {id:'h1', date:today, title:'Утренняя пробежка', detail:'Бег', value:35},
      {id:'h2', date:shift(today,-2), title:'Силовая тренировка', detail:'Зал', value:50},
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
function load() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey))
    if (stored && ['events','tasks','finance','health','wardrobe','trends'].every(k => Array.isArray(stored[k]))) return stored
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
let quickText = ''
let section = route()
let timer
let opener
const nav = document.querySelector('#navigation')
const workspace = document.querySelector('#workspace')
const modal = document.querySelector('#modal')
function route() {
  const name = location.hash.slice(1)
  return Object.hasOwn(modules,name) ? name : 'planning'
}
function notify(message) {
  clearTimeout(timer)
  document.querySelector('#feedback').textContent = message
  timer = setTimeout(() => { document.querySelector('#feedback').textContent = '' }, 4000)
}
function persist(message) {
  try { localStorage.setItem(storageKey,JSON.stringify(db)); notify(message) }
  catch { notify(message + ' · доступно до закрытия вкладки') }
}
function render() {
  const mod = modules[section]
  document.title = mod.name + ' · Graphite'
  document.querySelector('#section-name').textContent = mod.name
  nav.innerHTML = Object.entries(modules).map(([id,m]) => `<a class="nav-link" href="#${id}" aria-label="${m.name}" ${section===id?'aria-current="page"':''}>${icon(m.icon)}<span class="nav-full">${m.name}</span><span class="nav-short">${m.short}</span></a>`).join('')
  workspace.innerHTML = `<div class="page-head"><h1>${mod.title}</h1><button class="action" data-action="add">${icon('plus')}${mod.action}</button></div>` + (section === 'planning' ? calendar() : collection())
}
function calendar() {
  const events = db.events.filter(e => e.date === date).sort((a,b) => a.time.localeCompare(b.time))
  const tasks = db.tasks.filter(t => t.date === date)
  const monday = shift(date, -((dayOf(date).getDay()+6)%7))
  const sunday = shift(monday,6)
  const month = {day:'numeric',month:'short'}
  const weekLabel = format(monday,monday.slice(0,7) === sunday.slice(0,7) ? {day:'numeric'} : month) + ' — ' + format(sunday,month)
  const days = Array.from({length:7},(_,i) => {
    const d = shift(monday,i)
    const occupied = db.events.some(e => e.date===d) || db.tasks.some(t => t.date===d)
    return `<button class="day ${occupied?'has-records':''}" data-date="${d}" aria-label="${format(d,{weekday:'long',day:'numeric',month:'long'})}${occupied?', есть записи':''}" aria-pressed="${d===date}" ${d===today?'aria-current="date"':''}><span>${format(d,{weekday:'short'})}</span><strong>${dayOf(d).getDate()}</strong><i></i></button>`
  }).join('')
  const agenda = events.map(e => `<li><button class="entry" data-event="${escape(e.id)}"><time>${escape(e.time)}</time><i class="bar ${e.color==='mint'?'mint':e.color==='sand'?'sand':''}"></i><span><strong>${escape(e.title)}</strong><small>${escape(e.detail || 'Календарь')}</small></span>${icon('next')}</button></li>`).join('')
  const list = tasks.map(t => `<li><button class="check" data-toggle="${escape(t.id)}" aria-pressed="${Boolean(t.done)}"><span class="box">${t.done?icon('check'):''}</span><span class="task-name">${escape(t.title)}</span></button></li>`).join('')
  return `
    <section class="calendar" aria-label="Выбор дня">
      <div class="date-leaf"><span class="day-name">${format(date,{weekday:'long'})}</span><time datetime="${date}"><strong>${String(dayOf(date).getDate()).padStart(2,'0')}</strong>${format(date,{day:'numeric',month:'long'}).split(' ').slice(1).join(' ')}</time></div>
      <div class="week"><div class="week-head"><h2>${weekLabel}</h2><div class="controls">${date!==today?'<button class="text-button" data-date="'+today+'">Сегодня</button>':''}<button class="arrow" data-date="${shift(date,-7)}" aria-label="Предыдущая неделя">${icon('prev')}</button><button class="arrow" data-date="${shift(date,7)}" aria-label="Следующая неделя">${icon('next')}</button></div></div><div class="days">${days}</div></div>
    </section>
    <div class="columns">
      <div class="stack">
        <section class="card"><div class="card-head"><h2>Расписание</h2><span class="count">${events.length} на день</span></div>
          ${agenda ? '<ol class="timeline">'+agenda+'</ol>' : '<p class="empty">На этот день событий пока нет.</p>'}
          <div class="card-footer"><button class="text-button" data-action="event">${icon('plus')}Добавить событие</button></div></section>
      </div>
      <aside class="stack"><form class="card compose" id="quick"><div class="card-head"><h2><label for="phrase">Быстрый ввод</label></h2>${icon('send')}</div>
        <textarea id="phrase" maxlength="180" placeholder="Завтра в 15:00 созвон с командой">${escape(quickText)}</textarea>
        <div class="row"><button class="text-button" type="button" data-action="example">Взять пример</button><button class="quiet" type="submit" ${quickText.trim()?'':'disabled'}>В черновик</button></div>
      </form>
        <section class="card"><div class="card-head"><h2>Задачи</h2><span class="count">${tasks.filter(t=>t.done).length} из ${tasks.length} готово</span></div>
          ${list?'<ul class="checks">'+list+'</ul>':'<p class="empty">Список на этот день пуст.</p>'}
          <div class="card-footer"><button class="text-button" data-action="task">${icon('plus')}Добавить задачу</button></div></section>
      </aside>
    </div>`
}
function collection() {
  const m = modules[section], records = [...db[section]].sort((a,b) => b.date.localeCompare(a.date))
  const total = records.reduce((sum,r) => sum+(Number(r.value)||0),0)
  const categories = new Set(records.map(r=>r.detail).filter(Boolean)).size
  const panels = {
    finance: [['Всего расходов',rub(total)],['Операций',records.length]],
    health: [['Время тренировок',total+' мин'],['Тренировок',records.length]],
    wardrobe: [['Вещей в гардеробе',records.length],['Категорий',categories]],
    trends: [['Материалов',records.length],['Тем',categories]],
  }
  const amounts = r => section==='finance'?rub(r.value):section==='health'?r.value+' мин':''
  const entries = records.map(r=>`<li><button class="record" data-record="${escape(r.id)}"><span class="record-symbol">${icon(m.icon)}</span><span class="record-copy"><strong>${escape(r.title)}</strong><small>${escape(r.detail)} · ${format(r.date,{day:'numeric',month:'short'})}</small></span><span class="amount">${escape(amounts(r))}</span>${icon('next')}</button></li>`).join('')
  return `<div class="metrics">${panels[section].map(([label,n])=>`<div class="metric"><small>${label}</small><strong>${n}</strong></div>`).join('')}</div>
    <section class="card"><div class="card-head"><h2>${m.list}</h2></div>${section==='wardrobe'?'<img class="photo" src="wardrobe.png" alt="Вещи и аксессуары нейтральных оттенков">':''}
    ${entries?'<ul class="entries">'+entries+'</ul>':'<p class="empty">Записей пока нет.</p>'}</section>`
}

function openDialog(title,body) {
  if (!modal.open) opener = document.activeElement
  document.querySelector('#dialog-content').innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${title}</h2><button class="arrow" data-action="close" aria-label="Закрыть">${icon('close')}</button></div>${body}`
  if (!modal.open) modal.showModal()
  ;(modal.querySelector('input:not([type=hidden]), select') || modal.querySelector('[data-action=close]')).focus()
}
const footer = (label='Сохранить') => '<div class="actions"><button type="button" class="quiet" data-action="close">Отмена</button><button class="action" type="submit">'+label+'</button></div>'
function openPlanning(kind='event', item={}, draft=false) {
  const title = draft ? 'Проверить черновик' : item.id ? 'Изменить событие' : kind==='task'?'Новая задача':'Новое событие'
  openDialog(title,`<form id="planning-form" data-id="${escape(item.id)}">
    <label>Название<input name="title" required maxlength="180" value="${escape(item.title)}"></label>
    <label>Тип записи<select name="kind" ${item.id?'disabled':''}><option value="event" ${kind==='event'?'selected':''}>Событие</option><option value="task" ${kind==='task'?'selected':''}>Задача</option></select></label>
    <div class="form-row"><label>Дата<input type="date" name="date" required value="${escape(item.date||date)}"></label><label id="time-field" ${kind==='task'?'hidden':''}>Время<input type="time" name="time" ${kind==='task'?'disabled':'required'} value="${escape(item.time||'10:00')}"></label></div>
    ${draft?'<p class="subtle">Проверьте дату и время перед сохранением.</p>':''}${footer()}</form>`)
}
function safeUrl(value) {
  try { const u = new URL(value); return ['https:','http:'].includes(u.protocol)?u.href:'' } catch { return '' }
}
function openRecord(item={}) {
  const m=modules[section]
  const numeric=section==='finance'||section==='health'
  const url=safeUrl(item.url)
  openDialog(item.id ? m.unit : m.action,`<form id="record-form" data-id="${escape(item.id)}">
    <label>Название<input name="title" required maxlength="150" value="${escape(item.title)}"></label>
    <label>${m.detail}<input name="detail" required maxlength="80" value="${escape(item.detail)}"></label>
    <div class="form-row"><label>Дата<input name="date" type="date" required value="${escape(item.date||today)}"></label>
    ${numeric?`<label>${section==='finance'?'Сумма, ₽':'Длительность, мин'}<input type="number" name="value" min="${section==='finance'?'0.01':'1'}" max="99999999" step="${section==='finance'?'0.01':'1'}" required value="${escape(item.value)}"></label>`:''}</div>
    ${section==='trends'?`<label>Ссылка на источник<input type="url" name="url" value="${escape(url)}" placeholder="https://"></label>${url?'<a href="'+escape(url)+'" target="_blank" rel="noopener noreferrer">Открыть источник ↗</a>':''}`:''}
    ${footer()}</form>`)
}
function showGuide() {
  openDialog('О шаблоне',`<div class="dialog-body"><p>Интерактивный макет личного ассистента. Все разделы используют примеры, записи сохраняются в этом браузере.</p><p class="subtle">Чтобы проверить основной сценарий, выберите день, добавьте запись и вернитесь к расписанию. Быстрый ввод разбирает пример локально.</p><a href="https://mobbin.com/flows/3cf4f9cb-56db-467c-8db6-121d0ae9b561?tab=screens" target="_blank" rel="noopener noreferrer">Референс сценария в Mobbin ↗</a></div>`)
}
function reviewQuick() {
  const text = quickText.trim()
  if (!text) return
  const time = text.match(/(?:^|\s)(?:в\s+)?([01]?\d|2[0-3]):([0-5]\d)(?=\s|$)/)
  const tomorrow = /(?:^|\s)завтра(?=\s|$)/i
  const when = tomorrow.test(text) ? shift(today,1) : date
  let title = time ? text.replace(time[0],' ') : text
  title = title.replace(tomorrow,' ').trim().replace(/\s+/g,' ') || text
  openPlanning(time?'event':'task',{title,date:when,time:time?time[1].padStart(2,'0')+':'+time[2]:undefined},true)
}
function restoreFocus(selector) { document.querySelector(selector)?.focus({preventScroll:true}) }
function rememberDate(next) {
  date=next
  const url=new URL(location.href)
  if (next===today) url.searchParams.delete('day')
  else url.searchParams.set('day',next)
  history.replaceState(history.state,'',url)
}
function selectDate(next, control) {
  rememberDate(next)
  render()
  if (control) restoreFocus(control)
}

document.querySelector('.skip').addEventListener('click', event => {
  event.preventDefault()
  document.querySelector('main').focus()
})
document.addEventListener('click', event => {
  const btn=event.target.closest('button')
  if (!btn) return
  const {action}=btn.dataset
  if (btn.id==='guide') return showGuide()
  if (action==='close') return modal.close()
  if (btn.dataset.date) return selectDate(btn.dataset.date, btn.classList.contains('arrow') ? '[aria-label="'+btn.getAttribute('aria-label')+'"]' : '.day[aria-pressed=true]')
  if (btn.dataset.toggle) {
    const task=db.tasks.find(t=>t.id===btn.dataset.toggle)
    task.done=!task.done
    persist(task.done?'Задача выполнена':'Задача снова открыта')
    render()
    return restoreFocus('[data-toggle="'+CSS.escape(task.id)+'"]')
  }
  if (btn.dataset.event) return openPlanning('event',db.events.find(e=>e.id===btn.dataset.event))
  if (btn.dataset.record) return openRecord(db[section].find(r=>r.id===btn.dataset.record))
  if (action==='add') return section==='planning'?openPlanning():openRecord()
  if (action==='event'||action==='task') return openPlanning(action)
  if (action==='example') {
    const input=document.querySelector('#phrase')
    input.value='Завтра в 15:00 созвон с командой'
    input.dispatchEvent(new Event('input',{bubbles:true}))
    input.focus()
  }
})
document.addEventListener('input',event=>{
  if (event.target.id==='phrase') {
    quickText=event.target.value
    event.target.form.querySelector('[type=submit]').disabled=!quickText.trim()
  }
  if (event.target.name==='kind') {
    const isTask=event.target.value==='task', time=event.target.form.elements.time
    time.disabled=isTask
    time.required=!isTask
    document.querySelector('#time-field').hidden=isTask
  }
})
document.addEventListener('submit',event=>{
  event.preventDefault()
  const form=event.target
  if (form.id==='quick') return reviewQuick()
  if (!['planning-form','record-form'].includes(form.id)) return
  const fields=new FormData(form), title=form.elements.title.value.trim()
  if (!title) { form.elements.title.value=''; form.elements.title.reportValidity(); return }
  const id=form.dataset.id || crypto.randomUUID()
  let target
  if (form.id==='planning-form') {
    const isTask=form.elements.kind.value==='task'
    const list=isTask?db.tasks:db.events
    const item=list.find(r=>r.id===id)
    const record={id,title,date:fields.get('date'),...(isTask?{done:false}:{time:fields.get('time'),detail:item?.detail||'Календарь',color:item?.color||'blue'})}
    if (item) Object.assign(item,record)
    else list.push(record)
    rememberDate(record.date)
    if (document.querySelector('#dialog-title').textContent==='Проверить черновик') quickText=''
    target=isTask?'[data-toggle="'+id+'"]':'[data-event="'+id+'"]'
  } else {
    const url=String(fields.get('url')||'')
    if(url && !safeUrl(url)) { const input=form.elements.url; input.setCustomValidity('Укажите адрес HTTP или HTTPS'); input.reportValidity(); input.setCustomValidity(''); return }
    const record={id,title,detail:fields.get('detail').trim(),date:fields.get('date')}
    if (fields.has('value')) record.value=Number(fields.get('value'))
    if (fields.has('url')) record.url=safeUrl(url)
    const item=db[section].find(r=>r.id===id)
    if(item) Object.assign(item,record)
    else db[section].unshift(record)
    target='[data-record="'+id+'"]'
  }
  persist('Сохранено · '+title)
  modal.close()
  render()
  restoreFocus(target)
  document.querySelector(target)?.scrollIntoView({block:'nearest'})
})
modal.addEventListener('close',()=>{ if (opener?.isConnected) opener.focus({preventScroll:true}) })
window.addEventListener('hashchange',()=>{
  section=route()
  date=calendarDateFromUrl()
  if(modal.open) modal.close()
  render()
  document.querySelector('main').scrollTo(0,0)
  restoreFocus('.nav-link[aria-current]')
})
render()
