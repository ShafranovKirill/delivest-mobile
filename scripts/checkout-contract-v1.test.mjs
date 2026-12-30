import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {maxSpend, postCheckout} from '../src/cart/cart.ts';
import {orderTimes} from '../src/orderTime.ts';
import {guestOrderStatus} from '../src/orders/orders.ts';
import {ApiError} from '../src/mobileHttp.ts';

const fixture = JSON.parse(readFileSync(new URL('../contracts/checkout-v1.json', import.meta.url), 'utf8'));

test('v1 checkout replays minor-unit totals, revision and key after lost response', async () => {
  assert.equal(fixture.version, 1);
  assert.equal(fixture.money_unit, 'minor');
  const body = {...fixture.request, branch_id: 'branch', cart_id: 'cart', cook_by: null,
    address: null, cash_given: null, spend_points: null};
  assert.equal(body.expected_total, fixture.cart.total_amount);
  assert.equal(body.confirmed_payment_total, fixture.cart.total_amount);
  const cart = {...fixture.cart, id: 'cart', branch_id: 'branch'};
  assert.equal(maxSpend(cart, {loyalty: {spend_enabled: true, max_percent: fixture.rounding.max_percent}}, {enabled: true, balance: 100}), fixture.rounding.expected_points);
  assert.equal(orderTimes({timezone: fixture.time.timezone, fixed_delivery_minutes: 0}, 'pickup', null, new Date(fixture.time.instant)).days[0].date, fixture.time.branch_local.slice(0, 10));
  body.cook_by = fixture.time.cook_by;
  const operation = {owner: 'owner', branch: 'branch', key: fixture.retry.key, body};
  const calls = [];
  await assert.rejects(() => postCheckout(async input => { calls.push(input); throw new Error('lost'); }, operation));
  const receipt = await postCheckout(async input => {
    calls.push(input);
    return {data: {id: 'order', status: fixture.retry.same_order_status, total_amount: fixture.retry.same_order_total}};
  }, JSON.parse(JSON.stringify(operation)));
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(receipt.id, 'order');
  assert.equal(guestOrderStatus(fixture.retry.same_order_status), 'На проверке');
  assert.equal(calls[0].body.cart_revision, fixture.cart.revision);
  assert.equal(calls[0].key, fixture.retry.key);
  assert.equal(calls[0].body.cook_by, fixture.time.cook_by);
  assert.equal(fixture.retry.same_order_total, body.expected_total);
  await assert.rejects(() => postCheckout(async () => { throw new ApiError(409, fixture.retry.changed_payload_error); }, operation), error => error instanceof ApiError && error.status === 409 && error.code === fixture.retry.changed_payload_error);
  await assert.rejects(() => postCheckout(async () => { throw new ApiError(409, fixture.retry.stale_revision_error); }, operation), error => error instanceof ApiError && error.status === 409 && error.code === fixture.retry.stale_revision_error);
  await assert.rejects(() => postCheckout(async () => { throw new ApiError(422, fixture.retry.invalid_key_error); }, operation), error => error instanceof ApiError && error.status === 422 && error.code === fixture.retry.invalid_key_error);
});
