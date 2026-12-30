import type {BranchSchedule} from './orderTime';

export type Branch = {
  id: string;
  name: string;
  slug?: string;
  is_active?: boolean;
  branch_info?: BranchSchedule & {
    address?: string | null;
    phone_number?: string | null;
    vk_url?: string | null;
    whatsapp_url?: string | null;
    instagram_url?: string | null;
    city?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    delivery?: {map_address?: boolean; address_mode_set?: boolean; show_city?: boolean} | null;
    fulfillment_methods?: string[] | null;
    online_card_prepayment?: boolean;
  };
};
export function initialStorefrontBranch(branches: Branch[], savedId: string | null) {
  const available = branches.filter(branch => branch.is_active !== false);
  return available.find(branch => branch.id === savedId) ?? available[0];
}

export type Modifier = {
  id: string;
  name: string;
  price: number;
  stopped?: boolean;
  max_quantity?: number | null;
  is_default?: boolean;
  component_product_id?: string | null;
};
export type ModifierGroup = {
  id: string;
  name: string;
  min: number;
  max: number;
  is_size?: boolean;
  modifiers: Modifier[];
};
export type Product = {
  id: string;
  name: string;
  description?: string | null;
  price: number;
  old_price?: number | null;
  photo_url?: string | null;
  photo_variants?: {width: number; url: string}[];
  stopped?: boolean;
  is_active?: boolean;
  is_combo?: boolean;
  slug?: string;
  modifier_groups?: ModifierGroup[];
};
export type Category = {id: string; name: string; products: Product[]; order?: number; is_active?: boolean};
export type Story = {
  id: string;
  text?: string | null;
  photo_url?: string | null;
  product_slug?: string | null;
  order?: number;
  is_active?: boolean;
};
export type StorefrontSnapshot = {
  branches: Branch[];
  selected_branch?: Branch | null;
  menu?: Category[];
  stories?: Story[];
  franchise?: {
    name?: string;
    logo_url?: string | null;
    logo_dark_url?: string | null;
    primary_color?: string | null;
    dark_primary_color?: string | null;
    default_theme?: 'light' | 'dark';
    address_map?: boolean | null;
  };
  revisions?: Record<string, string>;
  valid_until?: string;
};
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

export type Selection = Record<string, Record<string, number>>;

export function money(kopecks: number): string {
  return `${(kopecks / 100).toLocaleString('ru-RU', {minimumFractionDigits: 0, maximumFractionDigits: 2})} ₽`;
}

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

export function initialSelection(product: Product): Selection {
  const result: Selection = {};
  for (const group of product.modifier_groups ?? []) {
    const available = group.modifiers.filter((item) => !item.stopped);
    const defaults = available
      .filter((item) => item.is_default && (item.max_quantity ?? 1) > 0)
      .slice(0, group.max);
    result[group.id] = Object.fromEntries(defaults.map((item) => [item.id, 1]));
  }
  return result;
}

export function selectionCount(selection: Selection, group: ModifierGroup): number {
  return Object.values(selection[group.id] ?? {}).reduce((sum, value) => sum + value, 0);
}

export function toggleModifier(selection: Selection, group: ModifierGroup, modifier: Modifier): Selection {
  if (modifier.stopped || modifier.max_quantity === 0 || group.max === 0) return selection;
  const current = {...(selection[group.id] ?? {})};
  const count = selectionCount(selection, group);
  const quantity = current[modifier.id] ?? 0;
  if (group.is_size || group.max === 1) {
    if (quantity && group.min === 0) delete current[modifier.id];
    else return {...selection, [group.id]: {[modifier.id]: 1}};
  } else if (quantity) {
    if (quantity === 1) delete current[modifier.id];
    else current[modifier.id] = quantity - 1;
  } else if (count < group.max && (modifier.max_quantity ?? 1) > 0) {
    current[modifier.id] = 1;
  }
  return {...selection, [group.id]: current};
}

export function selectionValid(product: Product, selection: Selection): boolean {
  return (product.modifier_groups ?? []).every((group) => {
    const count = selectionCount(selection, group);
    return (
      count >= group.min &&
      count <= group.max &&
      group.modifiers.every((modifier) => {
        const quantity = selection[group.id]?.[modifier.id] ?? 0;
        return quantity <= (modifier.max_quantity ?? 1) && !(modifier.stopped && quantity > 0);
      })
    );
  });
}

export function configuredPrice(product: Product, selection: Selection): number {
  let price = product.price;
  for (const group of product.modifier_groups ?? []) {
    for (const modifier of group.modifiers) {
      price += (selection[group.id]?.[modifier.id] ?? 0) * modifier.price;
    }
  }
  return price;
}

export function adjustModifier(
  selection: Selection,
  group: ModifierGroup,
  modifier: Modifier,
  delta: -1 | 1,
): Selection {
  if (modifier.stopped || group.is_size || group.max === 1) return selection;
  const current = {...(selection[group.id] ?? {})};
  const quantity = current[modifier.id] ?? 0;
  const next = quantity + delta;
  if (next < 0 || next > (modifier.max_quantity ?? 1)) return selection;
  if (selectionCount(selection, group) + delta > group.max) return selection;
  if (next === 0) delete current[modifier.id];
  else current[modifier.id] = next;
  return {...selection, [group.id]: current};
}

export {fetchStorefront} from './storefrontApi.ts';
