import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, reserve, change, add, total, stats, available, editMenu } from './model.mjs';

const order = { seat: 'blue', time: '19:30', size: 3, cart: { silvia: 1, cola: 2 }, strength: 6 };

test('availability respects capacity, blocked rooms, reservations and time', () => {
  const s = initial();
  assert.ok(available(s, order));
  assert.ok(!available(s, { ...order, size: 7 }));
  s.blocked.push('blue');
  assert.ok(!available(s, order));
  s.blocked = [];
  const v = reserve(s, order);
  assert.ok(!available(s, order));
  assert.ok(available(s, { ...order, time: '21:00' }));
  assert.throws(() => reserve(s, order));
  change(s, v, 'cancel');
  assert.ok(available(s, order));
});

test('one guest booking, with a price snapshot and an up-to-date owner report', () => {
  const s = initial();
  const before = stats(s);
  const v = reserve(s, order);
  assert.ok(v);
  assert.throws(() => reserve(s, { ...order, seat: 'red' }));
  assert.equal(total(v), 1400);
  editMenu(s, { ...s.prices, cola: 320 }, []);
  assert.equal(total(v), 1400);
  assert.throws(() => change(s, v, 'close'));
  change(s, v, 'seat');
  assert.throws(() => change(s, v, 'cancel'));
  change(s, v, 'call');
  assert.ok(v.called);
  change(s, v, 'accept');
  assert.ok(!v.called);
  change(s, v, 'serve');
  assert.equal(stats(s).amount, before.amount);
  change(s, v, 'close');
  assert.equal(stats(s).amount, before.amount + 1400);
  assert.equal(stats(s).closed, before.closed + 1);
  assert.throws(() => change(s, v, 'close'));
  const next = reserve(s, order);
  assert.equal(total(next), 1640);
});

test('a guest can book without an order and staff can add items afterwards', () => {
  const s = initial();
  const v = reserve(s, { ...order, cart: {} });
  assert.equal(total(v), 0);
  change(s, v, 'seat');
  add(s, v, 'cola');
  assert.equal(total(v), 200);
  change(s, v, 'serve');
  add(s, v, 'tea');
  assert.equal(v.served, false);
  change(s, v, 'serve');
  change(s, v, 'close');
  assert.throws(() => add(s, v, 'cola'));
});

test('menu validation is atomic and stops hidden items reaching a new order', () => {
  const s = initial();
  const old = structuredClone(s);
  assert.throws(() => editMenu(s, { ...s.prices, cola: -1 }, ['tea']));
  assert.deepEqual(s, old);
  editMenu(s, s.prices, ['cola']);
  assert.throws(() => reserve(s, order));
  assert.equal(s.visits.length, old.visits.length);
});

test('one table cannot have two seated parties, even for consecutive reservations', () => {
  const s = initial();
  const v = reserve(s, { ...order, seat: '1.6', time: '21:00' });
  const earlier = s.visits.find((x) => x.seat === '1.6' && x !== v);
  change(s, earlier, 'seat');
  assert.throws(() => change(s, v, 'seat'));
  change(s, earlier, 'serve');
  change(s, earlier, 'close');
  change(s, v, 'seat');
  assert.equal(v.status, 'seated');
});
