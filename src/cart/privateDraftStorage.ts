import {device} from '../platform/mobileDevice';
import {diagnosticStorage} from '../sessionStorage';
import type {DiagnosticsConfig} from '../mobileConfig';
import {cartStorageScope} from './cart';

const draftEpoch = new Map<string, number>();
export const currentDraftEpoch = (scope: string) => draftEpoch.get(scope) ?? 0;
const draftWrites = new Map<string, Promise<unknown>>();

export function serializeDraftWrite<T>(scope: string, operation: () => Promise<T>) {
  const prior = draftWrites.get(scope) ?? Promise.resolve();
  const next = prior.catch(() => undefined).then(operation);
  draftWrites.set(scope, next);
  void next.finally(() => {
    if (draftWrites.get(scope) === next) draftWrites.delete(scope);
  }).catch(() => undefined);
  return next;
}

export function privateStorageWriter(config: DiagnosticsConfig, owner: string) {
  const scope = cartStorageScope(config, owner);
  const epoch = draftEpoch.get(scope) ?? 0;
  return (key: string, value: string | null) => serializeDraftWrite(scope, async () => {
    if ((draftEpoch.get(scope) ?? 0) !== epoch) throw new Error('Владелец данных изменился.');
    await device.write(key, value);
  });
}

export async function clearPrivateDrafts(config: DiagnosticsConfig, owner: string) {
  const scope = cartStorageScope(config, owner);
  draftEpoch.set(scope, (draftEpoch.get(scope) ?? 0) + 1);
  await serializeDraftWrite(scope, async () => {
    await Promise.all([
      device.clearStoragePrefix(scope + '/'),
      device.write(diagnosticStorage(config).checkout + '/' + owner, null),
    ]);
  });
}
