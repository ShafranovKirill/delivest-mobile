import type {DiagnosticsConfig} from './mobileConfig';
export type ApiRequest = ReturnType<typeof diagnosticsApi>;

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
    path, method = 'GET', body, access, key, signal,
  }: {
    path: string;
    method?: string;
    body?: unknown;
    access?: string;
    key?: string;
    signal?: AbortSignal;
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
    const abort = () => timeout.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort);
    const timer = setTimeout(abort, 12_000);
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
      signal?.removeEventListener('abort', abort);
    }
  }

  return request;
}
