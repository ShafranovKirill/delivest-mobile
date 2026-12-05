import type {ApiRequest} from '../diagnosticsApi';
import type {Branch} from '../storefront';

export type Mode = 'delivery' | 'pickup' | 'dine_in';
export type Address = {
  id?: string;
  label: string;
  latitude: number | null;
  longitude: number | null;
  city?: string | null;
  street?: string | null;
  house?: string | null;
  apartment?: string | null;
  floor?: string | null;
  entrance?: string | null;
  intercom?: string | null;
  comment?: string | null;
  formatted?: string | null;
  fias_id?: string | null;
  postal_code?: string | null;
  district?: string | null;
  geo_precision?: number | null;
};
type WireAddress = Omit<Address, 'label'> & {label?: string | null; value?: string};

export function formatDeliveryAddress(address: Address | null | undefined) {
  if (!address) return '';
  return [
    address.street || address.label,
    address.house && `д. ${address.house}`,
    address.apartment && `кв. ${address.apartment}`,
    address.entrance && `подъезд ${address.entrance}`,
    address.floor && `этаж ${address.floor}`,
  ].filter(Boolean).join(', ');
}

export function splitStreetLine(value: string) {
  const line = value.trim();
  const house = /^(.*?)(?:,\s*|\s+)(?:д(?:ом)?\.?\s*)?(\d[0-9a-zа-яё/-]*(?:\s+(?:корп\.?|стр\.?)\s*\d+[a-zа-яё]?)?)$/i.exec(line);
  return house ? {street: house[1].trim(), house: house[2]} : {street: line, house: null};
}

export type DeliveryQuote = {
  status: 'ok' | 'below_minimum' | 'outside_zones' | 'no_coordinates';
  price: number | null;
  min_order: number | null;
  free_from: number | null;
  minutes: number | null;
  zone_id?: string | null;
  zone_name?: string | null;
  zone_color?: string | null;
};

export type FulfillmentChoice = {
  branchId: string;
  mode: Exclude<Mode, 'dine_in'>;
  address: Address | null;
  quote: DeliveryQuote | null;
};

export function encodeFulfillmentChoice(choice: FulfillmentChoice) {
  if (choice.mode === 'pickup') return JSON.stringify({mode: 'pickup'});
  return choice.address?.id ? JSON.stringify({mode: 'delivery', addressId: choice.address.id}) : null;
}

export async function restoreFulfillmentChoice(
  branchId: string, raw: string | null, loadAddresses: () => Promise<Address[]>,
): Promise<FulfillmentChoice | null> {
  let saved: {mode?: unknown; addressId?: unknown} | null;
  try {
    saved = raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
  if (saved?.mode === 'pickup') return {branchId, mode: 'pickup', address: null, quote: null};
  if (saved?.mode !== 'delivery' || typeof saved.addressId !== 'string' || !saved.addressId) return null;
  const address = (await loadAddresses()).find(item => item.id === saved.addressId);
  return address ? {branchId, mode: 'delivery', address, quote: null} : null;
}

export type CartLine = {key?: string; product_id: string; name: string; quantity: number; total_price: number; unavailable?: boolean; stopped?: boolean};
export type FulfillmentCart = {
  id: string;
  revision?: string;
  total_amount: number;
  prep_minutes?: number | null;
  fulfillment_type?: Mode | null;
  items: CartLine[];
};

type Envelope<T> = {data: T};

function query(path: string, values: Record<string, string | number | null | undefined>) {
  const params = Object.entries(values)
    .filter((entry) => entry[1] !== null && entry[1] !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`);
  return `${path}?${params.join('&')}`;
}

export function asAddress(value: WireAddress): Address {
  const {value: formattedValue, ...address} = value;
  return {
    ...address,
    label: formattedValue || address.formatted || [address.street, address.house].filter(Boolean).join(', ') || address.label || 'Адрес',
    latitude: address.latitude ?? null,
    longitude: address.longitude ?? null,
  };
}

export function hasPoint(address: Address): boolean {
  const {latitude, longitude} = address;
  return latitude != null && longitude != null &&
    Number.isFinite(latitude) && Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

export function deliverySettings(branch: Branch | null | undefined, addressMap?: boolean | null) {
  const settings = branch?.branch_info?.delivery;
  return {
    mapAddress: settings?.map_address !== false,
    requiresCoordinates: settings?.map_address !== false && (addressMap === true || settings?.address_mode_set === true),
    showCity: settings?.map_address === false && settings.show_city === true,
  };
}

export function fulfillmentMethods(branch: Branch | null | undefined): Mode[] {
  const methods = branch?.branch_info?.fulfillment_methods;
  return (['delivery', 'pickup', 'dine_in'] as const).filter((mode) =>
    methods ? methods.includes(mode) : mode !== 'dine_in',
  );
}

export async function suggestionsFor(api: ApiRequest, text: string, city?: string | null) {
  const result = await api<Envelope<WireAddress[]>>({
    path: query('/client/geo/suggest', {query: text.trim(), city_boost: city || null}),
  });
  return result.data.map(asAddress);
}

export async function addressAt(api: ApiRequest, latitude: number, longitude: number) {
  const result = await api<Envelope<WireAddress[]>>({
    path: query('/client/geo/reverse', {latitude, longitude}),
  });
  const resultAddress = result.data.find((item) => item.street && item.house);
  if (!resultAddress) return null;
  return asAddress({...resultAddress, latitude, longitude});
}

export async function getSavedAddresses(api: ApiRequest) {
  const result = await api<Envelope<WireAddress[]>>({path: '/client/addresses'});
  return result.data.map(asAddress);
}

export async function storeAddress(api: ApiRequest, address: Address) {
  const {id, label, ...parts} = address;
  const result = await api<Envelope<WireAddress>>({
    path: id ? `/client/addresses/${encodeURIComponent(id)}` : '/client/addresses',
    method: id ? 'PUT' : 'POST',
    body: {...parts, formatted: parts.formatted ?? label},
  });
  return asAddress(result.data);
}

export async function loadCart(api: ApiRequest, branchId: string, force = false) {
  const result = await api<Envelope<FulfillmentCart | null>>({
    path: query('/client/cart', {branch_id: branchId, force: force ? 'true' : null}),
  });
  return result.data;
}

export async function updateCartMode(api: ApiRequest, cart: FulfillmentCart, mode: Mode) {
  if (cart.fulfillment_type === mode) return cart;
  const result = await api<Envelope<FulfillmentCart>>({
    path: `/client/cart/${encodeURIComponent(cart.id)}/context`,
    method: 'PUT',
    body: {fulfillment_type: mode},
  });
  return result.data;
}

export async function getQuote(
  api: ApiRequest, branchId: string, address: Address, subtotal: number, requiresCoordinates: boolean,
) {
  const result = await api<Envelope<DeliveryQuote>>({
    path: query('/client/delivery/quote', {
      branch_id: branchId, subtotal,
      latitude: requiresCoordinates ? address.latitude : null,
      longitude: requiresCoordinates ? address.longitude : null,
    }),
  });
  return result.data;
}

function lineKey(line: CartLine) {
  return line.key ?? line.product_id;
}

export function cartChanges(previous: FulfillmentCart | null, next: FulfillmentCart | null) {
  const before = new Map((previous?.items ?? []).map((line) => [lineKey(line), line]));
  const after = new Map((next?.items ?? []).map((line) => [lineKey(line), line]));
  const changes: string[] = [];
  for (const [key, line] of before) {
    const current = after.get(key);
    if (!current) {
      if (!line.stopped && !line.unavailable) changes.push(`${line.name} · отсутствует в корзине выбранного филиала`);
    } else if (current.stopped || current.unavailable) {
      if (!line.stopped && !line.unavailable) changes.push(`${line.name} · недоступно в выбранном филиале`);
    } else if (line.quantity !== current.quantity || line.total_price !== current.total_price) {
      changes.push(`${line.name} · изменилось количество или цена`);
    }
  }
  for (const [key, line] of after) {
    if (!before.has(key) && !line.stopped && !line.unavailable) changes.push(`${line.name} · есть в выбранной корзине`);
  }
  if ((previous?.total_amount ?? 0) !== (next?.total_amount ?? 0)) {
    const total = new Intl.NumberFormat('ru-RU', {style: 'currency', currency: 'RUB'}).format((next?.total_amount ?? 0) / 100);
    changes.push(`Новая сумма корзины · ${total}`);
  }
  return changes;
}
