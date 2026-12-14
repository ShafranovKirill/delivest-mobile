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

test('uses the branch preorder policy and counts calendar days from local midnight', () => {
  const instant = now('2026-12-01T22:00:00Z');
  for (const days of [0, 2, 30]) {
    const time = orderTimes({...moscow, preorder_days: days}, 'pickup', null, instant);
    assert.equal(time.days.length, days + 1);
    assert.equal(time.days[0].date, '2026-12-02');
    assert.equal(time.isAvailable(time.days.at(-1).date + 'T12:00:00'), true);
    const after = new Date(Date.parse(time.days.at(-1).date) + 86_400_000).toISOString().slice(0, 10);
    assert.equal(time.isAvailable(after + 'T12:00:00'), false);
  }
  assert.equal(orderTimes({...moscow, preorder_enabled: false}, 'pickup', null, instant).isAvailable('2026-12-02T12:00:00'), false);
  assert.equal(orderTimes({...moscow, preorder_enabled: false}, 'pickup', null, instant).asap, true);
});

test('preparation starts at opening and uses the quoted delivery travel time', () => {
  const instant = now('2026-12-01T06:00:00Z');
  const info = {
    ...moscow, timing_mode: 'calculated',
    working_hours: {tuesday: {enabled: true, open: '10:00', close: '22:00'}},
  };
  assert.equal(orderTimes(info, 'pickup', null, instant).days[0].slots[0].label, '10:25');
  assert.equal(orderTimes(info, 'delivery', 35, instant).days[0].slots[0].label, '11:00');
  const closed = orderTimes({...info, preorder_when_closed: false}, 'pickup', null, instant);
  assert.equal(closed.days.length, 0);
  assert.equal(closed.asap, false);
});

test('preparation takes real minutes in spring and repeated minutes belong to the first occurrence', () => {
  const berlin = {timezone: 'Europe/Berlin', timing_mode: 'calculated', kitchen_minutes: 25};
  const spring = orderTimes(berlin, 'pickup', null, now('2027-03-28T00:55:00Z'));
  assert.equal(spring.days[0].slots[0].value, '2027-03-28T03:20:00');
  assert.equal(spring.isAvailable('2027-03-28T02:30:00'), false);
  assert.equal(spring.isAvailable('2027-03-28T03:19:00'), false);
  const fall = orderTimes(berlin, 'pickup', null, now('2027-10-31T00:50:00Z'));
  assert.equal(fall.isAvailable('2027-10-31T02:30:00'), false);
  assert.equal(fall.isAvailable('2027-10-31T03:00:00'), true);
  assert.equal(orderTimes(berlin, 'pickup', null, now('2027-10-30T22:00:00Z')).isAvailable('2027-10-31T02:30:00'), true);
});

test('adjacent shifts allow preparation to continue across midnight', () => {
  const info = {
    ...moscow, timing_mode: 'calculated',
    working_hours: {tuesday: row('22:00', '00:00'), wednesday: row('00:00', '03:00')},
  };
  const time = orderTimes(info, 'pickup', null, now('2026-12-01T20:50:00Z'));
  assert.equal(time.asap, true);
  assert.equal(time.days[1].slots[0].value, '2026-12-02T00:15:00');
});

test('the first open day after a closed exception starts preparing at midnight', () => {
  const info = {
    ...moscow, timing_mode: 'calculated',
    special_hours: {'2026-12-01': {enabled: false}},
  };
  const time = orderTimes(info, 'pickup', null, now('2026-12-01T20:50:00Z'));
  assert.equal(time.asap, false);
  assert.equal(time.days[1].slots[0].value, '2026-12-02T00:25:00');
});
