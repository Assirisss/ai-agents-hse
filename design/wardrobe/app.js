// Кликабельный макет раздела «Гардероб» для Graphite. Данные синтетические, всё живёт в памяти страницы.
(function () {
  'use strict';

  // ---------- Данные ----------
  const CATS = {
    top: 'Верх',
    outer: 'Верхняя одежда',
    bottom: 'Низ',
    shoes: 'Обувь',
    bags: 'Сумки',
    acc: 'Аксессуары',
  };
  const CAT_ICON = { top: 'sweater', outer: 'coat', bottom: 'trousers', shoes: 'chelsea', bags: 'tote', acc: 'watch' };

  const ITEMS = [
    { id: 'coat', name: 'Пальто прямого кроя', brand: 'Massimo Dutti', cat: 'outer', type: 'coat', color: '#ad875a', colorName: 'Кэмел', season: 'Зима', price: 24990, wears: 31, last: 2 },
    { id: 'puffer', name: 'Пуховик', brand: 'Uniqlo', cat: 'outer', type: 'puffer', color: '#1f1f22', colorName: 'Чёрный', season: 'Зима', price: 12990, wears: 44, last: 1 },
    { id: 'blazer', name: 'Пиджак из шерсти', brand: 'COS', cat: 'top', type: 'blazer', color: '#2a3448', colorName: 'Тёмно-синий', season: 'Круглый год', price: 17990, wears: 6, last: 23 },
    { id: 'oxford', name: 'Рубашка оксфорд', brand: 'Uniqlo', cat: 'top', type: 'shirt', color: '#a9bfd6', colorName: 'Голубой', season: 'Круглый год', price: 3990, wears: 19, last: 6 },
    { id: 'merino', name: 'Свитер из мерино', brand: 'Arket', cat: 'top', type: 'sweater', color: '#4a4a4c', colorName: 'Графит', season: 'Зима', price: 6990, wears: 27, last: 4 },
    { id: 'knit', name: 'Джемпер крупной вязки', brand: 'Massimo Dutti', cat: 'top', type: 'sweater', color: '#d8cdb8', colorName: 'Овсяный', season: 'Зима', price: 8990, wears: 9, last: 12 },
    { id: 'tee', name: 'Футболка плотная', brand: 'Arket', cat: 'top', type: 'tee', color: '#eeebe4', colorName: 'Белый', season: 'Круглый год', price: 2490, wears: 38, last: 3 },
    { id: 'hoodie', name: 'Худи', brand: 'Nike', cat: 'top', type: 'hoodie', color: '#8d8c89', colorName: 'Серый меланж', season: 'Демисезон', price: 6490, wears: 22, last: 1 },
    { id: 'overshirt', name: 'Овершот', brand: 'Carhartt WIP', cat: 'top', type: 'overshirt', color: '#5c6141', colorName: 'Оливковый', season: 'Демисезон', price: 11990, wears: 14, last: 9 },
    { id: 'jeans', name: 'Джинсы прямые', brand: "Levi's 501", cat: 'bottom', type: 'jeans', color: '#33465e', colorName: 'Индиго', season: 'Круглый год', price: 8990, wears: 52, last: 1 },
    { id: 'trousers', name: 'Брюки из шерсти', brand: 'COS', cat: 'bottom', type: 'trousers', color: '#6b6a68', colorName: 'Серый', season: 'Круглый год', price: 7990, wears: 11, last: 15 },
    { id: 'chinos', name: 'Чиносы', brand: 'Uniqlo', cat: 'bottom', type: 'trousers', color: '#c5b394', colorName: 'Песочный', season: 'Демисезон', price: 3990, wears: 4, last: 41 },
    { id: 'chelsea', name: 'Челси', brand: 'Ecco', cat: 'shoes', type: 'chelsea', color: '#4a3326', colorName: 'Тёмно-коричневый', season: 'Зима', price: 15990, wears: 36, last: 2 },
    { id: 'sneakers', name: 'Кеды кожаные', brand: 'Common Projects', cat: 'shoes', type: 'sneaker', color: '#f1eee7', colorName: 'Белый', season: 'Демисезон', price: 32990, wears: 48, last: 5 },
    { id: 'loafers', name: 'Лоферы', brand: 'Massimo Dutti', cat: 'shoes', type: 'loafer', color: '#1c1a19', colorName: 'Чёрный', season: 'Круглый год', price: 11990, wears: 3, last: 64 },
    { id: 'tote', name: 'Сумка-тоут', brand: 'Arket', cat: 'bags', type: 'tote', color: '#1e1c1b', colorName: 'Чёрный', season: 'Круглый год', price: 7990, wears: 25, last: 4 },
    { id: 'watch', name: 'Часы', brand: 'Casio', cat: 'acc', type: 'watch', color: '#3b3a38', colorName: 'Сталь', season: 'Круглый год', price: 9990, wears: 60, last: 2 },
    { id: 'scarf', name: 'Шарф из шерсти', brand: 'Acne Studios', cat: 'acc', type: 'scarf', color: '#6e2a2d', colorName: 'Бордовый', season: 'Зима', price: 14990, wears: 12, last: 7 },
    { id: 'beanie', name: 'Шапка', brand: 'Arket', cat: 'acc', type: 'beanie', color: '#262628', colorName: 'Чёрный', season: 'Зима', price: 1990, wears: 33, last: 1 },
  ];

  const LOOKS = {
    defense: {
      name: 'Строго, но живо',
      vibe: 'Smart casual · держит весь день',
      items: [['coat', 'outer'], ['blazer', 'top'], ['oxford', 'layer'], ['trousers', 'bottom'], ['chelsea', 'shoes'], ['watch', 'acc']],
      reasons: [
        ['Событие', 'Защита в 14:00: пиджак без галстука выглядит собранно, но не официально'],
        ['Погода', '−3°, снег с 17:00: пальто и челси на рифлёной подошве вместо лоферов'],
        ['Ротация', 'Пиджак лежит 23 дня — пора вернуть его в оборот'],
      ],
      fits: ['Можно без пиджака: рубашка + пальто', 'Главное событие дня — образ под него', 'Пиджак снимешь — останется рубашка'],
      worn: 4,
      tags: ['Учёба', 'Выступление'],
    },
    soft: {
      name: 'Мягкий smart',
      vibe: 'Тёплый слой вместо пиджака',
      items: [['coat', 'outer'], ['merino', 'top'], ['oxford', 'layer'], ['trousers', 'bottom'], ['chelsea', 'shoes'], ['scarf', 'acc2'], ['watch', 'acc']],
      reasons: [
        ['Событие', 'Воротник рубашки над свитером читается аккуратно на защите'],
        ['Погода', 'Мерино + шарф — комфортно на улице и в аудитории'],
        ['Стиль', 'Графит, голубой и кэмел — спокойная тройка цветов'],
      ],
      fits: ['Удобно сидеть 1,5 часа', 'Собранно, но мягче пиджака', 'Шарф снимешь — останется свитер'],
      worn: 7,
      tags: ['Учёба', 'Город'],
    },
    warm: {
      name: 'Если будет метель',
      vibe: 'Максимально тепло, без потери вида',
      items: [['puffer', 'outer'], ['merino', 'top'], ['trousers', 'bottom'], ['chelsea', 'shoes'], ['beanie', 'acc'], ['tote', 'bag']],
      reasons: [
        ['Погода', 'Запасной вариант на случай усиления снега вечером'],
        ['Событие', 'Брюки и свитер остаются уместными на защите'],
        ['Удобство', 'В тоут поместятся ноутбук и распечатки'],
      ],
      fits: ['Тепло по дороге', 'Сдержанно, без пиджака', 'Практично для вечера'],
      worn: 12,
      tags: ['Холод'],
    },
    campus: {
      name: 'Обычный учебный день',
      vibe: 'Casual · удобно и тепло',
      items: [['puffer', 'outer'], ['hoodie', 'top'], ['jeans', 'bottom'], ['sneakers', 'shoes'], ['beanie', 'acc']],
      reasons: [['Событие', 'Пары и библиотека — главное удобство'], ['Погода', 'Пуховик и шапка для мороза']],
      fits: [],
      worn: 18,
      tags: ['Учёба', 'Casual'],
    },
    dinner: {
      name: 'Ужин с командой',
      vibe: 'Расслабленно, но не спортивно',
      items: [['overshirt', 'top'], ['tee', 'layer'], ['jeans', 'bottom'], ['chelsea', 'shoes'], ['scarf', 'acc']],
      reasons: [['Событие', 'Неформальная встреча — овершот поверх футболки'], ['Цвет', 'Олива с индиго и бордовым шарфом']],
      fits: [],
      worn: 9,
      tags: ['Вечер', 'Друзья'],
    },
    weekend: {
      name: 'Выходной в городе',
      vibe: 'Светлая база, много воздуха',
      items: [['knit', 'top'], ['chinos', 'bottom'], ['sneakers', 'shoes'], ['tote', 'bag'], ['watch', 'acc']],
      reasons: [['Ротация', 'Чиносы не надевал 41 день'], ['Стиль', 'Овсяный и песочный — тон в тон']],
      fits: [],
      worn: 3,
      tags: ['Выходные'],
    },
  };

  const WEEK = [
    { wd: 'Пн', d: 7, weather: { t: -5, text: 'Ясно' }, events: [], looks: ['campus'], worn: 'campus' },
    {
      wd: 'Вт', d: 8, today: true,
      weather: { t: -3, text: 'Снег с 17:00 · ветер 6 м/с', advice: 'Пальто и челси. Замшу оставь дома.' },
      events: [
        { time: '10:00', title: 'Пара «LLM-агенты»', place: 'Покровский б-р, 11' },
        { time: '14:00', title: 'Защита финального проекта', place: 'Ауд. R404', key: true },
        { time: '19:30', title: 'Ужин с командой', place: 'Патриаршие' },
      ],
      looks: ['defense', 'soft', 'warm'],
    },
    { wd: 'Ср', d: 9, weather: { t: -6, text: 'Ясно, мороз' }, events: [{ time: '11:00', title: 'Спортзал', place: 'World Class' }], looks: ['campus', 'warm'] },
    { wd: 'Чт', d: 10, weather: { t: -2, text: 'Облачно' }, events: [{ time: '19:00', title: 'Ужин в «Грузинке»', place: 'Маросейка' }], looks: ['dinner', 'soft'], planned: 'dinner' },
    { wd: 'Пт', d: 11, weather: { t: 0, text: 'Мокрый снег' }, events: [{ time: '12:00', title: 'Семинар', place: 'Ауд. S301' }], looks: ['soft', 'campus'] },
    { wd: 'Сб', d: 12, weather: { t: -1, text: 'Облачно' }, events: [], looks: ['weekend', 'dinner'] },
    { wd: 'Вс', d: 13, weather: { t: -4, text: 'Снег' }, events: [], looks: ['weekend', 'campus'] },
  ];

  const WISH = [
    { id: 'w1', name: 'Кашемировый свитер', shop: 'Arket', type: 'sweater', color: '#20283a', price: 14990, prio: 'Высокий', combos: 11, looks: 4, note: 'Закрывает пробел: нет тёмного тёплого верха под пиджак' },
    { id: 'w2', name: 'Замшевые лоферы', shop: 'Massimo Dutti', type: 'loafer', color: '#8a6a4c', price: 12990, prio: 'Средний', combos: 7, looks: 3, note: 'Тёплая альтернатива чёрным лоферам к чиносам' },
    { id: 'w3', name: 'Водолазка', shop: 'COS', type: 'turtleneck', color: '#1b1b1d', price: 5990, prio: 'Низкий', combos: 9, looks: 5, note: 'Под пиджак вместо рубашки — по трендам зимы 2026' },
  ];

  // Реальный гардероб из SecondBrain: подключается локально файлами real/*.js (папка в .gitignore).
  const REAL = window.REAL_WARDROBE;
  let TRENDS_HTML = '<p>Этой зимой в мужском гардеробе: <b>водолазка под пиджак</b>, широкие шерстяные брюки и <b>замша</b> в обуви и аксессуарах.</p><p>У тебя уже есть брюки из шерсти. Водолазку я добавил в «Хочу купить».</p><div class="sources"><a>Vogue Business · 2 дек</a><a>GQ · 28 ноя</a><a>Highsnobiety · 21 ноя</a></div>';
  if (REAL && REAL.items && REAL.looks) {
    ITEMS.splice(0, ITEMS.length, ...REAL.items);
    Object.keys(LOOKS).forEach((k) => delete LOOKS[k]);
    Object.assign(LOOKS, REAL.looks);
    if (REAL.wish) WISH.splice(0, WISH.length, ...REAL.wish);
    if (REAL.week) WEEK[1].weather.advice = REAL.week.advice;
    if (REAL.trends) TRENDS_HTML = REAL.trends;
  }

  // ---------- Состояние ----------
  const S = {
    tab: 'today',
    day: 1,
    variant: 0,
    worn: {},
    liked: new Set(),
    cat: 'all',
    q: '',
    sort: 'recent',
    seg: 'items',
    newIds: new Set(),
    stylist: [],
    add: null,
    editor: null,
  };

  const byId = (id) => ITEMS.find((i) => i.id === id);
  const rub = (n) => n.toLocaleString('ru-RU').replace(/,/g, ' ') + ' ₽';
  const plural = (n, a, b, c) => {
    const m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return a;
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return b;
    return c;
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const svgOf = (it) => (it.img ? `<img class="garment" src="${it.img}" alt="">` : garmentSVG(it.type, it.color, it.sole));
  const cpw = (it) => Math.round(it.price / Math.max(it.wears, 1));
  const tempStr = (t) => (t > 0 ? '+' + t : t < 0 ? '−' + Math.abs(t) : '0') + '°';

  // Слоты коллажа на квадратной доске (проценты от стороны).
  const SLOTS = {
    outer: { x: 2, y: 2, w: 36, z: 2 },
    top: { x: 30, y: 2, w: 31, z: 3 },
    layer: { x: 58, y: 6, w: 25, z: 1 },
    bottom: { x: 31, y: 36, w: 30, z: 2 },
    shoes: { x: 60, y: 60, w: 32, z: 4 },
    acc: { x: 6, y: 64, w: 20, z: 4 },
    acc2: { x: 8, y: 44, w: 16, z: 3 },
    bag: { x: 64, y: 34, w: 24, z: 3 },
  };
  // Компактная раскладка: в образе только одежда (без обуви, сумок и аксессуаров), вещи крупнее и внахлёст.
  const SLOTS_COMPACT = {
    outer: { x: 3, y: 5, w: 47, z: 2 },
    top: { x: 45, y: 2, w: 45, z: 3 },
    layer: { x: 58, y: 8, w: 32, z: 1 },
    bottom: { x: 27, y: 42, w: 44, z: 4 },
  };
  const slotFor = (role, hasOuter, compact) => {
    const set = compact ? SLOTS_COMPACT : SLOTS;
    return !hasOuter && role === 'top' ? set.outer : set[role] || SLOTS.acc;
  };

  function board(look, cls = '') {
    const hasOuter = look.items.some(([, r]) => r === 'outer');
    const compact = look.items.every(([, r]) => r in SLOTS_COMPACT);
    const pieces = look.items
      .map(([id, role], i) => {
        const it = byId(id);
        if (!it) return '';
        const s = slotFor(role, hasOuter, compact);
        return `<div class="piece" style="left:${s.x}%;top:${s.y}%;width:${s.w}%;z-index:${s.z};--i:${i}">${svgOf(it)}</div>`;
      })
      .join('');
    return `<div class="board ${cls}">${pieces}</div>`;
  }

  // ---------- Сегодня ----------
  function renderToday() {
    const day = WEEK[S.day];
    const lookId = day.looks[S.variant % day.looks.length];
    const look = LOOKS[lookId];
    const wornHere = S.worn[S.day] === lookId || day.worn === lookId;
    const total = day.looks.length;

    const week = WEEK.map((d, i) => {
      const suggested = i === S.day ? d.looks[S.variant % d.looks.length] : null;
      const lid = S.worn[i] || d.worn || d.planned || suggested;
      const status = S.worn[i] || d.worn ? 'worn' : d.planned ? 'planned' : suggested ? 'suggested' : '';
      const temp = tempStr(d.weather.t);
      return `<button class="wk ${i === S.day ? 'is-sel' : ''} ${d.today ? 'is-today' : ''}" data-action="pick-day" data-i="${i}">
        <span class="wk-thumb ${status === 'suggested' ? 'is-ghost' : ''}">${lid ? board(LOOKS[lid], 'board--mini') : '<span class="wk-plus">+</span>'}</span>
        <span class="wk-txt">
          <span class="wk-top"><span class="wk-wd">${d.wd}</span><span class="wk-d">${d.d}</span></span>
          <span class="wk-st">${status === 'worn' ? '✓ надето' : status === 'planned' ? 'в планах' : status === 'suggested' ? 'выбираем' : temp}</span>
        </span>
      </button>`;
    }).join('');

    const events = day.events.length
      ? day.events.map((e, i) => `
        <li class="ev ${e.key ? 'is-key' : ''}" style="--i:${i}">
          <span class="ev-time mono">${e.time}</span>
          <div class="ev-body">
            <div class="ev-title">${e.title}${e.key ? '<span class="ev-key">главное</span>' : ''}</div>
            <div class="ev-place">${e.place}</div>
            ${look.fits[i] ? `<div class="ev-fit"><span>✓</span>${look.fits[i]}</div>` : ''}
          </div>
        </li>`).join('')
      : `<li class="ev ev-empty">Событий нет — свободный день. Подберу образ под погоду и настроение.</li>`;

    const forgotten = [...ITEMS].filter((i) => i.last >= 20).sort((a, b) => b.last - a.last).slice(0, 4);

    return `
    <div class="today fade">
      <div class="today-head">
        <div>
          <span class="kicker">${day.today ? 'Вторник, 8 декабря' : `${day.wd}, ${day.d} декабря`}</span>
          <h2 class="display display--xl">${day.today ? 'Доброе утро.<br><em>Сегодня защита.</em>' : 'Планируем день'}</h2>
        </div>
        <div class="weather">
          <svg viewBox="0 0 48 48" class="weather-ico"><path d="M24 6v36M8.4 15l31.2 18M8.4 33l31.2-18"/><path d="M20 8l4 4 4-4M20 40l4-4 4 4"/></svg>
          <div>
            <div class="weather-t">${tempStr(day.weather.t)}</div>
            <div class="weather-x">${day.weather.text}</div>
          </div>
          ${day.weather.advice ? `<div class="weather-adv">${day.weather.advice}</div>` : ''}
        </div>
      </div>

      <div class="week">${week}</div>

      <div class="today-grid">
        <section class="hero">
          <div class="stage stage--hero">
            ${board(look, 'board--hero')}
            <div class="hero-badge"><span class="spark">✦</span> Подобрал стилист · вариант ${(S.variant % total) + 1} из ${total}</div>
            <div class="hero-nav">
              <button class="icon-btn" data-action="variant" data-d="-1" aria-label="Предыдущий вариант">←</button>
              <button class="icon-btn" data-action="variant" data-d="1" aria-label="Следующий вариант">→</button>
            </div>
          </div>
          <div class="hero-cap">
            <h3 class="display">${look.name}</h3>
            <p>${look.vibe} · ${look.items.length} ${plural(look.items.length, 'вещь', 'вещи', 'вещей')} из твоего шкафа</p>
          </div>
          <div class="hero-actions">
            <button class="btn btn-primary ${wornHere ? 'is-done' : ''}" data-action="wear" data-look="${lookId}">
              ${wornHere ? '✓ Надето сегодня' : 'Надену это'}
            </button>
            <button class="btn btn-ghost" data-action="variant" data-d="1">Другой вариант</button>
            <button class="btn btn-ghost" data-action="edit-look" data-look="${lookId}">Изменить</button>
            <span class="grow"></span>
            <button class="icon-btn ${S.liked.has(lookId) ? 'is-liked' : ''}" data-action="like" data-look="${lookId}" aria-label="Нравится">♥</button>
            <button class="icon-btn" data-action="dislike" aria-label="Не моё">✕</button>
          </div>
        </section>

        <aside class="day">
          <div class="panel">
            <div class="panel-h"><span class="kicker">Твой день · из календаря</span><span class="mono faint">${day.events.length} ${plural(day.events.length, 'событие', 'события', 'событий')}</span></div>
            <ol class="events">${events}</ol>
          </div>
          <div class="panel">
            <div class="panel-h"><span class="kicker">Почему этот образ</span></div>
            <ul class="reasons">
              ${look.reasons.map(([k, t]) => `<li><span class="reason-k">${k}</span><span>${t}</span></li>`).join('')}
            </ul>
          </div>
          ${ITEMS.some((i) => i.cat === 'shoes') ? '' : `<div class="panel panel--nudge">
            <div class="nudge-bar"><span style="width:${Math.round((new Set(ITEMS.map((i) => i.cat)).size / 6) * 100)}%"></span></div>
            <div><b>В образах не хватает обуви</b><br><span class="faint">Сфотографируй 2–3 пары, и подборки станут полными. Сейчас заполнено ${new Set(ITEMS.map((i) => i.cat)).size} из 6 категорий.</span></div>
            <button class="btn btn-ghost btn-sm" data-action="open-add">Добавить</button>
          </div>`}
          <div class="panel">
            <div class="panel-h"><span class="kicker">Давно не носил</span><button class="link" data-action="ask" data-q="Собери образ из вещей, которые я давно не носил">Собрать из них →</button></div>
            <div class="forgot">
              ${forgotten.map((it) => `<button class="forgot-it" data-action="open-item" data-id="${it.id}"><span class="studio studio--sm">${svgOf(it)}</span><span class="mono">${it.last} дн.</span></button>`).join('')}
            </div>
          </div>
        </aside>
      </div>
    </div>`;
  }

  // ---------- Вещи ----------
  function renderCloset() {
    const segs = [
      ['items', 'Мои вещи', ITEMS.length],
      ['wish', 'Хочу купить', WISH.length],
      ['stats', 'Аналитика', ''],
    ];
    const seg = `<div class="seg">${segs.map(([k, l, n]) => `<button class="${S.seg === k ? 'is-on' : ''}" data-action="seg" data-seg="${k}">${l}${n !== '' ? `<span class="mono">${n}</span>` : ''}</button>`).join('')}</div>`;

    let body = '';
    if (S.seg === 'items') body = renderItems();
    if (S.seg === 'wish') body = renderWish();
    if (S.seg === 'stats') body = renderStats();
    return `<div class="closet fade"><div class="closet-bar">${seg}${S.seg === 'items' ? `
      <label class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>
        <input id="q" placeholder="Поиск: «синий», «зима», «COS»…" value="${esc(S.q)}"></label>
      <select class="select" data-action="sort">
        <option value="recent" ${S.sort === 'recent' ? 'selected' : ''}>Сначала новые</option>
        <option value="most" ${S.sort === 'most' ? 'selected' : ''}>Чаще ношу</option>
        <option value="least" ${S.sort === 'least' ? 'selected' : ''}>Давно не носил</option>
        <option value="cpw" ${S.sort === 'cpw' ? 'selected' : ''}>Цена за выход</option>
      </select>` : ''}</div>${body}</div>`;
  }

  function filteredItems() {
    const q = S.q.trim().toLowerCase();
    let list = ITEMS.filter((it) => (S.cat === 'all' || it.cat === S.cat) &&
      (!q || [it.name, it.brand, it.colorName, it.season, CATS[it.cat]].join(' ').toLowerCase().includes(q)));
    const sorters = {
      recent: () => 0,
      most: (a, b) => b.wears - a.wears,
      least: (a, b) => b.last - a.last,
      cpw: (a, b) => cpw(b) - cpw(a),
    };
    list = [...list].sort(sorters[S.sort]);
    if (S.sort === 'recent') list.sort((a, b) => (S.newIds.has(b.id) ? 1 : 0) - (S.newIds.has(a.id) ? 1 : 0));
    return list;
  }

  function renderItems() {
    const counts = Object.keys(CATS).map((k) => [k, ITEMS.filter((i) => i.cat === k).length]);
    const chips = `<div class="cats">
      <button class="cat ${S.cat === 'all' ? 'is-on' : ''}" data-action="cat" data-cat="all"><span class="cat-ico cat-all">${ITEMS.length}</span>Все</button>
      ${counts.map(([k, n]) => `<button class="cat ${S.cat === k ? 'is-on' : ''}" data-action="cat" data-cat="${k}"><span class="cat-ico">${garmentSVG(CAT_ICON[k], '#8f877b')}</span>${CATS[k]}<span class="mono faint">${n}</span></button>`).join('')}
    </div>`;
    const list = filteredItems();
    const grid = list.length
      ? `<div class="grid">${list.map((it, i) => tile(it, i)).join('')}</div>`
      : `<div class="empty"><div class="display">Ничего не нашлось</div><p>Попробуй другое слово или сбрось категорию.</p><button class="btn btn-ghost" data-action="reset-filters">Сбросить фильтры</button></div>`;
    return chips + grid;
  }

  function tile(it, i) {
    return `<article class="tile ${S.newIds.has(it.id) ? 'is-new' : ''}" style="--i:${i}">
      <button class="tile-hit" data-action="open-item" data-id="${it.id}" aria-label="${esc(it.name)}"></button>
      <div class="studio">${svgOf(it)}</div>
      ${S.newIds.has(it.id) ? '<span class="badge">Новое</span>' : it.last >= 30 ? `<span class="badge badge--quiet">${it.last} дн. в шкафу</span>` : ''}
      <div class="tile-quick">
        <button data-action="item-look" data-id="${it.id}">✦ Образ с этим</button>
      </div>
      <div class="tile-meta">
        <div><div class="tile-name">${esc(it.name)}</div><div class="tile-brand">${esc(it.brand || 'Бренд не указан')}</div></div>
        <span class="swatch" style="background:${it.color}" title="${esc(it.colorName)}"></span>
      </div>
      <div class="tile-stats mono"><span>${it.wears} ${plural(it.wears, 'выход', 'выхода', 'выходов')}</span><span>${it.price ? rub(cpw(it)) + ' / выход' : '—'}</span></div>
    </article>`;
  }

  function renderWish() {
    const total = WISH.reduce((s, w) => s + w.price, 0);
    return `<div class="wish-head">
        <div><span class="kicker">Список желаний</span><div class="display display--md">${rub(total)} <span class="faint">на ${WISH.length} ${plural(WISH.length, 'вещь', 'вещи', 'вещей')}</span></div></div>
        <button class="btn btn-ghost" data-action="ask" data-q="Чего не хватает в моём гардеробе?">✦ Что ещё стоит купить?</button>
      </div>
      <div class="wish">${WISH.map((w, i) => `
        <article class="wish-card" style="--i:${i}">
          <div class="studio studio--wide">${garmentSVG(w.type, w.color)}</div>
          <div class="wish-body">
            <div class="wish-top"><span class="prio prio--${w.prio === 'Высокий' ? 'hi' : w.prio === 'Средний' ? 'mid' : 'lo'}">${w.prio}</span><span class="mono">${w.shop}</span></div>
            <div class="wish-name display">${w.name}</div>
            <div class="wish-price">${rub(w.price)}</div>
            <div class="wish-fit"><span class="spark">✦</span><div><b>Сочетается с ${w.combos} вещами · +${w.looks} новых образа</b><br>${w.note}</div></div>
            <div class="wish-actions"><button class="btn btn-ghost btn-sm" data-action="bought" data-id="${w.id}">Куплено → в гардероб</button><button class="btn btn-text btn-sm" data-action="ask" data-q="С чем носить: ${w.name.toLowerCase()}?">Показать образы</button></div>
          </div>
        </article>`).join('')}</div>`;
  }

  function renderStats() {
    const active = ITEMS.filter((i) => i.last <= 30).length;
    const pct = Math.round((active / ITEMS.length) * 100);
    const value = ITEMS.reduce((s, i) => s + i.price, 0);
    const avgCpw = Math.round(ITEMS.reduce((s, i) => s + cpw(i), 0) / ITEMS.length);
    const most = [...ITEMS].sort((a, b) => b.wears - a.wears).slice(0, 5);
    const least = [...ITEMS].sort((a, b) => b.last - a.last).slice(0, 5);
    const byCat = Object.keys(CATS).map((k) => [CATS[k], ITEMS.filter((i) => i.cat === k).length]);
    const maxCat = Math.max(...byCat.map(([, n]) => n));
    const R = 54, C = 2 * Math.PI * R;
    const row = (list, f) => list.map((it) => `<button class="mini-it" data-action="open-item" data-id="${it.id}"><span class="studio studio--sm">${svgOf(it)}</span><span class="mini-name">${esc(it.name)}</span><span class="mono">${f(it)}</span></button>`).join('');
    return `<div class="stats fade">
      <div class="stat stat--ring">
        <svg viewBox="0 0 140 140" class="ring"><circle cx="70" cy="70" r="${R}" class="ring-bg"/><circle cx="70" cy="70" r="${R}" class="ring-fg" stroke-dasharray="${(C * pct) / 100} ${C}"/></svg>
        <div class="ring-num"><span class="display">${pct}%</span><span class="mono">в носке</span></div>
        <p>${active} из ${ITEMS.length} вещей ты надевал за последние 30 дней. Остальные — кандидаты в образы или на продажу.</p>
      </div>
      <div class="stat"><span class="kicker">Стоимость гардероба</span><div class="display display--lg">${rub(value)}</div><p class="faint">По ценам, которые ты указал</p></div>
      <div class="stat"><span class="kicker">Средняя цена за выход</span><div class="display display--lg">${rub(avgCpw)}</div><p class="faint">Чем чаще носишь, тем дешевле вещь</p></div>
      <div class="stat stat--wide"><div class="panel-h"><span class="kicker">Любимые</span></div><div class="mini-row">${row(most, (it) => `${it.wears}×`)}</div></div>
      <div class="stat stat--wide"><div class="panel-h"><span class="kicker">Забытые</span><button class="link" data-action="ask" data-q="Собери образ из вещей, которые я давно не носил">Вернуть в оборот →</button></div><div class="mini-row">${row(least, (it) => `${it.last} дн.`)}</div></div>
      <div class="stat stat--wide"><div class="panel-h"><span class="kicker">Состав гардероба</span></div>
        <div class="bars">${byCat.map(([l, n]) => `<div class="bar"><span>${l}</span><span class="bar-track"><span style="width:${(n / maxCat) * 100}%"></span></span><span class="mono">${n}</span></div>`).join('')}</div>
      </div>
    </div>`;
  }

  // ---------- Образы ----------
  function renderLooks() {
    const planner = WEEK.map((d, i) => {
      const lid = S.worn[i] || d.worn || d.planned;
      return `<div class="plan ${d.today ? 'is-today' : ''}">
        <div class="plan-h"><span>${d.wd}</span><span class="mono">${d.d}</span></div>
        ${lid ? `<button class="plan-look" data-action="edit-look" data-look="${lid}">${board(LOOKS[lid], 'board--mini')}<span class="plan-name">${LOOKS[lid].name}</span></button>`
          : `<button class="plan-empty" data-action="plan-day" data-i="${i}"><span>+</span>Запланировать</button>`}
      </div>`;
    }).join('');
    const cards = Object.entries(LOOKS).map(([id, l], i) => `
      <article class="look" style="--i:${i}">
        <button class="look-hit" data-action="edit-look" data-look="${id}" aria-label="${esc(l.name)}"></button>
        <div class="stage">${board(l)}</div>
        <div class="look-meta">
          <div class="look-name display">${esc(l.name)}</div>
          <div class="look-sub"><span>${l.items.length} ${plural(l.items.length, 'вещь', 'вещи', 'вещей')}</span><span>·</span><span>надет ${l.worn} ${plural(l.worn, 'раз', 'раза', 'раз')}</span></div>
          <div class="tags">${l.tags.map((t) => `<span>${t}</span>`).join('')}</div>
        </div>
      </article>`).join('');
    return `<div class="looks fade">
      <div class="section-h"><div><span class="kicker">Неделя 7–13 декабря</span><h2 class="display display--md">Планер</h2></div>
        <button class="btn btn-ghost" data-action="ask" data-q="Распланируй образы на неделю по моему календарю">✦ Распланировать неделю</button></div>
      <div class="planner">${planner}</div>
      <div class="section-h"><div><span class="kicker">${Object.keys(LOOKS).length} сохранённых</span><h2 class="display display--md">Мои образы</h2></div>
        <button class="btn btn-primary" data-action="new-look">Собрать образ</button></div>
      <div class="looks-grid">${cards}</div>
    </div>`;
  }

  // ---------- Карточка вещи ----------
  function openItem(id) {
    const it = byId(id);
    if (!it) return;
    const inLooks = Object.entries(LOOKS).filter(([, l]) => l.items.some(([i]) => i === id));
    const sheet = document.getElementById('sheet');
    sheet.innerHTML = `
      <div class="sheet-top"><span class="kicker">${CATS[it.cat] || 'Без категории'}</span><button class="icon-btn" data-action="close-overlays" aria-label="Закрыть">✕</button></div>
      <div class="studio studio--xl">${svgOf(it)}</div>
      <h2 class="display display--md">${esc(it.name)}</h2>
      <div class="sheet-brand">${esc(it.brand || 'Бренд не указан')}</div>
      <div class="chips"><span><i class="swatch" style="background:${it.color}"></i>${esc(it.colorName)}</span><span>${esc(it.season)}</span>${it.price ? `<span>${rub(it.price)}</span>` : ''}</div>
      <div class="kpis">
        <div><div class="display">${it.wears}</div><span>${plural(it.wears, 'выход', 'выхода', 'выходов')}</span></div>
        <div><div class="display">${it.price ? rub(cpw(it)) : '—'}</div><span>цена за выход</span></div>
        <div><div class="display">${it.last === 0 ? 'сегодня' : `${it.last} дн.`}</div><span>назад надевал</span></div>
      </div>
      <div class="panel-h"><span class="kicker">В образах · ${inLooks.length}</span></div>
      <div class="sheet-looks">${inLooks.length ? inLooks.map(([lid, l]) => `<button class="sheet-look" data-action="edit-look" data-look="${lid}"><div class="stage">${board(l, 'board--mini')}</div><span>${esc(l.name)}</span></button>`).join('') : '<p class="faint">Пока ни в одном образе.</p>'}</div>
      <div class="sheet-actions">
        <button class="btn btn-primary" data-action="item-look" data-id="${it.id}">✦ Собрать образ с этой вещью</button>
        <button class="btn btn-ghost" data-action="toast" data-t="Редактирование карточки появится в приложении">Изменить</button>
      </div>`;
    openLayer('sheet');
  }

  // ---------- Слои ----------
  function openLayer(name) {
    closeLayers(name === 'stylist' ? ['sheet'] : ['stylist']);
    document.getElementById(name).classList.add('is-open');
    document.getElementById(name).setAttribute('aria-hidden', 'false');
    document.getElementById('scrim').classList.add('is-on');
  }
  function closeLayers(which = ['sheet', 'stylist', 'modal']) {
    which.forEach((n) => {
      const el = document.getElementById(n);
      el.classList.remove('is-open');
      el.setAttribute('aria-hidden', 'true');
    });
    const anyOpen = ['sheet', 'stylist', 'modal'].some((n) => document.getElementById(n).classList.contains('is-open'));
    if (!anyOpen) document.getElementById('scrim').classList.remove('is-on');
    if (which.includes('modal')) S.editor = null;
  }

  function toast(text, action) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<span>${text}</span>${action ? `<button data-action="${action.a}">${action.l}</button>` : ''}`;
    document.getElementById('toasts').appendChild(el);
    setTimeout(() => el.classList.add('out'), 3400);
    setTimeout(() => el.remove(), 3800);
  }

  // ---------- Добавление пачкой ----------
  const DEMO_ADD = [
    { name: 'Водолазка', brand: 'COS', cat: '', type: 'turtleneck', color: '#1b1b1d', colorName: 'Чёрный', season: 'Зима' },
    { name: 'Рубашка льняная', brand: 'Massimo Dutti', cat: 'top', type: 'shirt', color: '#ece7dc', colorName: 'Молочный', season: 'Демисезон' },
    { name: 'Кроссовки', brand: '', cat: 'shoes', type: 'sneaker', color: '#a19e97', colorName: 'Серый', season: 'Демисезон', sole: '#e7e2d8' },
  ];
  const STAGES = ['Загружаем фото', 'Убираем фон', 'Распознаём вещь'];

  function openAdd() {
    S.add = { step: 'drop', rows: [] };
    renderAdd();
    document.getElementById('modal').classList.add('is-open');
    document.getElementById('modal').setAttribute('aria-hidden', 'false');
    document.getElementById('scrim').classList.add('is-on');
  }

  function startProcessing(rows) {
    S.add = { step: 'proc', rows: rows.map((r) => ({ ...r, stage: 0 })), fresh: true };
    renderAdd();
    S.add.fresh = false;
    S.add.rows.forEach((row, i) => {
      [1, 2, 3].forEach((st) => setTimeout(() => {
        if (!S.add || S.add.step !== 'proc') return;
        row.stage = st;
        if (S.add.rows.every((r) => r.stage === 3)) {
          S.add.step = 'review';
        }
        renderAdd();
      }, 500 + i * 380 + st * 650));
    });
  }

  function renderAdd() {
    const m = document.getElementById('modal');
    const a = S.add;
    if (!a) return;
    let inner = '';
    if (a.step === 'drop') {
      inner = `
        <div class="add-drop" id="drop">
          <div class="add-drop-art">${garmentSVG('shirt', '#3a3833')}${garmentSVG('chelsea', '#3a3833')}${garmentSVG('jeans', '#3a3833')}</div>
          <h3 class="display display--md">Перетащи фото вещей</h3>
          <p>Можно сразу пачкой: каждую вещь отдельно, на любом фоне.<br>Фон уберём, название, категорию и цвет распознаем сами.</p>
          <div class="add-drop-actions">
            <button class="btn btn-primary" data-action="pick-files">Выбрать фото</button>
            <button class="btn btn-ghost" data-action="demo-add">Демо: 3 фото</button>
          </div>
          <span class="mono faint">JPG, PNG, WebP · до 15 МБ · фото остаются на этом устройстве</span>
        </div>`;
    } else {
      const ready = a.rows.filter((r) => r.cat && r.name.trim()).length;
      const done = a.step === 'review';
      inner = `
        <div class="add-list">
          ${a.rows.map((r, i) => {
            const stage = r.stage >= 3 ? 'Готово' : STAGES[r.stage];
            const missing = done && !r.cat;
            return `<div class="add-row ${r.stage >= 3 ? 'is-done' : ''} ${a.fresh ? 'is-enter' : ''}" style="--i:${i}">
              <div class="studio studio--sm ${r.stage < 2 ? 'is-raw' : ''}">${r.stage >= 2 ? svgOf(r) : (r.img ? `<img class="garment" src="${r.img}" alt="">` : `<span class="raw-photo" style="--c:${r.color}">${svgOf(r)}</span>`)}${r.stage < 3 ? '<span class="scan"></span>' : ''}</div>
              ${r.stage < 3 ? `
                <div class="add-proc">
                  <div class="add-stage">${stage}…</div>
                  <div class="steps">${STAGES.map((s, k) => `<span class="${k < r.stage ? 'is-ok' : k === r.stage ? 'is-now' : ''}">${s}</span>`).join('')}</div>
                </div>` : `
                <div class="add-form">
                  <input class="in in-name" value="${esc(r.name)}" data-row="${i}" data-f="name" placeholder="Название">
                  <div class="add-fields">
                    <select class="in ${missing ? 'is-missing' : ''}" data-row="${i}" data-f="cat">
                      <option value="" ${!r.cat ? 'selected' : ''}>Выберите категорию</option>
                      ${Object.entries(CATS).map(([k, l]) => `<option value="${k}" ${r.cat === k ? 'selected' : ''}>${l}</option>`).join('')}
                    </select>
                    <input class="in" value="${esc(r.brand)}" data-row="${i}" data-f="brand" placeholder="Бренд">
                    <span class="chip-c"><i class="swatch" style="background:${r.color}"></i>${esc(r.colorName)}</span>
                    <span class="chip-c">${esc(r.season)}</span>
                  </div>
                  ${missing ? '<div class="hint">Не уверен в категории — выбери сам</div>' : ''}
                </div>
                <button class="icon-btn" data-action="drop-row" data-i="${i}" aria-label="Убрать">✕</button>`}
            </div>`;
          }).join('')}
        </div>
        <footer class="add-foot">
          <span class="mono faint">${done ? `${ready} из ${a.rows.length} готовы` : 'Обрабатываем…'}</span>
          <button class="btn btn-primary" data-action="confirm-add" ${!done || ready !== a.rows.length ? 'disabled' : ''}>
            ${done ? `Добавить все (${a.rows.length})` : 'Подождите…'}
          </button>
        </footer>`;
    }
    m.innerHTML = `<div class="dialog dialog--add">
      <header class="dialog-h"><div><span class="kicker">Новые вещи</span><h2 class="display display--md">${a.step === 'drop' ? 'Добавить в гардероб' : a.step === 'proc' ? 'Обрабатываем фото' : 'Проверь и добавь'}</h2></div>
      <button class="icon-btn" data-action="close-overlays" aria-label="Закрыть">✕</button></header>
      ${inner}
    </div>`;
  }

  function confirmAdd() {
    const rows = S.add.rows;
    rows.forEach((r, i) => {
      const id = 'new-' + Date.now() + '-' + i;
      ITEMS.unshift({ id, name: r.name, brand: r.brand, cat: r.cat, type: r.type, color: r.color, colorName: r.colorName, season: r.season, price: 0, wears: 0, last: 0, img: r.img, sole: r.sole });
      S.newIds.add(id);
    });
    S.add = null;
    closeLayers(['modal']);
    S.tab = 'closet'; S.seg = 'items'; S.cat = 'all'; S.q = ''; S.sort = 'recent';
    render();
    toast(`Добавлено ${rows.length} ${plural(rows.length, 'вещь', 'вещи', 'вещей')} · стилист уже их видит`);
  }

  // ---------- Редактор образа ----------
  function openEditor(lookId, seed) {
    const base = lookId ? LOOKS[lookId] : { name: 'Новый образ', items: seed || [] };
    const hasOuter = base.items.some(([, r]) => r === 'outer');
    S.editor = {
      lookId,
      name: base.name,
      pieces: base.items.map(([id, role], i) => {
        const s = slotFor(role, hasOuter, true);
        return { id, role, x: s.x, y: s.y, w: s.w, z: s.z + i };
      }),
      sel: null,
      cat: 'all',
      undo: [],
      redo: [],
    };
    renderEditor();
    closeLayers(['sheet', 'stylist']);
    const m = document.getElementById('modal');
    m.classList.add('is-open');
    m.setAttribute('aria-hidden', 'false');
    document.getElementById('scrim').classList.add('is-on');
  }
  const snap = () => JSON.stringify(S.editor.pieces);
  function pushUndo() { S.editor.undo.push(snap()); S.editor.redo = []; if (S.editor.undo.length > 50) S.editor.undo.shift(); }

  function renderEditor() {
    const e = S.editor;
    const tray = ITEMS.filter((it) => e.cat === 'all' || it.cat === e.cat);
    document.getElementById('modal').innerHTML = `<div class="dialog dialog--editor">
      <header class="dialog-h">
        <input class="title-in display" id="look-name" value="${esc(e.name)}" aria-label="Название образа">
        <div class="ed-tools">
          <button class="icon-btn" data-action="ed-undo" ${e.undo.length ? '' : 'disabled'} title="Отменить (⌘Z)">↶</button>
          <button class="icon-btn" data-action="ed-redo" ${e.redo.length ? '' : 'disabled'} title="Повторить (⇧⌘Z)">↷</button>
          <button class="btn btn-ghost btn-sm" data-action="ed-complete">✦ Дополнить</button>
          <button class="btn btn-primary btn-sm" data-action="ed-save">Сохранить</button>
          <button class="icon-btn" data-action="close-overlays" aria-label="Закрыть">✕</button>
        </div>
      </header>
      <div class="ed-body">
        <div class="ed-canvas-wrap">
          <div class="stage stage--editor"><div class="board board--edit" id="canvas">
            ${e.pieces.map((p, i) => {
              const it = byId(p.id);
              return it ? `<div class="piece piece--drag ${e.sel === i ? 'is-sel' : ''}" data-i="${i}" style="left:${p.x}%;top:${p.y}%;width:${p.w}%;z-index:${p.z}">${svgOf(it)}
                ${e.sel === i ? `<div class="piece-tools"><button data-action="ed-front" data-i="${i}">Вперёд</button><button data-action="ed-size" data-i="${i}" data-d="4">＋</button><button data-action="ed-size" data-i="${i}" data-d="-4">－</button><button data-action="ed-remove" data-i="${i}">Убрать</button></div>` : ''}
              </div>` : '';
            }).join('')}
            ${e.pieces.length ? '' : '<div class="ed-empty">Нажми на вещь справа,<br>чтобы положить её на доску</div>'}
          </div></div>
          <div class="ed-hint mono faint">Перетаскивай вещи · ⌘Z — отменить · ⌘S — сохранить</div>
        </div>
        <aside class="tray">
          <div class="tray-cats">${[['all', 'Все'], ...Object.entries(CATS)].map(([k, l]) => `<button class="${e.cat === k ? 'is-on' : ''}" data-action="ed-cat" data-cat="${k}">${l}</button>`).join('')}</div>
          <div class="tray-grid">${tray.map((it) => {
            const on = e.pieces.some((p) => p.id === it.id);
            return `<button class="tray-it ${on ? 'is-on' : ''}" data-action="ed-add" data-id="${it.id}" title="${esc(it.name)}"><span class="studio studio--sm">${svgOf(it)}</span>${on ? '<i>✓</i>' : ''}</button>`;
          }).join('')}</div>
        </aside>
      </div>
    </div>`;
  }

  function roleFor(it, pieces) {
    if (it.cat === 'outer') return 'outer';
    if (it.cat === 'bottom') return 'bottom';
    if (it.cat === 'shoes') return 'shoes';
    if (it.cat === 'bags') return 'bag';
    if (it.cat === 'acc') return pieces.some((p) => p.role === 'acc') ? 'acc2' : 'acc';
    return pieces.some((p) => p.role === 'top') ? 'layer' : 'top';
  }

  function edAdd(id) {
    const e = S.editor;
    const idx = e.pieces.findIndex((p) => p.id === id);
    pushUndo();
    if (idx >= 0) { e.pieces.splice(idx, 1); e.sel = null; renderEditor(); return; }
    const it = byId(id);
    const role = roleFor(it, e.pieces);
    const hasOuter = e.pieces.some((p) => p.role === 'outer') || role === 'outer';
    const s = slotFor(role, hasOuter, true);
    const z = Math.max(0, ...e.pieces.map((p) => p.z)) + 1;
    e.pieces.push({ id, role, x: s.x, y: s.y, w: s.w, z });
    e.sel = e.pieces.length - 1;
    renderEditor();
  }

  function edComplete() {
    const e = S.editor;
    const have = new Set(e.pieces.map((p) => byId(p.id).cat));
    const add = [];
    const missing = [];
    ['outer', 'top', 'bottom', 'shoes', 'acc'].forEach((cat) => {
      if (have.has(cat)) return;
      const pick = ITEMS.filter((it) => it.cat === cat).sort((a, b) => b.wears - a.wears)[0];
      if (pick) add.push(pick.id); else if (cat === 'shoes' || cat === 'acc') missing.push(cat === 'shoes' ? 'обуви' : 'аксессуаров');
    });
    if (!add.length && !missing.length) { toast('Стилист: образ уже завершён, я бы ничего не добавлял'); return; }
    add.forEach((id) => edAdd(id));
    e.sel = null;
    renderEditor();
    const said = add.length ? `Стилист добавил: ${add.map((id) => byId(id).name.toLowerCase()).join(', ')}` : 'Стилист: из того, что есть, добавить нечего';
    toast(missing.length ? `${said}. В гардеробе нет ${missing.join(' и ')}` : said);
  }

  function edSave() {
    const e = S.editor;
    const name = (document.getElementById('look-name').value || 'Новый образ').trim();
    if (!e.pieces.length) { toast('Положи на доску хотя бы одну вещь'); return; }
    const items = e.pieces.map((p) => [p.id, p.role]);
    if (e.lookId) {
      Object.assign(LOOKS[e.lookId], { name, items });
    } else {
      const id = 'look-' + Date.now();
      LOOKS[id] = { name, vibe: 'Собран вручную', items, reasons: [['Твой выбор', 'Образ собран вручную']], fits: [], worn: 0, tags: ['Новый'] };
    }
    closeLayers(['modal']);
    render();
    toast(`Образ «${esc(name)}» сохранён`);
  }

  // Перетаскивание на доске
  let drag = null;
  document.addEventListener('pointerdown', (ev) => {
    const el = ev.target.closest('.piece--drag');
    if (!el || ev.target.closest('.piece-tools')) return;
    const canvas = document.getElementById('canvas');
    const i = +el.dataset.i;
    const p = S.editor.pieces[i];
    const r = canvas.getBoundingClientRect();
    pushUndo();
    S.editor.sel = i;
    drag = { i, el, r, sx: ev.clientX, sy: ev.clientY, x: p.x, y: p.y, moved: false };
    el.setPointerCapture(ev.pointerId);
    el.classList.add('is-drag');
  });
  document.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const dx = ((ev.clientX - drag.sx) / drag.r.width) * 100;
    const dy = ((ev.clientY - drag.sy) / drag.r.height) * 100;
    if (Math.abs(dx) + Math.abs(dy) > 0.4) drag.moved = true;
    const p = S.editor.pieces[drag.i];
    p.x = Math.min(96, Math.max(-6, drag.x + dx));
    p.y = Math.min(96, Math.max(-6, drag.y + dy));
    drag.el.style.left = p.x + '%';
    drag.el.style.top = p.y + '%';
  });
  document.addEventListener('pointerup', () => {
    if (!drag) return;
    if (!drag.moved) S.editor.undo.pop();
    drag = null;
    renderEditor();
  });

  // ---------- Стилист ----------
  function stylistIntro() {
    return { from: 'ai', html: `<p>Привет! Я вижу <b>${ITEMS.length} вещей</b>, твой календарь и погоду. Сегодня главное — <b>защита в 14:00</b>.</p><p>Чем помочь?</p>`, chips: ['Что надеть на защиту?', 'Собери образ из вещей, которые я давно не носил', 'Чего не хватает в моём гардеробе?', 'Что носят этой зимой?'] };
  }

  function renderStylist() {
    if (!S.stylist.length) S.stylist.push(stylistIntro());
    const el = document.getElementById('stylist');
    el.innerHTML = `
      <header class="st-h">
        <div class="st-av">✦</div>
        <div><div class="st-name">Стилист</div><div class="st-ctx mono">видит: ${ITEMS.length} вещей · календарь · погоду · тренды</div></div>
        <button class="icon-btn" data-action="st-reset" title="Новый диалог">↺</button>
        <button class="icon-btn" data-action="close-overlays" aria-label="Закрыть">✕</button>
      </header>
      <div class="st-msgs" id="st-msgs">
        ${S.stylist.map((m) => `
          <div class="msg msg--${m.from}">
            ${m.steps ? `<div class="msg-steps">${m.steps.map((s) => `<span>${s}</span>`).join('')}</div>` : ''}
            ${m.typing ? '<div class="typing"><i></i><i></i><i></i></div>' : `<div class="msg-b">${m.html}</div>`}
            ${m.card || ''}
            ${m.chips ? `<div class="msg-chips">${m.chips.map((c) => `<button data-action="ask" data-q="${esc(c)}">${c}</button>`).join('')}</div>` : ''}
          </div>`).join('')}
      </div>
      <form class="st-in" id="st-form">
        <button type="button" class="icon-btn" data-action="toast" data-t="Прикрепи фото вещи или образа — стилист разберёт его" title="Прикрепить фото">＋</button>
        <input id="st-q" placeholder="Например: что надеть на свидание?" autocomplete="off">
        <button class="icon-btn icon-btn--send" type="submit" aria-label="Отправить">↑</button>
      </form>`;
    const box = document.getElementById('st-msgs');
    box.scrollTop = box.scrollHeight;
  }

  function lookCard(lookId, items) {
    const look = items ? { items } : LOOKS[lookId];
    return `<div class="st-card">
      <div class="stage">${board(look, 'board--mini')}</div>
      <div class="st-card-a">
        ${lookId ? `<button class="btn btn-primary btn-sm" data-action="wear-from-chat" data-look="${lookId}">Надену сегодня</button>` : `<button class="btn btn-primary btn-sm" data-action="save-chat-look">Сохранить образ</button>`}
        <button class="btn btn-ghost btn-sm" data-action="${lookId ? 'edit-look' : 'edit-chat-look'}" ${lookId ? `data-look="${lookId}"` : ''}>Изменить</button>
      </div>
    </div>`;
  }

  let chatLook = null;
  const names = (look) => look.items.map(([id]) => byId(id)).filter(Boolean).map((it) => it.name.toLowerCase());
  const listRu = (arr) => (arr.length > 1 ? arr.slice(0, -1).join(', ') + ' и ' + arr[arr.length - 1] : arr[0] || '');
  function reply(q) {
    const t = q.toLowerCase();
    const n = ITEMS.length;
    if (t.includes('защит')) {
      const L = LOOKS.defense;
      return { steps: ['календарь: защита 14:00', 'погода: −3°, снег с 17:00', `поиск: ${n} вещей`], html: `<p>На защиту: <b>${listRu(names(L))}</b>. Собранно, но без галстука: комиссия увидит, что ты подготовился, а не нарядился.</p><p>${L.reasons[1][1]}.</p>`, card: lookCard('defense') };
    }
    if (t.includes('давно') || t.includes('забыт')) {
      const old = [...ITEMS].sort((a, b) => b.last - a.last);
      const roleOf = { outer: 'outer', top: 'top', bottom: 'bottom', shoes: 'shoes', acc: 'acc', bags: 'bag' };
      const picked = [];
      ['outer', 'top', 'bottom', 'shoes'].forEach((cat) => { const it = old.find((i) => i.cat === cat); if (it) picked.push(it); });
      chatLook = picked.map((it) => [it.id, roleOf[it.cat]]);
      return { steps: [`статистика: ${old.filter((i) => i.last >= 20).length} вещи дольше 20 дней`, 'проверяю сочетания'], html: `<p>Собрал образ из того, что лежит дольше всего: <b>${listRu(picked.map((it) => `${it.name.toLowerCase()} (${it.last} дн.)`))}</b>.</p><p>Если нравится, сохрани: так вещи вернутся в оборот.</p>`, card: lookCard(null, chatLook) };
    }
    if (t.includes('не хватает') || t.includes('купить') || t.includes('что ещё')) {
      const w = WISH[0];
      return { steps: [`анализ: ${n} вещей, ${Object.keys(LOOKS).length} образов`, 'ищу пробелы по сочетаниям'], html: w ? `<p>Самый заметный пробел: <b>${w.name.toLowerCase()}</b>. ${w.note}.</p><p>С тем, что у тебя уже есть, это даст <b>+${w.looks} образов</b>. Уже в списке «Хочу купить».</p>` : '<p>Явных пробелов не вижу.</p>' };
    }
    if (t.includes('зим') || t.includes('тренд')) {
      return { steps: ['исследователь трендов: 3 источника', 'сверяю с твоим гардеробом'], html: TRENDS_HTML };
    }
    if (t.includes('недел')) {
      return { steps: ['календарь: 5 событий на неделе', 'погода на 7 дней'], html: `<p>Расписал неделю: чт <b>«${LOOKS.dinner.name}»</b> под ужин в «Грузинке», пт <b>«${LOOKS.soft.name}»</b> под семинар, в выходные <b>«${LOOKS.weekend.name}»</b>. Смотри планер в «Образах».</p>` };
    }
    if (t.includes('свидан')) {
      return { steps: [`поиск: ${n} вещей`], html: `<p>На свидание: <b>${listRu(names(LOOKS.dinner))}</b>. Расслабленно, но видно, что старался.</p>`, card: lookCard('dinner') };
    }
    return { steps: [`поиск: ${n} вещей`], html: '<p>Могу собрать образ под событие, найти вещи, которые ты давно не носил, или подсказать, что стоит купить. Уточни повод, например «встреча с научным руководителем».</p>' };
  }

  function ask(q) {
    if (!q.trim()) return;
    if (!document.getElementById('stylist').classList.contains('is-open')) { renderStylist(); openLayer('stylist'); }
    S.stylist.forEach((m) => delete m.chips);
    S.stylist.push({ from: 'me', html: esc(q) });
    const r = reply(q);
    const pending = { from: 'ai', typing: true, steps: [] };
    S.stylist.push(pending);
    renderStylist();
    r.steps.forEach((s, i) => setTimeout(() => { pending.steps = r.steps.slice(0, i + 1); renderStylist(); }, 300 + i * 420));
    setTimeout(() => { Object.assign(pending, r, { typing: false }); renderStylist(); }, 400 + r.steps.length * 420 + 300);
  }

  // ---------- Рендер ----------
  function render() {
    document.querySelectorAll('.wd-tabs [data-tab]').forEach((b) => {
      b.classList.toggle('is-on', b.dataset.tab === S.tab);
      b.setAttribute('aria-selected', String(b.dataset.tab === S.tab));
    });
    const v = document.getElementById('view');
    v.innerHTML = S.tab === 'today' ? renderToday() : S.tab === 'closet' ? renderCloset() : renderLooks();
    if (location.hash.slice(1) !== S.tab) history.replaceState(null, '', '#' + S.tab);
  }

  // ---------- События ----------
  document.addEventListener('click', (ev) => {
    const tabBtn = ev.target.closest('[data-tab]');
    if (tabBtn) { S.tab = tabBtn.dataset.tab; render(); window.scrollTo({ top: 0 }); return; }
    const a = ev.target.closest('[data-action]');
    if (!a) return;
    const d = a.dataset;
    switch (d.action) {
      case 'pick-day': S.day = +d.i; S.variant = 0; render(); break;
      case 'variant': S.variant = (S.variant + (+d.d) + 30) % 30; render(); break;
      case 'wear': {
        if (S.worn[S.day] === d.look) break;
        S.worn[S.day] = d.look;
        LOOKS[d.look].worn += 1;
        LOOKS[d.look].items.forEach(([id]) => { const it = byId(id); it.wears += 1; it.last = 0; });
        render();
        toast(`Отмечено: «${LOOKS[d.look].name}» сегодня. Статистика обновлена`, { a: 'undo-wear', l: 'Отменить' });
        break;
      }
      case 'undo-wear': {
        const lid = S.worn[S.day];
        if (!lid) break;
        delete S.worn[S.day];
        LOOKS[lid].worn -= 1;
        LOOKS[lid].items.forEach(([id]) => { byId(id).wears -= 1; });
        render();
        break;
      }
      case 'like': S.liked.has(d.look) ? S.liked.delete(d.look) : S.liked.add(d.look); render(); if (S.liked.has(d.look)) toast('Запомню: такие сочетания тебе нравятся'); break;
      case 'dislike': S.variant += 1; render(); toast('Понял, покажу другое. Учту в следующих подборках'); break;
      case 'edit-look': openEditor(d.look); break;
      case 'new-look': openEditor(null, []); break;
      case 'item-look': openEditor(null, [[d.id, roleFor(byId(d.id), [])]]); toast('Положил вещь на доску. Нажми «✦ Дополнить» — стилист соберёт остальное'); break;
      case 'open-item': openItem(d.id); break;
      case 'seg': S.seg = d.seg; render(); break;
      case 'cat': S.cat = d.cat; render(); break;
      case 'reset-filters': S.cat = 'all'; S.q = ''; render(); break;
      case 'open-add': openAdd(); break;
      case 'pick-files': document.getElementById('file-input').click(); break;
      case 'demo-add': startProcessing(DEMO_ADD.map((r) => ({ ...r }))); break;
      case 'drop-row': S.add.rows.splice(+d.i, 1); if (!S.add.rows.length) S.add = { step: 'drop', rows: [] }; renderAdd(); break;
      case 'confirm-add': confirmAdd(); break;
      case 'bought': {
        const w = WISH.find((x) => x.id === d.id);
        WISH.splice(WISH.indexOf(w), 1);
        startProcessing([{ name: w.name, brand: w.shop, cat: w.cat || (w.type === 'loafer' ? 'shoes' : 'top'), type: w.type, color: w.color, colorName: 'Из списка желаний', season: 'Зима' }]);
        document.getElementById('modal').classList.add('is-open');
        document.getElementById('scrim').classList.add('is-on');
        break;
      }
      case 'plan-day': WEEK[+d.i].planned = WEEK[+d.i].looks[0]; render(); toast(`Запланировано на ${WEEK[+d.i].wd}, ${WEEK[+d.i].d}: «${LOOKS[WEEK[+d.i].planned].name}»`); break;
      case 'toggle-stylist': {
        const st = document.getElementById('stylist');
        if (st.classList.contains('is-open')) closeLayers(['stylist']); else { renderStylist(); openLayer('stylist'); setTimeout(() => document.getElementById('st-q')?.focus(), 250); }
        break;
      }
      case 'ask': ask(d.q); break;
      case 'st-reset': S.stylist = []; renderStylist(); break;
      case 'wear-from-chat': S.tab = 'today'; S.day = 1; S.variant = WEEK[1].looks.indexOf(d.look); closeLayers(); render(); document.querySelector('[data-action="wear"]')?.click(); break;
      case 'save-chat-look': if (chatLook) { LOOKS['look-chat-' + Date.now()] = { name: 'Из забытых вещей', vibe: 'Собрал стилист', items: chatLook, reasons: [['Ротация', 'Вещи, которые давно не носил']], fits: [], worn: 0, tags: ['Стилист'] }; toast('Образ сохранён в «Образы»'); render(); } break;
      case 'edit-chat-look': if (chatLook) openEditor(null, chatLook); break;
      case 'close-overlays': closeLayers(); if (S.add) S.add = null; break;
      case 'toast': toast(d.t); break;
      case 'ed-undo': { const e = S.editor; if (!e.undo.length) break; e.redo.push(snap()); e.pieces = JSON.parse(e.undo.pop()); e.sel = null; renderEditor(); break; }
      case 'ed-redo': { const e = S.editor; if (!e.redo.length) break; e.undo.push(snap()); e.pieces = JSON.parse(e.redo.pop()); e.sel = null; renderEditor(); break; }
      case 'ed-cat': S.editor.cat = d.cat; renderEditor(); break;
      case 'ed-add': edAdd(d.id); break;
      case 'ed-remove': pushUndo(); S.editor.pieces.splice(+d.i, 1); S.editor.sel = null; renderEditor(); break;
      case 'ed-front': pushUndo(); S.editor.pieces[+d.i].z = Math.max(...S.editor.pieces.map((p) => p.z)) + 1; renderEditor(); break;
      case 'ed-size': { pushUndo(); const p = S.editor.pieces[+d.i]; p.w = Math.min(70, Math.max(10, p.w + (+d.d))); renderEditor(); break; }
      case 'ed-complete': edComplete(); break;
      case 'ed-save': edSave(); break;
      default: break;
    }
  });

  document.addEventListener('pointerdown', (ev) => {
    if (S.editor && ev.target.closest('#canvas') && !ev.target.closest('.piece')) { S.editor.sel = null; renderEditor(); }
  });

  document.addEventListener('input', (ev) => {
    if (ev.target.id === 'q') {
      S.q = ev.target.value;
      const pos = ev.target.selectionStart;
      render();
      const q = document.getElementById('q');
      q.focus();
      q.setSelectionRange(pos, pos);
    }
    if (ev.target.dataset.row !== undefined && S.add) {
      S.add.rows[+ev.target.dataset.row][ev.target.dataset.f] = ev.target.value;
      if (ev.target.tagName === 'SELECT') renderAdd();
      else {
        const ready = S.add.rows.filter((r) => r.cat && r.name.trim()).length;
        const btn = document.querySelector('[data-action="confirm-add"]');
        if (btn) btn.disabled = ready !== S.add.rows.length;
      }
    }
    if (ev.target.id === 'look-name' && S.editor) S.editor.name = ev.target.value;
  });
  document.addEventListener('change', (ev) => {
    if (ev.target.matches('[data-action="sort"]')) { S.sort = ev.target.value; render(); }
    if (ev.target.id === 'file-input') {
      const files = [...ev.target.files].slice(0, 12);
      if (!files.length) return;
      startProcessing(files.map((f) => ({ name: 'Новая вещь', brand: '', cat: '', type: 'tee', color: '#77726a', colorName: 'Определим по фото', season: 'Круглый год', img: URL.createObjectURL(f) })));
      ev.target.value = '';
    }
  });
  document.addEventListener('submit', (ev) => {
    if (ev.target.id === 'st-form') {
      ev.preventDefault();
      const inp = document.getElementById('st-q');
      const q = inp.value;
      inp.value = '';
      ask(q);
      setTimeout(() => document.getElementById('st-q')?.focus(), 50);
    }
  });

  // Перетаскивание файлов в окно добавления
  document.addEventListener('dragover', (ev) => { if (S.add && S.add.step === 'drop') { ev.preventDefault(); document.getElementById('drop')?.classList.add('is-over'); } });
  document.addEventListener('dragleave', (ev) => { if (ev.target.id === 'drop') ev.target.classList.remove('is-over'); });
  document.addEventListener('drop', (ev) => {
    if (!S.add || S.add.step !== 'drop') return;
    ev.preventDefault();
    const files = [...ev.dataTransfer.files].filter((f) => f.type.startsWith('image/')).slice(0, 12);
    if (files.length) startProcessing(files.map((f) => ({ name: 'Новая вещь', brand: '', cat: '', type: 'tee', color: '#77726a', colorName: 'Определим по фото', season: 'Круглый год', img: URL.createObjectURL(f) })));
  });

  document.addEventListener('keydown', (ev) => {
    const mod = ev.metaKey || ev.ctrlKey;
    if (mod && ev.key.toLowerCase() === 'k') { ev.preventDefault(); document.querySelector('.orb').click(); return; }
    if (ev.key === 'Escape') { closeLayers(); S.add = null; return; }
    if (S.editor && mod && ev.key.toLowerCase() === 's') { ev.preventDefault(); edSave(); return; }
    if (S.editor && mod && ev.key.toLowerCase() === 'z' && !ev.target.matches('input')) {
      ev.preventDefault();
      document.querySelector(ev.shiftKey ? '[data-action="ed-redo"]' : '[data-action="ed-undo"]')?.click();
    }
  });

  const fromHash = location.hash.slice(1);
  if (['today', 'closet', 'looks'].includes(fromHash)) S.tab = fromHash;
  render();
})();
