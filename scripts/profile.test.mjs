import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deleteProfileAddress, getProfileAddresses, saveProfileAddress} from '../src/profile/profile.ts';

test('profile creates, edits and deletes only the selected address', async () => {
  const details = {
    formatted: 'Москва, Большая Ордынка, 1', street: 'Большая Ордынка', house: '1',
    apartment: '12', entrance: '2', floor: '4', intercom: '12#', comment: 'Не звонить',
    latitude: 55.74, longitude: 37.62,
  };
  const id = 'address/1';
  const selected = {...details, id};
  const calls = [];
  const api = async request => {
    calls.push(request);
    if (request.method === 'POST' || request.method === 'PUT') return {data: {...request.body, id}};
    if (!request.method) return {data: [selected]};
  };

  assert.deepEqual(await saveProfileAddress(api, details), selected);
  const [restored] = await getProfileAddresses(api);
  const updated = {...details, apartment: '27'};
  assert.deepEqual(await saveProfileAddress(api, {...restored, apartment: '27'}), {...updated, id});
  await deleteProfileAddress(api, restored.id);
  assert.deepEqual(calls, [
    {path: '/client/addresses', method: 'POST', body: details},
    {path: '/client/addresses'},
    {path: '/client/addresses/address%2F1', method: 'PUT', body: updated},
    {path: '/client/addresses/address%2F1', method: 'DELETE'},
  ]);
});
