export const seats = [
  ['big', 'VIP большая', 15, 59, 10.6],
  ['red', 'VIP красная', 6, 20, 70],
  ['blue', 'VIP синяя', 6, 20, 87],
  ['1.1', 'Стол 1.1', 2, 42.5, 91.8],
  ['1.2', 'Стол 1.2', 4, 56.7, 91.7],
  ['1.3', 'Стол 1.3', 2, 47.9, 82.1],
  ['1.4', 'Стол 1.4', 2, 47, 73],
  ['1.5', 'Стол 1.5', 2, 44.7, 63.5],
  ['1.6', 'Стол 1.6', 4, 44.3, 53.3],
  ['1.7', 'Стол 1.7', 4, 43, 40.5],
  ['2.1', 'Стол 2.1', 4, 75.5, 91.5],
  ['2.2', 'Стол 2.2', 4, 74.9, 80.6],
  ['2.3', 'Стол 2.3', 4, 73.3, 69],
  ['2.4', 'Стол 2.4', 4, 72.2, 56.5],
  ['2.5', 'Стол 2.5', 4, 69.8, 42.2],
].map(([id, name, capacity, x, y]) => ({ id, name, capacity, x, y }));

export const times = ['18:00', '19:30', '21:00', '22:30'];
export const menu = {
  silvia: ['Nissan Silvia', 'Годжи, виноград, ванильная кола', 1000, 'Микс'],
  lancer: ['Mitsubishi Lancer', 'Гранат, персик, ваниль, корица', 1000, 'Микс'],
  tea: ['Клубничный зефир', 'Чайник · 1 л', 400, 'Чай'],
  cola: ['Rich Cola', 'Стекло · 500 мл', 200, 'Напиток'],
  water: ['Bon Aqua', 'Без газа · 500 мл', 150, 'Напиток'],
};
export const seatById = (id) => seats.find((s) => s.id === id);
export const active = (v) => v.status === 'booked' || v.status === 'seated';
export const mine = (s) => s.visits.find((v) => v.mine && active(v));

export function initial() {
  const prices = Object.fromEntries(Object.entries(menu).map(([id, item]) => [id, item[2]]));
  const visits = [
    ['Лена', '1.6', 3, 'booked', { lancer: 1, tea: 1 }],
    ['Илья', '2.3', 2, 'seated', { tea: 1, water: 1 }],
    ['Аня', '1.3', 2, 'seated', { silvia: 1, cola: 1 }],
    ['Павел', '1.5', 2, 'closed', { silvia: 1, water: 2 }],
    ['Саша', '2.2', 4, 'closed', { lancer: 2, tea: 1 }],
  ].map(([name, seat, size, status, cart], i) => ({
    name,
    seat,
    size,
    status,
    cart,
    prices: { ...prices },
    strength: 5,
    time: i < 3 ? '19:30' : '18:00',
    called: i === 2,
    served: i >= 2,
  }));
  return { visits, prices, hidden: [], blocked: [] };
}

function requireValid(value) {
  if (!value) throw new Error('Проверьте выбранное место и заказ');
}

export function available(s, { seat, size, time }) {
  return (
    Number.isInteger(size) &&
    size > 0 &&
    seatById(seat)?.capacity >= size &&
    times.includes(time) &&
    !s.blocked.includes(seat) &&
    !s.visits.some((v) => active(v) && v.seat === seat && v.time === time)
  );
}

export function reserve(s, order) {
  const { seat, size, time, cart, strength } = order;
  requireValid(!mine(s) && available(s, order));
  requireValid(Number.isInteger(strength) && strength >= 1 && strength <= 10);
  for (const [id, n] of Object.entries(cart)) {
    requireValid(
      Object.hasOwn(menu, id) && !s.hidden.includes(id) && Number.isInteger(n) && n >= 1 && n <= 9,
    );
  }
  const visit = {
    seat,
    size,
    time,
    strength,
    cart: { ...cart },
    prices: { ...s.prices },
    mine: true,
    name: 'Вы',
    status: 'booked',
    served: false,
    called: false,
  };
  s.visits.unshift(visit);
  return visit;
}

export function add(s, v, id) {
  requireValid(
    v.status === 'seated' && Object.hasOwn(menu, id) && !s.hidden.includes(id) && !(v.cart[id] >= 9),
  );
  if (!v.cart[id]) v.prices[id] = s.prices[id];
  v.cart[id] = (v.cart[id] || 0) + 1;
  v.served = false;
}

export function occupying(s, v) {
  return s.visits.find((other) => other.seat === v.seat && other.status === 'seated');
}

export function change(s, v, action) {
  if (v.status === 'booked') {
    requireValid(['seat', 'cancel'].includes(action));
    if (action === 'seat') requireValid(!occupying(s, v));
    v.status = action === 'seat' ? 'seated' : 'cancelled';
    return;
  }
  requireValid(v.status === 'seated');
  switch (action) {
    case 'call':
      requireValid(!v.called);
      v.called = true;
      break;
    case 'accept':
      requireValid(v.called);
      v.called = false;
      break;
    case 'serve':
      requireValid(!v.served && total(v) > 0);
      v.served = true;
      break;
    case 'close':
      requireValid(!v.called && (v.served || !total(v)));
      v.status = 'closed';
      break;
    default:
      throw new Error('Действие недоступно');
  }
}

export function total(v) {
  return Object.entries(v.cart).reduce((sum, [id, n]) => sum + v.prices[id] * n, 0);
}

export function stats(s) {
  const closed = s.visits.filter((v) => v.status === 'closed');
  return {
    closed: closed.length,
    amount: closed.reduce((n, v) => n + total(v), 0),
    guests: closed.reduce((n, v) => n + v.size, 0),
    seated: s.visits.filter((v) => v.status === 'seated').length,
    booked: s.visits.filter((v) => v.status === 'booked').length,
  };
}

export function editMenu(s, prices, hidden) {
  for (const id of Object.keys(menu)) {
    requireValid(Number.isInteger(prices[id]) && prices[id] >= 1 && prices[id] <= 99999);
  }
  requireValid(hidden.every((id) => Object.hasOwn(menu, id)));
  s.prices = { ...prices };
  s.hidden = [...hidden];
}
