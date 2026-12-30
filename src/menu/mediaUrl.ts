export function mediaUrl(url: string | null | undefined, apiUrl: string): string | undefined {
  if (!url) return undefined;
  const match = /^(https?):\/\/([^/?#]+)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(url);
  if (!match || match[2].includes('@')) return undefined;
  if (match[1].toLowerCase() === 'https') return url;
  const localApi = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(?:\/|$)/i.test(apiUrl);
  const localMedia = /^(?:localhost|127\.0\.0\.1)(:\d+)?$/i.exec(match[2]);
  if (!localApi || !localMedia) return undefined;
  return `http://127.0.0.1${localMedia[1] ?? ''}${match[3] ?? '/'}${match[4] ?? ''}${match[5] ?? ''}`;
}
