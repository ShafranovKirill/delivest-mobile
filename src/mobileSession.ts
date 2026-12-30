import {ApiError, type ApiRequest} from './mobileHttp';
import {device} from './platform/mobileDevice';
import {restoreSession, saveSession, type Session} from './sessionStorage';

export function mobileSession(
  api: ApiRequest,
  storage: string,
  clearPrivate: (clientId?: string) => Promise<void>,
) {
  let current: Session | null = null;
  let refresh: Promise<Session | null> | null = null;
  let signingOut = false;
  const logoutKey = storage + '/logout';

  async function storedOwner() {
    if (signingOut || await device.read(logoutKey)) return null;
    const raw = await device.read(storage);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    return !saved.logout && typeof saved.clientId === 'string' && typeof saved.refresh === 'string'
      ? saved.clientId : null;
  }

  async function restoreStored() {
    const logoutPending = await device.read(logoutKey);
    if (logoutPending) {
      const raw = await device.read(storage);
      if (raw) {
        const saved = JSON.parse(raw);
        if (!saved.logout) {
          await device.write(storage, JSON.stringify({...saved, logout: true}));
        }
      }
      if (!signingOut) {
        await clearPrivate(JSON.parse(logoutPending).clientId);
      }
    }
    const result = await restoreSession(api, storage);
    if (logoutPending) {
      await device.write(logoutKey, null);
    }
    return result;
  }

  function restore() {
    if (!refresh) {
      refresh = restoreStored()
        .then(async (result) => {
          const previous = current;
          current = result;
          if (!result && previous && !signingOut) {
            await clearPrivate(previous.client.id);
          }
          return result;
        })
        .finally(() => {
          refresh = null;
        });
    }
    return refresh;
  }

  async function signIn(session: Session) {
    await saveSession(storage, session);
    current = session;
  }

  async function signOut(offlineOwner?: string) {
    signingOut = true;
    try {
      const clientId = current?.client.id ?? offlineOwner;
      await device.write(logoutKey, JSON.stringify({clientId}));
      await clearPrivate(clientId);
      await refresh?.catch(() => undefined);
      current = null;
      await restore();
    } finally {
      signingOut = false;
    }
  }

  const request: ApiRequest = async <T>(options: Parameters<ApiRequest>[0]) => {
    const session = current;
    if (signingOut || !session) {
      throw new ApiError(401);
    }

    try {
      return await api<T>({...options, access: session.access_token});
    } catch (error) {
      if (
        !(error instanceof ApiError) ||
        error.status !== 401 ||
        signingOut ||
        (current && current.client.id !== session.client.id)
      ) {
        throw error;
      }

      const replacement = current === session ? await restore() : current;
      if (signingOut) {
        throw error;
      }
      if (!replacement || replacement.client.id !== session.client.id) {
        throw error;
      }
      if (options.method && options.method !== 'GET' && options.method !== 'HEAD') {
        throw error;
      }
      return api<T>({...options, access: replacement.access_token});
    }
  };

  return {restore, storedOwner, signIn, signOut, request};
}

export type Confirmation = {
  confirmation_id: string;
  mode: 'inbound' | 'flash';
  call_number: string | null;
  expires_in: number;
};

export type Challenge = Confirmation & {
  phone: string;
  expiresAt: number;
  attempts?: number;
  codeConfirmed?: boolean;
};

export async function writeChallenge(key: string, value: Challenge | null) {
  await device.write(key, value ? JSON.stringify(value) : null);
}
