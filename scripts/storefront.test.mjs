import assert from 'node:assert/strict';
import test from 'node:test';
import {
  configuredPrice,
  fetchStorefront,
  initialSelection,
  selectionValid,
  toggleModifier,
} from '../src/storefront.ts';

test('required combo choice leaves stopped defaults unselected and offers a replacement', () => {
  const product = {
    id: 'combo',
    name: 'Комбо',
    price: 25025,
    is_combo: true,
    modifier_groups: [
      {
        id: 'side',
        name: 'Гарнир',
        min: 1,
        max: 1,
        modifiers: [
          {id: 'fries', name: 'Картофель', price: 0, stopped: true, is_default: true},
          {id: 'salad', name: 'Салат', price: 3575, stopped: false},
        ],
      },
    ],
  };
  const initial = initialSelection(product);
  const [group] = product.modifier_groups;
  const [stopped, replacement] = group.modifiers;
  assert.deepEqual(initial, {side: {}});
  assert.equal(selectionValid(product, initial), false);
  assert.deepEqual(toggleModifier(initial, group, stopped), initial);
  const updated = toggleModifier(initial, group, replacement);
  assert.equal(selectionValid(product, updated), true);
  assert.equal(configuredPrice(product, updated), 28600);
});

test('storefront discards mixed section revisions and requests coherent bootstrap', async () => {
  const branch = {id: 'branch', name: 'Филиал'};
  const revisions = {branches: 'branches', stories: 'stories', menu: 'earlier', franchise: 'franchise'};
  const snapshot = {branches: [branch], selected_branch: branch, revisions};
  const calls = [];
  const result = await fetchStorefront(
    async ({path}) => {
      calls.push(path);
      if (path.includes('/manifest')) return {revisions, valid_until: '2026-12-01T10:00:00Z'};
      if (path.includes('/bootstrap')) return snapshot;
      assert.ok(path.includes('/sections/'));
      return {revision: path.includes('/menu') ? 'later' : path.split('/').at(-1).split('?')[0]};
    },
    branch.id,
    {...snapshot, revisions: {...revisions, menu: 'old'}},
  );
  assert.equal(result, snapshot);
  assert.equal(calls.at(-1), '/client/storefront/v1/bootstrap?branch_id=branch');
});
