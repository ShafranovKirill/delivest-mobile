import assert from 'node:assert/strict';
import {test} from 'node:test';
import {targetFromLink} from '../src/mobileLinks.ts';

const id = '04b11004-f5d4-4a71-ac04-6e60314e48c0';
const host = 'demo-a.example';
const origin = 'https://' + host;

test('matches payment return and campaign as different targets', () => {
  assert.deepEqual(targetFromLink(origin + '/mobile/orders/demo-north/' + id, host), {type: 'order', id});
  assert.deepEqual(targetFromLink(origin + '/mobile/campaign/' + id, host), {type: 'campaign', id});
  assert.equal(targetFromLink(origin + '/mobile/campaign/' + id + '?guest=other', host), null);
  assert.equal(targetFromLink(origin + '/mobile/campaign/' + id + '#cart', host), null);
});

test('accepts web checkout and canonical product routes with branch context', () => {
  assert.deepEqual(targetFromLink(origin + '/demo-north/checkout', host), {type: 'cart', branch: 'demo-north'});
  assert.deepEqual(targetFromLink(origin + '/demo-north/product/margherita', host), {type: 'product', branch: 'demo-north', key: 'margherita'});
  assert.deepEqual(targetFromLink(origin + '/demo-north?product=margherita&utm_source=web', host), {type: 'product', branch: 'demo-north', key: 'margherita'});
  assert.equal(targetFromLink(origin + '/demo-north?product=margherita&product=pizza', host), null);
});

test('rejects foreign authorities, credentials, malformed IDs and arbitrary screens', () => {
  for (const raw of [
    'https://demo-b.example/demo-north/checkout',
    'http://' + host + '/demo-north/checkout',
    'https://guest@' + host + '/demo-north/checkout',
    origin + ':444/demo-north/checkout',
    origin + '/demo-north/product/..',
    origin + '/demo-north/product/%2f..',
    origin + '/demo-north/notification-channels',
    origin + '/mobile/orders/demo-north/incomplete',
  ]) assert.equal(targetFromLink(raw, host), null, raw);
});
