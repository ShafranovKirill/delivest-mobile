import {NativeModules} from 'react-native';

export type DiagnosticsConfig = {
  apiUrl: string;
  registryAppId: string;
  versionCode: number;
  linkHost: string;
  displayName: string;
  background: string;
  textColor: string;
  primary: string;
};

export const device = NativeModules.StageDiagnostics as {
  uuid(): Promise<string>;
  installationId(): Promise<string>;
  read(key: string): Promise<string | null>;
  write(key: string, value: string | null): Promise<void>;
  clearCookies(): Promise<void>;
  pushToken(): Promise<string | null>;
  notificationsAllowed(): Promise<boolean>;
};

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code?: string,
    public readonly details?: {attempts_left?: number; retry_after?: number},
  ) {
    super(`Сервер ответил HTTP ${status}`);
  }
}

export function diagnosticsApi(config: DiagnosticsConfig) {
  async function request<T>({
    path, method = 'GET', body, access, key,
  }: {
    path: string;
    method?: string;
    body?: unknown;
    access?: string;
    key?: string;
  }): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Delivest-App-Id': config.registryAppId,
      'X-Delivest-Version-Code': String(config.versionCode),
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (access) {
      headers.Authorization = `Bearer ${access}`;
    }
    if (key) {
      headers['Idempotency-Key'] = key;
    }
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 12_000);
    try {
      const response = await fetch(config.apiUrl + path, {
        method,
        credentials: 'include',
        signal: timeout.signal,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => undefined);
        throw new ApiError(response.status, error?.error, error?.details);
      }
      return response.status === 204 ? undefined as T : await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  return request;
}

export type Session = {access_token: string; refresh_token: string; client: {id: string}};
type StoredSession = {refresh: string; rotation?: string; logout?: boolean; clientId: string};
export type ApiRequest = ReturnType<typeof diagnosticsApi>;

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

export function targetFromLink(raw: string, linkHost: string) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.host !== linkHost) {
      return null;
    }
    const order = /^\/mobile\/orders\/[a-z\d_-]+\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/?$/i.exec(url.pathname)?.[1];
    if (order) {
      return {type: 'order' as const, id: order};
    }
    const campaign = /^\/mobile\/campaign\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.exec(url.pathname)?.[1];
    return campaign ? {type: 'campaign' as const, id: campaign} : null;
  } catch {
    return null;
  }
}
