import type {StorefrontSnapshot} from '../storefront';

export function readStorefrontCache(raw: string | null, registration: string, branchId: string) {
  if (!raw) return null;
  const entry = JSON.parse(raw);
  const snapshot = entry?.snapshot as StorefrontSnapshot | undefined;
  if (entry?.version !== 1 || entry.registration !== registration || !Number.isFinite(entry.savedAt) ||
      snapshot?.selected_branch?.id !== branchId || !Array.isArray(snapshot.branches) ||
      !Array.isArray(snapshot.menu) || !snapshot.revisions?.menu ||
      !snapshot.menu.every(category => category && typeof category.id === 'string' && Array.isArray(category.products))) {
    throw new Error('Сохранённое меню повреждено.');
  }
  return {snapshot, savedAt: entry.savedAt as number};
}
