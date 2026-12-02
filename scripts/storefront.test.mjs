import assert from 'node:assert/strict';
import test from 'node:test';
import {
  configuredPrice,
  fetchStorefront,
  initialStorefrontBranch,
  initialSelection,
  selectionValid,
  readStorefrontCache,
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

test('keeps the full selected schedule on unchanged branches and reloads it when the branch revision changes', async () => {
  const branch = {id: 'branch', name: 'Филиал'};
  const revisions = {branches: 'old', stories: 'stories', menu: 'menu', franchise: 'franchise'};
  const selected = {...branch, branch_info: {delivery: {map_address: false}, delivery_time: 25}};
  const snapshot = {branches: [branch], selected_branch: selected, revisions};
  const unchanged = await fetchStorefront(async ({path}) => {
    assert.match(path, /\/manifest/);
    return {revisions, valid_until: '2026-12-01T10:00:00Z'};
  }, branch.id, snapshot);
  assert.equal(unchanged.selected_branch, selected);

  const changedRevisions = {...revisions, branches: 'new'};
  const newSnapshot = {...snapshot, revisions: changedRevisions,
    selected_branch: {...selected, branch_info: {...selected.branch_info, delivery_time: 40}}};
  const changed = await fetchStorefront(async ({path}) => {
    if (path.includes('/manifest')) return {revisions: changedRevisions};
    if (path.includes('/bootstrap')) return newSnapshot;
    return {data: [branch], revision: 'new'};
  }, branch.id, snapshot);
  assert.equal(changed.selected_branch.branch_info.delivery_time, 40);
});

test('storefront restores a saved branch and falls back when it is unavailable', () => {
  const center = {id: 'center', name: 'Центр'};
  const north = {id: 'north', name: 'Север', is_active: true};
  const closed = {id: 'closed', name: 'Закрытый филиал', is_active: false};
  const branches = [closed, center, north];
  assert.equal(initialStorefrontBranch(branches, 'north'), north);
  assert.equal(initialStorefrontBranch(branches, 'closed'), center);
  assert.equal(initialStorefrontBranch(branches, 'removed'), center);
  assert.equal(initialStorefrontBranch([closed], null), undefined);
});

test('disk catalog must match the registration, branch and supported format', () => {
  const branch = {id: 'branch', name: 'Филиал'};
  const snapshot = {branches: [branch], selected_branch: branch, menu: [], revisions: {menu: 'first'}};
  const record = JSON.stringify({version: 1, registration: 'app-a', savedAt: 123, snapshot});
  assert.deepEqual(readStorefrontCache(record, 'app-a', branch.id), {snapshot, savedAt: 123});
  assert.equal(readStorefrontCache(null, 'app-a', branch.id), null);
  assert.throws(() => readStorefrontCache(record, 'app-b', branch.id));
  assert.throws(() => readStorefrontCache(record, 'app-a', 'another-branch'));
  assert.throws(() => readStorefrontCache('{"version":2}', 'app-a', branch.id));
});
