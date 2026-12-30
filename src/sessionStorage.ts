import {device} from './platform/mobileDevice';
import {ApiError} from './mobileHttp';
import type {ApiRequest} from './mobileHttp';
import type {DiagnosticsConfig} from './mobileConfig';
export type Session = {access_token: string; refresh_token: string; client: {id: string}};

type StoredSession = {refresh: string; rotation?: string; logout?: boolean; clientId: string};

export function diagnosticStorage(config: DiagnosticsConfig) {
  const name = `${config.apiUrl}/${config.registryAppId}`;
  return {
    session: name + '/session',
    checkout: name + '/checkout',
  };
}

export async function restoreSession(request: ApiRequest, storage: string) {
  const raw = await device.read(storage);
  if (!raw) {
    return null;
  }
  const session: StoredSession = JSON.parse(raw);
  if (session.logout) {
    try {
      await request({
        path: '/client/mobile/auth/logout',
        method: 'POST',
        body: {refresh_token: session.refresh},
      });
      await device.write(storage, null);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await device.write(storage, null);
      } else {
        throw error;
      }
    }
    return null;
  }

  const rotation = session.rotation ?? await device.uuid();
  await device.write(storage, JSON.stringify({...session, rotation}));
  try {
    const result = await request<{data: Session}>({
      path: '/client/mobile/auth/refresh',
      method: 'POST',
      body: {refresh_token: session.refresh, rotation_id: rotation},
    });
    await saveSession(storage, result.data);
    return result.data;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await device.write(storage, null);
      return null;
    }
    throw error;
  }
}

export async function saveSession(storage: string, session: Session, logout = false) {
  const value: StoredSession = {refresh: session.refresh_token, clientId: session.client.id, logout};
  await device.write(storage, JSON.stringify(value));
}
