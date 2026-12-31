import {
  initial,
  reserve,
  change,
  add,
  total,
  stats,
  available,
  editMenu,
  seats,
  times,
  menu,
  seatById,
  active,
  mine,
  occupying,
} from './model.mjs';

const app = document.querySelector('#app');
const dialog = document.querySelector('dialog');
const notice = document.querySelector('#notice');
const key = 'tengu.demo.v1';
const money = (n) => n.toLocaleString('ru-RU') + ' ₽';
const entries = (obj) => Object.entries(obj);
const items = entries(menu);
const guestCount = (n) => n + (n === 1 ? ' гость' : n < 5 ? ' гостя' : ' гостей');
const capacityText = (n) => n + (n < 5 ? ' места' : ' мест');
const roomName = (v) => seatById(v.seat).name;
const role = () => (['#staff', '#owner'].includes(location.hash) ? location.hash.slice(1) : 'guest');
const btn = (act, label, cls = '', attrs = '') =>
  `<button data-action="${act}" class="${cls}" ${attrs}>${label}</button>`;
const step = (href, label) =>
  `<a class="primary" href="#${href}">${label} <span aria-hidden="true">→</span></a>`;
const status = {
  booked: 'Бронь принята',
  seated: 'Идёт визит',
  closed: 'Визит завершён',
  cancelled: 'Бронь отменена',
};
const heading = (title, help) => `<div class="heading"><h1 tabindex="-1">${title}</h1><p>${help}</p></div>`;
const tabs = (options, selected) =>
  `<div class="tabs">${entries(options)
    .map(([id, name]) => btn(id, name, '', `aria-pressed="${id === selected}"`))
    .join('')}</div>`;

let data = initial();
let storageWarning = false;
try {
  const saved = sessionStorage.getItem(key);
  if (saved) {
    // Only the fixed demo vocabulary and numbers may enter the rendered session.
    const parsed = JSON.parse(saved);
    const names = new Set([...data.visits.map((v) => v.name), 'Вы']);
    if (
      !parsed.visits.length ||
      !parsed.visits.every(
        (v) =>
          names.has(v.name) &&
          seatById(v.seat) &&
          times.includes(v.time) &&
          Object.hasOwn(status, v.status) &&
          Number.isInteger(v.size) &&
          Number.isInteger(v.strength) &&
          entries(v.cart).every(
            ([id, n]) => Object.hasOwn(menu, id) && Number.isInteger(n) && Number.isInteger(v.prices[id]),
          ),
      )
    ) {
      throw new Error('Invalid visits');
    }
    editMenu(parsed, parsed.prices, parsed.hidden);
    if (!parsed.blocked.every((id) => seatById(id))) throw new Error('Invalid seats');
    data = parsed;
  }
} catch {
  storageWarning = true;
}

function draft() {
  const d = { size: 2, time: '19:30', seat: null, cart: {}, strength: 6 };
  d.seat = seats.find((s) => s.capacity === 2 && available(data, { ...d, seat: s.id }))?.id;
  return d;
}
let order = draft();
let guestView = 'plan',
  staffId = 0,
  ownerView = 'report',
  list = false;
let timeout;
function announce(message) {
  clearTimeout(timeout);
  notice.textContent = message;
  timeout = setTimeout(() => (notice.textContent = ''), 3200);
}
function save(message) {
  try {
    sessionStorage.setItem(key, JSON.stringify(data));
  } catch {
    storageWarning = true;
  }
  if (message) announce(message);
}

function summary(v) {
  return `<div class="bill">${
    entries(v.cart)
      .map(([id, n]) => {
        const [name, , , type] = menu[id];
        return `<div class="line"><span>${name} × ${n}${type === 'Микс' ? `<small>Крепость ${v.strength}/10</small>` : ''}</span><b>${money(v.prices[id] * n)}</b></div>`;
      })
      .join('') || '<p>Без заказа</p>'
  }
  <div class="line total">Итого <b>${money(total(v))}</b></div></div>`;
}

function book() {
  const selected = seatById(order.seat);
  const buttons = seats
    .map(({ id, name, capacity, x, y }) => {
      const small = capacity < order.size;
      const free = available(data, { ...order, seat: id });
      const label = free ? (capacity > 4 ? 'VIP · ' : '') + capacity : small ? '−' : '×';
      const tag = small ? 'Мало мест' : free ? 'До ' + capacity + ' чел.' : 'Недоступно';
      return btn(
        'pick:' + id,
        list ? `${name}<small>${tag}</small>` : label,
        'seat',
        `aria-label="${name}" title="${name} · ${tag}" aria-pressed="${order.seat === id}" ${free ? '' : 'disabled'} style="left:${x}%;top:${y}%"`,
      );
    })
    .join('');
  return (
    heading('Выберите место', 'Забронируйте стол, затем переключитесь на сотрудника и примите гостей.') +
    `<div class="split">
      <div class="plan">
        ${tabs({ plan: 'Интерьер', list: 'Список' }, list ? 'list' : 'plan')}
        <div class="${list ? 'seats' : 'map'}">${buttons}</div>
        <div class="legend"><span>④ Вместимость</span><span>× Недоступно</span><span>− Мало мест</span></div>
      </div>
      <section class="panel">
        <div class="line"><h2>Сегодня</h2><span class="badge">1 ч 30 мин</span></div>
        <div class="line field">Гости <div class="counter">
          ${btn('fewer', '−', '', 'aria-label="Меньше гостей" ' + (order.size === 1 ? 'disabled' : ''))}
          <strong>${order.size}</strong>
          ${btn('more', '+', '', 'aria-label="Больше гостей" ' + (order.size === 15 ? 'disabled' : ''))}
        </div></div>
        <div class="field">Начало визита</div>
        ${tabs(Object.fromEntries(times.map((t, i) => ['at:' + i, t])), 'at:' + times.indexOf(order.time))}
        <div class="selection"><small>Ваш выбор</small><h2>${selected?.name || 'Выберите место'}</h2>
        ${selected ? `<p>До ${selected.capacity} чел.${['blue', 'red'].includes(selected.id) ? ' · PS 5' : ''}</p>` : '<p>Нажмите на свободное место в зале или измените время.</p>'}</div>
        ${btn('menuStep', 'К предзаказу', 'primary', selected ? '' : 'disabled')}
        <small>Можно без заказа. Бронь учебная, СМС не придёт.</small>
      </section>
    </div>`
  );
}

function products(cart, visit = null) {
  return (
    items
      .filter(([id]) => !data.hidden.includes(id))
      .map(([id, [name, desc, , kind]]) => {
        const n = cart[id] || 0;
        const price = visit && n ? visit.prices[id] : data.prices[id];
        return `<div class="line product"><div><strong>${name}</strong><small>${kind} · ${desc}</small>
      <b>${money(price)}</b>${price !== data.prices[id] ? '<small>По цене первого заказа</small>' : ''}</div><div class="counter">
      ${n && !visit ? btn('minus:' + id, '−', '', `aria-label="Убрать ${name}"`) + `<strong>${n}</strong>` : ''}
      ${btn((visit ? 'extra:' : 'plus:') + id, '+', '', `aria-label="Добавить ${name}" ${n >= 9 ? 'disabled' : ''}`)}</div></div>`;
      })
      .join('') || '<p>В меню пока нет доступных позиций.</p>'
  );
}

function preorder() {
  return (
    heading('Предзаказ', 'Добавьте микс и напитки или забронируйте только стол.') +
    `<div class="split"><section class="panel">${btn('back', '← Изменить место', 'subtle')}
    ${products(order.cart)}
    ${
      order.cart.silvia || order.cart.lancer
        ? `<label class="line">Крепость миксов <output>${order.strength}/10</output></label>
    <input type="range" min="1" max="10" aria-label="Крепость миксов" value="${order.strength}">`
        : ''
    }</section>
    <section class="panel"><h2>${roomName(order)}</h2><p>Сегодня в ${order.time} · ${guestCount(order.size)}</p>
    ${summary({ ...order, prices: data.prices })}
    ${btn('book', 'Забронировать', 'primary')}<small>Без оплаты и отправки СМС</small></section></div>`
  );
}

function guest() {
  const v = mine(data) || data.visits.find((v) => v.mine);
  if (!v || (!active(v) && guestView !== 'ticket')) return guestView === 'menu' ? preorder() : book();
  const booked = v.status === 'booked';
  const hint = booked
    ? 'Откройте смену и посадите гостей.'
    : active(v)
      ? 'Заказ и вызов мастера сразу видны сотруднику.'
      : 'Проверьте итог в отчёте или пройдите ещё один визит.';
  return (
    heading(status[v.status], hint) +
    `<div class="split">
    <section class="panel ticket"><small>Сегодня · ${guestCount(v.size)}</small><h2>${roomName(v)} · ${v.time}</h2>
    ${summary(v)}${active(v) && total(v) ? `<p class="badge">${v.served ? 'Подано' : booked ? 'К приходу' : 'В очереди'}</p>` : ''}</section>
    <section class="panel"><h2>Следующий шаг</h2>
      ${active(v) ? step('staff', 'Перейти к сотруднику') : step('owner', 'Открыть отчёт')}
      ${booked ? btn('cancel', 'Отменить бронь', 'subtle') : active(v) ? btn('call', v.called ? 'Мастер вызван' : 'Позвать мастера', '', v.called ? 'disabled' : '') : btn('new', 'Новая бронь')}
    </section></div>`
  );
}

function staff() {
  const v = data.visits[staffId];
  const current = occupying(data, v);
  const queue = data.visits
    .map((visit, i) => {
      if (!active(visit)) return '';
      const label = visit.called
        ? 'Вызов мастера'
        : visit.status === 'booked'
          ? 'Бронь'
          : visit.served
            ? 'Подано'
            : total(visit)
              ? 'В очереди'
              : 'За столом';
      return btn(
        'open:' + i,
        `<span>${roomName(visit)}<small>${visit.name} · ${visit.time} · ${guestCount(visit.size)}</small></span><span class="badge ${visit.called ? 'urgent' : ''}">${label}</span>`,
        'line',
        `aria-pressed="${staffId === i}"`,
      );
    })
    .join('');
  return (
    heading(
      'Зал и очередь',
      'Выберите бронь или активный стол. Заказы попадают в отчёт после завершения визита.',
    ) +
    `<div class="split"><div class="queue">${queue || '<p>Все столы свободны.</p>'}
      ${step('guest', 'Открыть экран гостя')}</div>
    <section class="panel"><div class="line"><h2>${roomName(v)}</h2><span class="badge">${status[v.status]}</span></div>
      <p>${v.name} · ${v.time} · ${guestCount(v.size)}</p>
      ${summary(v)}
      ${
        v.status === 'booked' && current
          ? `
        <p>Стол ещё занят. Сначала завершите текущий визит.</p>
        ${btn('open:' + data.visits.indexOf(current), 'Открыть текущий визит')}`
          : ''
      }
      ${v.status === 'booked' && !current ? btn('seat', 'Посадить гостей', 'primary') : ''}
      ${
        v.status === 'seated'
          ? `
        ${v.called ? btn('accept', 'Принять вызов', 'primary') : ''}
        ${total(v) && !v.served ? btn('serve', 'Отметить подачу', 'primary') : ''}
        ${v.served ? '<p>Заказ подан</p>' : ''}
        <details><summary>Добавить к заказу</summary>${products(v.cart, v)}</details>
        ${btn('close', 'Завершить визит', 'primary', v.called || (!v.served && total(v)) ? 'disabled' : '')}
      `
          : ''
      }
      ${!active(v) ? step('owner', 'Посмотреть отчёт') : ''}
    </section></div>`
  );
}

function report() {
  const info = stats(data);
  return `<div class="metrics">${[
    ['Визитов завершено', info.closed],
    ['Гостей обслужено', info.guests],
    ['Сумма заказов', money(info.amount)],
    ['Средний чек', money(info.closed ? Math.round(info.amount / info.closed) : 0)],
  ]
    .map(([label, n]) => `<div class="panel"><small>${label}</small><strong>${n}</strong></div>`)
    .join('')}</div>
    <div class="split"><section class="panel"><h2>Завершённые визиты</h2>
      ${data.visits
        .filter((v) => v.status === 'closed')
        .map(
          (v) => `<details><summary>${roomName(v)} · ${v.time} · ${money(total(v))}</summary>
        <p>${v.name} · ${guestCount(v.size)}</p>${summary(v)}</details>`,
        )
        .join('')}
    </section><section class="panel"><h2>Сейчас в зале</h2>
      <div class="line field">Брони <b>${info.booked}</b></div>
      <div class="line field">За столом <b>${info.seated}</b></div>
      ${step('staff', 'Перейти в смену')}</section></div>`;
}

function owner() {
  const top =
    heading(
      'Кабинет владельца',
      'Меняйте меню и доступность мест. В гостевом приложении изменения видны сразу.',
    ) + tabs({ report: 'Отчёт', menu: 'Меню', tables: 'Столы' }, ownerView);
  if (ownerView === 'report') return top + report();
  if (ownerView === 'menu')
    return (
      top +
      `<form id="prices" class="panel">
    <h2>Меню заведения</h2><p>Новые цены действуют для новых заказов. Снимите галочку, чтобы скрыть позицию у гостя.</p>
    ${items
      .map(
        ([
          id,
          [name],
        ]) => `<div class="line product"><label><input type="checkbox" name="show" value="${id}" ${data.hidden.includes(id) ? '' : 'checked'}> ${name}</label>
    <label><input name="${id}" aria-label="Цена ${name}" type="number" inputmode="numeric" min="1" max="99999" required value="${data.prices[id]}"> ₽</label></div>`,
      )
      .join('')}
    <button class="primary" type="submit">Сохранить меню</button></form>`
    );
  return (
    top +
    `<section class="panel"><h2>Онлайн-бронирование</h2>
    <p>Нажмите на место, чтобы закрыть или открыть его для новых броней. Уже принятые брони сохранятся.</p>
    <div class="seats">${seats
      .map(({ id, name, capacity }) => {
        const enabled = !data.blocked.includes(id);
        return btn(
          'toggle:' + id,
          `${name}<small>${capacityText(capacity)} · ${enabled ? 'Открыто' : 'Закрыто'}</small>`,
          '',
          `aria-label="${name}" aria-pressed="${enabled}"`,
        );
      })
      .join('')}</div></section>`
  );
}

function render(move = false) {
  const current = role();
  const previous = app.contains(document.activeElement) ? document.activeElement.dataset.action : null;
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === '#' + current) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  app.innerHTML = { guest, staff, owner }[current]();
  if (storageWarning)
    app.insertAdjacentHTML(
      'beforeend',
      '<p>Хранилище вкладки недоступно. После обновления демо может сброситься.</p>',
    );
  if (move) {
    window.scrollTo(0, 0);
    app.querySelector('h1').focus({ preventScroll: true });
  } else if (previous) {
    const next = app.querySelector(`[data-action="${previous}"]`);
    if (next?.closest('details')) next.closest('details').open = true;
    next?.focus({ preventScroll: true });
  }
}

function reconcile() {
  if (!available(data, order)) order.seat = null;
  for (const id of data.hidden) delete order.cart[id];
  if (!order.seat && guestView === 'menu') guestView = 'plan';
}

app.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const [action, arg] = button.dataset.action.split(':');
  let move = false,
    message = '';
  switch (action) {
    case 'list':
    case 'plan':
      list = action === 'list';
      break;
    case 'pick':
      order.seat = arg;
      break;
    case 'more':
    case 'fewer':
      order.size += action === 'more' ? 1 : -1;
      break;
    case 'at':
      order.time = times[arg];
      break;
    case 'menuStep':
      guestView = 'menu';
      move = true;
      break;
    case 'back':
      guestView = 'plan';
      move = true;
      break;
    case 'plus':
    case 'minus': {
      const n = (order.cart[arg] || 0) + (action === 'plus' ? 1 : -1);
      if (n) order.cart[arg] = n;
      else delete order.cart[arg];
      message = 'Итого ' + money(total({ ...order, prices: data.prices }));
      break;
    }
    case 'book':
      reserve(data, order);
      guestView = 'ticket';
      staffId = 0;
      move = true;
      break;
    case 'new':
      order = draft();
      guestView = 'plan';
      move = true;
      break;
    case 'cancel':
    case 'call':
      change(data, mine(data), action);
      staffId = data.visits.findIndex((v) => v.mine);
      move = true;
      break;
    case 'open':
      staffId = Number(arg);
      break;
    case 'extra':
      add(data, data.visits[staffId], arg);
      message = 'Добавлено в заказ';
      break;
    case 'seat':
    case 'serve':
    case 'close':
    case 'accept':
      change(data, data.visits[staffId], action);
      message = {
        seat: 'Гости за столом',
        serve: 'Заказ подан',
        close: 'Визит добавлен в отчёт',
        accept: 'Вызов принят',
      }[action];
      break;
    case 'report':
    case 'menu':
    case 'tables':
      ownerView = action;
      break;
    case 'toggle':
      if (data.blocked.includes(arg)) data.blocked = data.blocked.filter((id) => id !== arg);
      else data.blocked.push(arg);
      message = data.blocked.includes(arg)
        ? 'Место закрыто для новых броней'
        : 'Место открыто для бронирования';
      break;
  }
  reconcile();
  save(message);
  render(move);
});
app.addEventListener('input', (event) => {
  if (event.target.type === 'range') {
    order.strength = Number(event.target.value);
    app.querySelector('output').value = order.strength + '/10';
    for (const text of app.querySelectorAll('.bill small'))
      text.textContent = 'Крепость ' + order.strength + '/10';
  }
});
app.addEventListener('submit', (event) => {
  event.preventDefault();
  const fields = new FormData(event.target);
  const prices = Object.fromEntries(items.map(([id]) => [id, Number(fields.get(id))]));
  editMenu(
    data,
    prices,
    items.map(([id]) => id).filter((id) => !fields.getAll('show').includes(id)),
  );
  reconcile();
  save('Меню сохранено');
});
document.querySelector('#restart').onclick = () => dialog.showModal();
dialog.onclose = () => {
  if (dialog.returnValue !== 'reset') return;
  dialog.returnValue = '';
  data = initial();
  order = draft();
  guestView = 'plan';
  ownerView = 'report';
  list = false;
  staffId = 0;
  save('Пример восстановлен');
  location.hash = 'guest';
  render(true);
};
window.onhashchange = () => {
  notice.textContent = '';
  if (role() === 'staff' && mine(data)) staffId = data.visits.indexOf(mine(data));
  if (role() === 'owner') ownerView = 'report';
  render(true);
};
if (data.visits.some((v) => v.mine)) guestView = 'ticket';
render();
