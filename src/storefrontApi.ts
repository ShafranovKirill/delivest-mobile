import type {Category, StorefrontSnapshot, Story} from './storefront';

type Manifest = {revisions: Record<string, string>; valid_until: string};
type Section<T> = {data: T; revision: string; valid_until: string};
type StorefrontRequest = <T>(args: {path: string}) => Promise<T>;
const sections = ['branches', 'stories', 'menu', 'franchise'] as const;

export async function fetchStorefront(
  request: StorefrontRequest,
  branchId: string,
  previous: StorefrontSnapshot | null,
): Promise<StorefrontSnapshot> {
  const scope = `branch_id=${encodeURIComponent(branchId)}`;
  const bootstrap = async () => {
    const coherent = await request<StorefrontSnapshot>({path: `/client/storefront/v1/bootstrap?${scope}`});
    if (coherent.selected_branch?.id !== branchId) throw new Error('Филиал не найден');
    return coherent;
  };
  if (previous?.selected_branch?.id !== branchId) return bootstrap();
  const manifest = await request<Manifest>({path: `/client/storefront/v1/manifest?${scope}`});
  if (sections.every(name => previous.revisions?.[name] === manifest.revisions[name])) {
    return {...previous, revisions: manifest.revisions, valid_until: manifest.valid_until};
  }
  const entries = await Promise.all(
    sections.map(async (name) => {
      if (previous.revisions?.[name] === manifest.revisions[name]) return [name, undefined] as const;
      const response = await request<Section<unknown>>({
        path: `/client/storefront/v1/sections/${name}?${scope}`,
      });
      return [name, response] as const;
    }),
  );
  const received = Object.fromEntries(entries) as Record<
    (typeof sections)[number],
    Section<unknown> | undefined
  >;
  const changedDuringFetch = sections.some(
    (name) => received[name] && received[name]!.revision !== manifest.revisions[name],
  );
  const after = await request<Manifest>({path: `/client/storefront/v1/manifest?${scope}`});
  if (changedDuringFetch || sections.some((name) => after.revisions[name] !== manifest.revisions[name])) {
    return bootstrap();
  }
  if (received.branches) return bootstrap();
  const branches = previous.branches;
  const selected = previous.selected_branch;
  if (!selected) throw new Error('Филиал не найден');
  return {
    branches: branches ?? [],
    selected_branch: selected,
    stories: (received.stories?.data ?? previous?.stories ?? []) as Story[],
    menu: (received.menu?.data ?? previous?.menu ?? []) as Category[],
    franchise: (received.franchise?.data ?? previous?.franchise) as StorefrontSnapshot['franchise'],
    revisions: manifest.revisions,
    valid_until: manifest.valid_until,
  };
}
