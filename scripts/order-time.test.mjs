import test from 'node:test';
import assert from 'node:assert/strict';
import {branchHoursToday, branchNotice, orderTimes} from '../src/orderTime.ts';

const row = (open, close, order_until) => ({enabled: true, open, close, order_until});
const now = value => new Date(value);
const moscow = {timezone: 'Europe/Moscow', fixed_delivery_minutes: 60};

test('storefront notices distinguish closing, intake cutoff and pause in the branch timezone', () => {
  const info = {
    ...moscow,
    working_hours: {tuesday: row('09:00', '22:00', '21:00'), wednesday: row('10:00', '22:00')},
  };
  assert.equal(branchNotice(info, now('2026-12-01T17:59:00Z')), null);
  assert.equal(branchNotice(info, now('2026-12-01T18:00:00Z')).state, 'cutoff');
  assert.equal(branchNotice(info, now('2026-12-01T19:00:00Z')).description, 'Завтра откроемся в 10:00');
  const notice = branchNotice({...info, intake: {
    mode: 'paused', until: '2026-12-01T18:00:00Z', reason: 'Настраиваем кухню',
  }}, now('2026-12-01T17:00:00Z'));
  assert.deepEqual(notice, {state: 'paused', description: 'До 21:00', reason: 'Настраиваем кухню'});
});

test('keeps ASAP available after closing until the branch cutoff, even with a later ETA', () => {
  const info = {...moscow, working_hours: {tuesday: row('09:00', '21:00', '22:30')}};
  const before = orderTimes(info, 'delivery', null, now('2026-12-01T19:25:00Z'));
  const atCutoff = orderTimes(info, 'delivery', null, now('2026-12-01T19:30:00Z'));
  assert.equal(before.isAvailable(null), true);
  assert.equal(before.estimate, '23:30');
  assert.equal(atCutoff.isAvailable(null), false);
  assert.equal(atCutoff.isAvailable('2026-12-01T22:30:00'), false);
});

test('uses the preceding workday for overnight pickup and allows a tomorrow preorder', () => {
  const info = {
    ...moscow,
    working_hours: {
      tuesday: row('22:00', '03:00'),
      wednesday: row('10:00', '22:00'),
      thursday: row('10:00', '22:00'),
    },
  };
  const time = orderTimes(info, 'pickup', null, now('2026-12-01T22:00:00Z'));
  assert.equal(time.estimate, '01:30');
  assert.equal(time.isAvailable('2026-12-02T02:45:00'), true);
  assert.equal(time.isAvailable('2026-12-02T03:00:00'), false);
  assert.equal(time.isAvailable('2026-12-02T10:30:00'), true);
  assert.equal(time.isAvailable('2026-12-02T10:00:00'), false);
  assert.equal(time.isAvailable('2026-12-03T10:30:00'), true);
});

test('rechecks special dates and pauses so obsolete time choices cannot pass', () => {
  const instant = now('2026-12-01T07:00:00Z');
  const info = {...moscow, working_hours: {tuesday: row('09:00', '22:00')}};
  const normal = orderTimes(info, 'pickup', null, instant);
  const shortened = {
    ...info,
    special_hours: {'2026-12-01': row('09:00', '14:00', '13:00')},
  };
  assert.equal(normal.isAvailable('2026-12-01T13:15:00'), true);
  assert.equal(orderTimes(shortened, 'pickup', null, instant).isAvailable('2026-12-01T13:15:00'), false);
  assert.equal(branchHoursToday(shortened, instant).order_until, '13:00');
  const paused = orderTimes({...shortened, intake: {mode: 'paused'}}, 'pickup', null, instant);
  assert.equal(paused.asap, false);
  assert.equal(paused.days.every(day => day.times.length === 0), true);
});

test('honors the branch timezone and uses quoted travel time only in calculated mode', () => {
  const instant = now('2026-12-01T07:00:00Z');
  const info = {...moscow, timing_mode: 'calculated', kitchen_minutes: 25, packing_minutes: 5};
  assert.equal(orderTimes(info, 'delivery', 50, instant, 20).estimate, '11:10');
  assert.equal(orderTimes(info, 'pickup', 50, instant).estimate, '10:30');
  assert.equal(orderTimes({...info, timezone: 'Asia/Yekaterinburg'}, 'pickup', 50, instant).estimate, '12:30');
});

test('a 24-hour branch keeps ASAP available across local midnight', () => {
  const time = orderTimes(moscow, 'delivery', null, now('2026-12-01T20:45:00Z'));
  assert.equal(time.asap, true);
  assert.equal(time.estimate, '00:50');
  assert.equal(time.isAvailable('2026-12-02T00:45:00'), true);
});

test('maintenance from the branch bootstrap hides available order times', () => {
  const time = orderTimes({...moscow, maintenance: {enabled: true}}, 'pickup', null, now('2026-12-01T10:00:00Z'));
  assert.equal(time.maintenance, true);
  assert.equal(time.isAvailable(null), false);
  assert.equal(time.days.every(day => day.times.length === 0), true);
});
