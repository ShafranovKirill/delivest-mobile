import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  addressAt, cartChanges, deliverySettings, fulfillmentMethods, getQuote, hasPoint, loadCart,
  formatDeliveryAddress, splitStreetLine, storeAddress, suggestionsFor, updateCartMode,
} from '../src/fulfillment.ts';

test('checkout preserves house and apartment details from the combined street field', () => {
  const street = splitStreetLine('Софийская наб., д. 34 стр. 4');
  assert.deepEqual(street, {street: 'Софийская наб.', house: '34 стр. 4'});
  assert.deepEqual(splitStreetLine('Улица 1905 года'), {street: 'Улица 1905 года', house: null});
  assert.equal(formatDeliveryAddress({...street, label: '', latitude: null, longitude: null, apartment: '12'}),
    'Софийская наб., д. 34 стр. 4, кв. 12');
});

test('branch modes and map requirement follow the response and franchise settings', () => {
  const branch = {id: 'center', name: 'Центр', branch_info: {
    fulfillment_methods: ['pickup', 'dine_in'],
    delivery: {map_address: false, show_city: true, address_mode_set: true},
  }};
  assert.deepEqual(fulfillmentMethods(branch), ['pickup', 'dine_in']);
  assert.deepEqual(deliverySettings(branch, true), {
    mapAddress: false, requiresCoordinates: false, showCity: true,
  });
  assert.equal(deliverySettings(undefined, true).requiresCoordinates, true);
});

test('delivery quote sends only applicable points and keeps official server terms', async () => {
  const area = {status: 'below_minimum', price: null, min_order: 80000, free_from: 120000, minutes: 45, zone_name: 'Центр'};
  const calls = [];
  const api = async (input) => { calls.push(input); return {data: area}; };
  const address = {label: 'Пушкина 1', latitude: 55.5, longitude: 38.2};
  assert.deepEqual(await getQuote(api, 'center', address, 40000, true), area);
  await getQuote(api, 'center', address, 40000, false);
  assert.deepEqual(calls.map(({path}) => path), [
    '/client/delivery/quote?branch_id=center&subtotal=40000&latitude=55.5&longitude=38.2',
    '/client/delivery/quote?branch_id=center&subtotal=40000',
  ]);
});

test('suggestion and map use the same normalized printable address without moving the chosen point', async () => {
  const calls = [];
  const match = {value: 'ул Пушкина, д 1', street: 'ул Пушкина', house: '1', latitude: 55.4, longitude: 38.4};
  const api = async ({path}) => { calls.push(path); return {data: [match]}; };
  assert.equal((await suggestionsFor(api, ' пуш ', 'Москва'))[0].label, match.value);
  const pointAddress = await addressAt(api, 55.5, 38.5);
  assert.equal(pointAddress.latitude, 55.5);
  assert.equal(pointAddress.longitude, 38.5);
  assert.equal(hasPoint(pointAddress), true);
  assert.match(calls[0], /query=%D0%BF%D1%83%D1%88&city_boost=/);
});

test('saved address preserves structured components and updates with the right method', async () => {
  const address = {id: 'existing', label: 'Доставка', street: 'Пушкина', house: '1',
    apartment: '23', floor: '4', entrance: '2', intercom: '23', latitude: null, longitude: null};
  const calls = [];
  await storeAddress(async (input) => {
    calls.push(input);
    return {data: address};
  }, address);
  assert.equal(calls[0].path, '/client/addresses/existing');
  assert.equal(calls[0].method, 'PUT');
  assert.equal(calls[0].body.apartment, '23');
  assert.equal(calls[0].body.formatted, 'Доставка');
});

test('switches context on selected branch cart and reports differences without placing an order', async () => {
  const previous = {id: 'old', total_amount: 75000, items: [
    {key: 'gone', product_id: 'gone', name: 'Маргарита', quantity: 1, total_price: 75000},
  ]};
  const next = {id: 'new', total_amount: 85000, fulfillment_type: 'pickup', items: [
    {key: 'new', product_id: 'new', name: 'Пепперони', quantity: 1, total_price: 85000},
  ]};
  const calls = [];
  const api = async (input) => { calls.push(input); return {data: input.method ? {...next, fulfillment_type: 'delivery'} : next}; };
  const branchCart = await loadCart(api, 'north', true);
  const repriced = await updateCartMode(api, branchCart, 'delivery');
  assert.deepEqual(calls, [
    {path: '/client/cart?branch_id=north&force=true'},
    {path: '/client/cart/new/context', method: 'PUT', body: {fulfillment_type: 'delivery'}},
  ]);
  assert.match(cartChanges(previous, repriced).join(' '), /Маргарита.*Пепперони.*850/);
  assert.deepEqual(cartChanges(repriced, {...repriced}), []);
});
