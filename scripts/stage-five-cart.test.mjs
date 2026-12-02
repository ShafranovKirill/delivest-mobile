import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  cartQuantityLabel, changeDraft, checkoutAddress, checkoutStorageKey, draftIdentity, draftTotals, emptyDraft, postCheckout, promoErrorMessage, promoMutation, reconcileLine,
  recoverCheckout, repeatOrderNotices, resolveCartAddition, serverLine, validPending,
} from '../src/stageFiveCart.ts';

const modifiers = [{id: 'size', quantity: 1}, {id: 'cheese', quantity: 2}];
const item = {
  key: 'cart-key', product_id: 'pizza', name: 'Пицца', price: 60000,
  quantity: 2, total_price: 120000, modifiers,
};
const cart = {id: 'cart', revision: 'r1', branch_id: 'branch', items: [item],
  total_amount: 120000, subtotal_amount: 120000, discount_amount: 0};

test('cart and checkout share the Russian count label without Intl.PluralRules', () => {
  assert.deepEqual([0, 1, 4, 11, 12, 21, 24].map(cartQuantityLabel),
    ['0 товаров', '1 товар', '4 товара', '11 товаров', '12 товаров', '21 товар', '24 товара']);
});

test('restored draft differentiates modifiers, sizes and loyalty goods', () => {
  const size = {...serverLine(item), quantity: 1};
  const noCheese = {...serverLine({...item, modifiers: [{id: 'size', quantity: 1}]}), quantity: 1};
  const points = {...serverLine({...item, stars: true}), quantity: 1};
  const draft = [size, noCheese, points].reduce(changeDraft, emptyDraft());
  assert.equal(draft.lines.length, 3);
  assert.equal(draft.targets.length, 3);
  assert.equal(draftIdentity('pizza', modifiers), draftIdentity('pizza', modifiers.toReversed()));
});

test('server image and modifier labels survive draft mapping without changing line identity', () => {
  const withPhoto = {...item, image_url: '/images/pizza.webp', modifiers: [{id: 'cheese', name: 'Сыр', quantity: 2}]};
  const line = serverLine(withPhoto);
  assert.equal(line.image_url, '/images/pizza.webp');
  assert.deepEqual(line.modifierNames, ['Сыр × 2']);
  assert.equal(line.id, draftIdentity('pizza', [{id: 'cheese', quantity: 2}]));
});

test('repeat reports the missing size and repriced addition without treating gifts as goods', () => {
  const small = [{id: 'small', name: 'Маленькая', quantity: 1}];
  const large = [{id: 'large', name: 'Большая', quantity: 1}];
  const largeInCart = {...item, key: 'large-pizza', quantity: 1, modifiers: large};
  const before = {...cart, items: [item, largeInCart]};
  const after = {...cart, items: [
    item, largeInCart,
    {...item, key: 'small-pizza', quantity: 1, price: 52000, modifiers: small},
    {...item, key: 'new-gift', name: 'Новый подарок', gift: true, quantity: 1},
  ]};
  const order = {items: [
    {product_id: 'pizza', title: 'Пицца', price: 43000, base_price: 49000, quantity: 1,
      modifiers: [{...small[0], id: 'snapshot-small', modifier_id: 'small'}]},
    {product_id: 'pizza', title: 'Пицца', price: 60000, quantity: 1,
      modifiers: [{...large[0], id: 'snapshot-large', modifier_id: 'large'}]},
    {product_id: 'old-gift', title: 'Старый подарок', price: 0, quantity: 1, gift: true},
  ]};
  assert.deepEqual(repeatOrderNotices(order, before, after), [
    'Пицца · Маленькая · изменилась цена', 'Пицца · Большая · пропущено: 1', 'Новый подарок · добавлен подарок',
  ]);
});

test('a durable relative add is resolved against current server quantity once and tolerates a lost mutation reply', async () => {
  const target = resolveCartAddition(cart, {...serverLine(item), quantity: 1, pendingAdd: 1});
  assert.equal(target.quantity, 3);
  const updated = {...cart, items: [{...item, quantity: 3}]};
  const calls = [];
  const api = async request => { calls.push(request); return {data: updated}; };
  assert.equal(await reconcileLine(api, cart, target), updated);
  await reconcileLine(api, updated, target);
  assert.deepEqual(calls, [
    {path: '/client/cart/cart/items/pizza', method: 'POST', body: {quantity: 1, modifiers}},
  ]);
});

test('removes only the selected quantity and uses the server configuration key', async () => {
  const target = {...serverLine(item), quantity: 1};
  const updated = {...cart, items: [{...item, quantity: 1}]};
  const calls = [];
  await reconcileLine(async request => { calls.push(request); return {data: updated}; }, cart, target);
  assert.deepEqual(calls, [{path: '/client/cart/cart/items/cart-key', method: 'DELETE'}]);
});

test('checkout replay preserves owner, branch, revision, request body and key and reads canonical payment response', async () => {
  const config = {apiUrl: 'https://test.delivest.example', registryAppId: 'reg'};
  const body = {branch_id: 'branch', cart_id: 'cart', cart_revision: 'r1', expected_total: 4000,
    confirmed_payment_total: 6000, fulfillment_type: 'delivery', cook_by: null, payment_method: 'online',
    address: {street: 'Ленина', house: '1'}, cash_given: null, spend_points: null, save_payment_method: true};
  const operation = {owner: 'owner', branch: 'branch', key: 'key', body};
  const saved = JSON.parse(JSON.stringify(operation));
  assert.equal(validPending(saved, 'owner'), true);
  assert.equal(validPending(saved, 'another'), false);
  assert.notEqual(checkoutStorageKey(config, 'owner'), checkoutStorageKey(config, 'another'));
  const calls = [];
  await assert.rejects(() => postCheckout(async input => { calls.push(input); throw new Error('lost'); }, operation));
  const result = await postCheckout(async input => {
    calls.push(input);
    return {data: {id: 'same', payment: {confirmation_url: 'https://bank.example/same'}}};
  }, saved);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(result, {id: 'same', url: 'https://bank.example/same'});
});

test('unknown checkout recovery selects only the branch and exact original operation key', async () => {
  const operation = {owner: 'owner', branch: 'branch', key: 'key', body: {branch_id: 'branch'}};
  const calls = [];
  const found = await recoverCheckout(async input => {
    calls.push(input);
    return {data: {id: 'same'}};
  }, operation);
  assert.deepEqual(calls, [{path: '/client/orders/recovery?branch_id=branch', key: 'key'}]);
  assert.deepEqual(found, {id: 'same', url: null});
  await assert.rejects(() => recoverCheckout(async () => { throw new Error('not found'); }, operation));
});

test('delivery checkout sends address details while pickup sends no address', () => {
  const fields = {street: 'Ордынка', house: '1', apartment: '12', entrance: '2', floor: '4',
    intercom: '12#', comment: 'Не звонить', latitude: 55.74, longitude: 37.62};
  assert.deepEqual(checkoutAddress({id: 'home', label: 'Дом', ...fields}), fields);
  assert.equal(checkoutAddress(null), null);
});

test('promo changes trim input and removal sends no body', () => {
  assert.deepEqual(promoMutation('  Qa10  '), {method: 'POST', body: {code: 'Qa10'}});
  assert.deepEqual(promoMutation(null), {method: 'DELETE'});
});

test('promo feedback distinguishes common validation failures and allows retry on an unknown error', () => {
  assert.match(promoErrorMessage(false, 'promo_not_found'), /не найден/);
  assert.match(promoErrorMessage(false, 'promo_inactive'), /отключён/);
  assert.match(promoErrorMessage(false, 'promo_expired'), /истёк/);
  assert.match(promoErrorMessage(false, 'promo_code_used'), /лимит/i);
  assert.match(promoErrorMessage(false, 'unexpected'), /проверьте код/i);
  assert.match(promoErrorMessage(true), /убрать.*попробуйте/i);
});

test('offline totals use current quantities and omit stale discounts and rewards', () => {
  const line = {...serverLine(item), price: 59000, quantity: 1};
  const priced = {...cart, total_amount: 59000, discount_amount: 1000};
  const draft = {cart: priced, lines: [line], targets: []};
  const changed = changeDraft(draft, {...line, quantity: 2});
  assert.deepEqual(draftTotals(changed), {cart: null, total: 118000, preliminary: true});
  assert.equal(draftTotals(changeDraft(changed, {...line, quantity: 0})).total, 0);
  assert.deepEqual(draftTotals(draft), {cart: priced, total: 59000, preliminary: false});
});
