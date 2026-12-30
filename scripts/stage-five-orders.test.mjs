import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  activeOrders, cancelOrder, guestOrderStatus, guestOrderTiming, guestPaymentStatus, orderAddressLines, orderHistory,
  orderPayment, paymentAction, paymentUrl, readOrder, subscribeToOrders, terminalOrder,
} from '../src/orders/orders.ts';

test('loads unfinished orders across branches and follows cursor beyond recent hours', async () => {
  const requests = [];
  const orderA = {id: 'first', branch_id: 'center', inserted_at: '2026-12-01T10:00:00Z'};
  const orderB = {id: 'second', branch_id: 'north'};
  const api = async ({path}) => {
    requests.push(path);
    return path.includes('cursor') ? {data: [orderA, orderB]} : {data: [orderA], next_cursor: 'a+b'};
  };
  assert.deepEqual(await activeOrders(api), [orderA, orderB]);
  assert.deepEqual(requests, ['/client/orders/active?scope=all&limit=100', '/client/orders/active?scope=all&limit=100&cursor=a%2Bb']);
});

test('an order link never substitutes a response for a different order', async () => {
  await assert.rejects(() => readOrder(async () => ({data: {id: 'different'}}), 'requested'), /Unexpected order/);
});

test('payment fallback and retry use the exact order and explicit server flags', async () => {
  const pending = {status: 'created', payment_method: 'online', awaiting_payment: true};
  assert.equal(paymentAction(pending, false), 'current');
  assert.equal(paymentAction(pending, true), null);
  assert.equal(paymentAction({...pending, payment_retry_available: true}, true), 'retry');
  assert.equal(paymentAction({...pending, saved_payment_fallback_available: true}, true), 'fallback');
  assert.equal(paymentAction({...pending, awaiting_payment: false, payment_retry_available: true}, false), null);
  assert.equal(paymentAction({...pending, status: 'cancelled'}, false), null);
  const requests = [];
  const api = async (request) => { requests.push(request); };
  await orderPayment(api, 'requested', 'retry');
  await orderPayment(api, 'requested', 'fallback');
  assert.deepEqual(requests, [
    {path: '/client/orders/requested/pay', method: 'POST', body: {retry_payment: true}},
    {path: '/client/orders/requested/pay', method: 'POST', body: {fallback_to_new_method: true}},
  ]);
});

test('only the payment provider HTTPS links and matching local demo origin can be opened', () => {
  const production = {apiUrl: 'https://api.delivest.example'};
  const local = {apiUrl: 'http://127.0.0.1:4006'};
  assert.equal(paymentUrl('https://yoomoney.ru/checkout?id=alpha', production), 'https://yoomoney.ru/checkout?id=alpha');
  assert.equal(paymentUrl('https://pay.yookassa.ru/checkout', production), 'https://pay.yookassa.ru/checkout');
  assert.equal(paymentUrl('http://127.0.0.1:4006/mobile/test-payment/id', local), 'http://127.0.0.1:4006/mobile/test-payment/id');
  for (const unsafe of ['http://yoomoney.ru/pay', 'https://evil.yoomoney.ru.test/pay', 'https://yoomoney.ru@evil.test/pay',
    'https://bad.test@yoomoney.ru/pay', 'https://@yoomoney.ru/pay', 'https://yoomoney.ru:80/pay',
    'https://yoomoney.ru\\bad.test/pay', 'https://yoomoney.ru\t/pay', 'javascript:alert(1)', 'http://127.0.0.1:4555/pay']) {
    assert.equal(paymentUrl(unsafe, local), null, unsafe);
  }
  assert.equal(paymentUrl('http://127.0.0.1:4006/pay', production), null);
});

test('socket join and canonical refresh ignore duplicate events for the same order', async () => {
  const OriginalSocket = globalThis.WebSocket;
  let connection;
  class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    constructor(url) { this.url = url; connection = this; }
    send(encoded) { this.sent = JSON.parse(encoded); }
    close() { this.closed = true; }
    deliver(message) { this.onmessage({data: JSON.stringify(message)}); }
  }
  const ready = [];
  const requests = [];
  const refreshes = [];
  globalThis.WebSocket = FakeSocket;
  const close = subscribeToOrders({
    api: async ({path}) => { requests.push(path); return {data: {token: 'token+plus'}}; },
    apiUrl: 'https://api.example.test', onReady: value => ready.push(value),
    onUpdate: id => refreshes.push(id), tokenDenied: () => false,
  });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests, ['/client/socket_token']);
    assert.equal(connection.url, 'wss://api.example.test/socket/websocket?vsn=2.0.0&token=token%2Bplus');
    connection.onopen();
    assert.deepEqual(connection.sent, ['1', '1', 'orders', 'phx_join', {}]);
    connection.deliver(['1', '1', 'orders', 'phx_reply', {status: 'ok'}]);
    assert.deepEqual(ready, [true]);
    const event = id => ['1', null, 'orders', 'order', {v: 1, order: {id, status: 'preparing'}, active: true}];
    connection.deliver(event('first'));
    connection.deliver(event('different'));
    connection.deliver(event('first'));
    assert.deepEqual(refreshes, [undefined, 'first', 'different']);
  } finally {
    close();
    globalThis.WebSocket = OriginalSocket;
  }
  assert.equal(connection.closed, true);
});

test('late event from a replaced socket cannot refresh an order', async () => {
  const OriginalSocket = globalThis.WebSocket;
  const sockets = [];
  class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    constructor() { sockets.push(this); }
    send() {}
    close() { this.closed = true; }
    deliver(packet) { this.onmessage({data: JSON.stringify(packet)}); }
  }
  globalThis.WebSocket = FakeSocket;
  const updates = [];
  const close = subscribeToOrders({
    api: async () => ({data: {token: 'one'}}), apiUrl: 'https://api.example.test',
    onReady: () => {}, onUpdate: id => updates.push(id), tokenDenied: () => false,
  });
  try {
    await new Promise(resolve => setImmediate(resolve));
    const old = sockets[0];
    old.onclose();
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.equal(sockets.length, 2);
    old.deliver(['1', null, 'orders', 'order', {v: 1, order: {id: 'stale'}}]);
    assert.deepEqual(updates, []);
    sockets[1].deliver(['2', '2', 'orders', 'phx_reply', {status: 'ok'}]);
    sockets[1].deliver(['2', null, 'orders', 'order', {v: 1, order: {id: 'fresh'}}]);
    assert.deepEqual(updates, [undefined, 'fresh']);
  } finally {
    close();
    globalThis.WebSocket = OriginalSocket;
  }
});

test('delivery details show the complete saved order address and both comments', () => {
  const response = {fulfillment_type: 'delivery', comment: 'Без лука', address: {
    formatted: 'Москва, Большая Ордынка, 1', apartment: '12', entrance: '2', floor: '4',
    intercom: '12#', comment: 'Не звонить',
  }};
  assert.deepEqual(orderAddressLines(response, 'Адрес филиала'), [
    'Москва, Большая Ордынка, 1', 'кв. 12, подъезд 2, этаж 4, домофон 12#',
    'Курьеру: Не звонить', 'Комментарий: Без лука',
  ]);
  assert.deepEqual(orderAddressLines({...response, comment: 'Не звонить'}), [
    'Москва, Большая Ордынка, 1', 'кв. 12, подъезд 2, этаж 4, домофон 12#', 'Комментарий: Не звонить',
  ]);
});

test('pickup shows the branch address and an optional order comment', () => {
  assert.deepEqual(orderAddressLines({fulfillment_type: 'pickup', address: null, comment: '  Без лука  '}, 'Адрес филиала'),
    ['Адрес филиала', 'Комментарий: Без лука']);
  assert.deepEqual(orderAddressLines({fulfillment_type: 'delivery', address: {city: 'Москва', street: 'Ордынка', house: '1'}},
    'Адрес филиала'), ['Москва, Ордынка, 1']);
});

test('cancellation and history use the scoped order path and preserve the returned status', async () => {
  const cancelled = {id: 'center/1', status: 'cancelled'};
  const completed = {id: 'north/1', status: 'completed'};
  const calls = [];
  const api = async request => {
    calls.push(request);
    return request.method === 'POST' ? {data: cancelled} : {data: [cancelled, completed], next_cursor: null};
  };
  assert.deepEqual(await cancelOrder(api, cancelled.id), cancelled);
  assert.deepEqual((await orderHistory(api, 'page+2')).data, [cancelled, completed]);
  assert.deepEqual(calls, [
    {path: '/client/orders/center%2F1/cancel', method: 'POST'},
    {path: '/client/orders?limit=6&cursor=page%2B2'},
  ]);
});

test('guest timing distinguishes an ASAP estimate from a confirmed time in the branch timezone', () => {
  const pickup = {fulfillment_type: 'pickup', estimated_ready_at: '2026-12-03T22:21:00Z'};
  assert.match(guestOrderTiming(pickup, 'Europe/Moscow'), /^Ориентировочное время · 4 дек.*01:21$/);
  assert.match(guestOrderTiming({...pickup, cook_by: '2026-12-03T22:30:00Z'}, 'Europe/Moscow'), /^Получение к 4 дек.*01:30$/);
  const delivery = {...pickup, fulfillment_type: 'delivery', promised_delivery_at: '2026-12-03T23:10:00Z'};
  assert.match(guestOrderTiming(delivery, 'Europe/Moscow'), /^Доставка до 4 дек.*02:10$/);
});

test('the created order state is independent of payment and only final states stop fallback polling', () => {
  assert.equal(guestOrderStatus('created'), 'На проверке');
  const pending = {status: 'created', payment_method: 'online', awaiting_payment: true};
  assert.equal(guestPaymentStatus(pending), 'Ожидает онлайн-оплаты');
  assert.equal(guestPaymentStatus({...pending, awaiting_payment: false}), 'Оплата подтверждена');
  assert.equal(terminalOrder(pending.status), false);
  assert.equal(terminalOrder('ready'), false);
  assert.equal(terminalOrder('cancelled'), true);
  assert.equal(terminalOrder('completed'), true);
});
