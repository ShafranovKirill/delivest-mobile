import type {ApiRequest} from '../mobileHttp';
import type {DiagnosticsConfig} from '../mobileConfig';
import type {Address, Mode} from '../fulfillment/fulfillment';
import type {Order} from '../orders/orders';

export type Payment = 'cash' | 'card_offline' | 'online';
export type SavedMethod = {id: string; title: string; last4?: string | null};
export type ModifierChoice = {id: string; quantity: number};
export type CartModifier = {id?: string | null; name?: string; quantity: number};
export type CartItem = {
  key: string;
  product_id: string;
  name: string;
  image_url?: string | null;
  quantity: number;
  price: number;
  total_price: number;
  base_total?: number;
  stars?: boolean;
  stars_price?: number | null;
  gift?: boolean;
  stopped?: boolean;
  unavailable?: boolean;
  modifiers?: CartModifier[];
};
export type Cart = {
  id: string;
  revision: string;
  branch_id: string;
  fulfillment_type?: Mode | null;
  items: CartItem[];
  total_amount: number;
  subtotal_amount: number;
  discount_amount: number;
  points_earned?: number | null;
  prep_minutes?: number | null;
  promo_code?: {code: string; status: string} | null;
  promotions?: {
    promotion_id: string;
    name?: string;
    title?: string;
    discount?: number;
    gift_choice?: {required: number; available: boolean; selected: string[]; options: {product_id: string; name: string}[]} | null;
  }[];
  hints?: {reason?: string; message?: string}[];
};
export type DraftLine = {
  id: string;
  productId: string;
  name: string;
  image_url?: string | null;
  price: number;
  quantity: number;
  stars?: boolean;
  modifiers: ModifierChoice[];
  modifierNames: string[];
  pendingAdd?: number;
};
export type CartDraft = {cart: Cart | null; lines: DraftLine[]; targets: DraftLine[]; notices?: string[]; repeatNotices?: string[]};
export type CheckoutBody = {
  branch_id: string;
  cart_id: string;
  cart_revision: string;
  expected_total: number;
  confirmed_payment_total?: number;
  fulfillment_type: Mode;
  cook_by: string | null;
  payment_method: Payment;
  address: Record<string, unknown> | null;
  comment?: string | null;
  cash_given: number | null;
  spend_points: number | null;
  save_payment_method?: boolean;
  saved_payment_method_id?: string;
};
export type CheckoutPending = {owner: string; key: string; branch: string; body: CheckoutBody; receipt?: {id: string; url: string | null}};
export type CartBranchInfo = {
  payment_methods?: Payment[] | null;
  loyalty?: {spend_enabled?: boolean; max_percent?: number | null} | null;
};
type Envelope<T> = {data: T};

export const emptyDraft = (): CartDraft => ({cart: null, lines: [], targets: []});

export function cartStorageScope(config: DiagnosticsConfig, owner: string) {
  return `${config.apiUrl}/${config.registryAppId}/${owner}`;
}

export function checkoutStorageKey(config: DiagnosticsConfig, owner: string) {
  return cartStorageScope(config, owner) + '/checkout-stage-five';
}

export function cartStorageKey(config: DiagnosticsConfig, owner: string, branchId: string) {
  return cartStorageScope(config, owner) + '/cart-stage-five/' + branchId;
}

export function draftIdentity(productId: string, modifiers: ModifierChoice[], stars = false) {
  const choices = modifiers.map(({id, quantity}) => `${id}:${quantity}`).sort().join(',');
  return `${productId}|${stars ? 'stars' : 'regular'}|${choices}`;
}

export function cartQuantityLabel(quantity: number) {
  const last = quantity % 10;
  const lastTwo = quantity % 100;
  const label = last === 1 && lastTwo !== 11 ? 'товар'
    : last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? 'товара' : 'товаров';
  return `${quantity} ${label}`;
}

export function serverLine(item: CartItem): DraftLine {
  const modifiers = (item.modifiers ?? []).flatMap(({id, quantity}) => id ? [{id, quantity}] : []);
  return {
    id: draftIdentity(item.product_id, modifiers, item.stars), productId: item.product_id,
    name: item.name, image_url: item.image_url, price: item.price, quantity: item.quantity, stars: item.stars,
    modifiers, modifierNames: (item.modifiers ?? []).flatMap(({name, quantity}) => name ? [quantity > 1 ? `${name} × ${quantity}` : name] : []),
  };
}

export function repeatOrderNotices(order: Order, before: Cart, after: Cart): string[] {
  const added = new Map<string, number>();
  const current = new Map<string, CartItem>();
  for (const item of before.items.filter(item => !item.gift && !item.stars)) {
    const {id} = serverLine(item);
    added.set(id, (added.get(id) ?? 0) - item.quantity);
  }
  for (const item of after.items.filter(item => !item.gift && !item.stars && !item.unavailable && !item.stopped)) {
    const {id} = serverLine(item);
    added.set(id, (added.get(id) ?? 0) + item.quantity);
    current.set(id, item);
  }

  const notices: string[] = [];
  for (const item of order.items ?? []) {
    if (item.gift) continue;
    const modifiers = (item.modifiers ?? []).flatMap(({id, modifier_id, quantity}) => {
      // The order DTO's id belongs to the order snapshot, while modifier_id belongs to the catalog.
      const choiceId = modifier_id === undefined ? id : modifier_id;
      return choiceId ? [{id: choiceId, quantity: quantity ?? 1}] : [];
    });
    const id = item.product_id ? draftIdentity(item.product_id, modifiers) : null;
    const delta = id ? Math.min(item.quantity, Math.max(0, added.get(id) ?? 0)) : 0;
    const details = (item.modifiers ?? []).flatMap(({name, title, quantity}) => {
      const label = name ?? title;
      return label ? [quantity && quantity > 1 ? `${label} × ${quantity}` : label] : [];
    });
    const label = [item.title, ...details].join(' · ');
    if (id) added.set(id, (added.get(id) ?? 0) - delta);
    if (delta < item.quantity) notices.push(`${label} · пропущено: ${item.quantity - delta}`);
    const price = id ? current.get(id)?.price : undefined;
    if (delta > 0 && price !== undefined && price !== (item.base_price ?? item.price)) {
      notices.push(`${label} · изменилась цена`);
    }
  }
  const giftsBefore = new Map(before.items.filter(item => item.gift).map(item => [item.key, item.quantity]));
  for (const gift of after.items.filter(item => item.gift)) {
    if (gift.quantity > (giftsBefore.get(gift.key) ?? 0)) notices.push(`${gift.name} · добавлен подарок`);
  }
  return [...new Set(notices)];
}

export function draftTotals(draft: CartDraft) {
  const cart = draft.targets.length ? null : draft.cart;
  const total = cart?.total_amount ?? draft.lines.reduce((sum, line) => sum + (line.stars ? 0 : line.price * line.quantity), 0);
  return {cart, total, preliminary: !cart};
}

export function changeDraft(draft: CartDraft, target: DraftLine): CartDraft {
  const remaining = draft.lines.filter((line) => line.id !== target.id);
  const index = draft.lines.findIndex((line) => line.id === target.id);
  const lines = [...remaining];
  if (target.quantity > 0) lines.splice(index < 0 ? lines.length : index, 0, target);
  return {...draft, lines, targets: [...draft.targets.filter((line) => line.id !== target.id), target]};
}

export function resolveCartAddition(cart: Cart, draftLine: DraftLine): DraftLine {
  if (draftLine.pendingAdd == null) return draftLine;
  const {pendingAdd, ...line} = draftLine;
  const quantity = cart.items.find(item => !item.gift && serverLine(item).id === line.id)?.quantity ?? 0;
  return {...line, quantity: Math.min(99, quantity + pendingAdd)};
}

export async function fetchCart(api: ApiRequest, branchId: string) {
  return (await api<Envelope<Cart>>({
    path: `/client/cart?branch_id=${encodeURIComponent(branchId)}&force=true`,
  })).data;
}

export async function setCartContext(api: ApiRequest, cart: Cart, mode: Mode) {
  if (cart.fulfillment_type === mode) return cart;
  return (await api<Envelope<Cart>>({path: `/client/cart/${cart.id}/context`, method: 'PUT',
    body: {fulfillment_type: mode}})).data;
}

export async function reconcileLine(api: ApiRequest, cart: Cart, target: DraftLine, accept: (cart: Cart) => void = () => {}) {
  const itemPath = (product: string) => `/client/cart/${cart.id}/items/${encodeURIComponent(product)}`;
  const pick = (items: CartItem[]) => items.find((item) => !item.gift && serverLine(item).id === target.id);
  let current = pick(cart.items);
  const quantity = current?.quantity ?? 0;
  if (quantity < target.quantity) {
    const next = (await api<Envelope<Cart>>({path: itemPath(target.productId), method: 'POST',
      body: {quantity: target.quantity - quantity, modifiers: target.modifiers, ...(target.stars ? {stars: true} : {})}})).data;
    accept(next);
    return next;
  }
  while (current && current.quantity > target.quantity) {
    const all = target.quantity === 0;
    const next = (await api<Envelope<Cart>>({
      path: itemPath(current.key) + (all ? '?all=true' : ''), method: 'DELETE',
    })).data;
    const nextCurrent = pick(next.items);
    if (nextCurrent && nextCurrent.quantity >= current.quantity) throw new Error('Сервер не изменил количество товара');
    cart = next;
    current = nextCurrent;
    accept(cart);
  }
  return cart;
}

export function changesToCart(previous: Cart | null, current: Cart): string[] {
  if (!previous || previous.id !== current.id) return [];
  const left = new Map(previous.items.map((item) => [item.key, item]));
  const right = new Map(current.items.map((item) => [item.key, item]));
  const changes: string[] = [];
  for (const [key, a] of left) {
    const b = right.get(key);
    if (!b) changes.push(`${a.name} · убрано`);
    else if (!a.stopped && !a.unavailable && (b.stopped || b.unavailable)) changes.push(`${a.name} · стало недоступно`);
    else if (a.quantity !== b.quantity || a.total_price !== b.total_price) changes.push(`${a.name} · изменилось количество или цена`);
  }
  for (const [key, item] of right) if (!left.has(key)) {
    changes.push(`${item.name} · ${item.gift ? 'добавлен подарок' : 'добавлено'}`);
  }
  if (previous.total_amount !== current.total_amount) changes.push('Изменилась сумма корзины');
  return changes;
}

export function maxSpend(cart: Cart, branchInfo: CartBranchInfo | undefined, loyalty: {enabled: boolean; balance: number}) {
  const rule = branchInfo?.loyalty;
  if (!loyalty.enabled || !rule?.spend_enabled || !rule.max_percent) return 0;
  const rewards = cart.items.reduce((sum, item) => sum + (item.stars_price ?? 0) * item.quantity, 0);
  return Math.max(0, Math.min(Math.floor(cart.total_amount * rule.max_percent / 10000), loyalty.balance - rewards));
}

export function promoMutation(code: string | null): {method: 'POST' | 'DELETE'; body?: {code: string}} {
  return code == null ? {method: 'DELETE'} : {method: 'POST', body: {code: code.trim()}};
}

export function promoErrorMessage(remove: boolean, code?: string) {
  if (remove) return 'Не удалось убрать промокод. Попробуйте ещё раз.';
  switch (code) {
    case 'promo_not_found': return 'Промокод не найден для этого филиала.';
    case 'promo_inactive': return 'Этот промокод отключён.';
    case 'promo_expired': return 'Срок действия промокода истёк.';
    case 'promo_not_started': return 'Промокод ещё не действует.';
    case 'promo_code_used':
    case 'promo_exhausted':
    case 'promo_client_limit':
      return 'Лимит использований промокода исчерпан.';
    case 'promo_not_owner': return 'Этот промокод предназначен для другого аккаунта.';
    case 'promo_requires_client': return 'Войдите в аккаунт для применения промокода.';
    default: return 'Не удалось применить промокод. Проверьте код и условия акции.';
  }
}

export function checkoutAddress(address: Address | null) {
  if (!address) return null;
  const {id: _id, label: _label, ...fields} = address;
  return fields;
}

export function validPending(value: CheckoutPending, owner: string) {
  return value.owner === owner && value.branch === value.body.branch_id && !!value.key &&
    !!value.body.cart_revision && !!value.body.cart_id;
}

export async function postCheckout(api: ApiRequest, pending: CheckoutPending) {
  const response = await api<{data: {id: string; confirmation_url?: string | null; payment?: {confirmation_url?: string | null} | null}; confirmation_url?: string | null}>({
    path: '/client/orders', method: 'POST', body: pending.body, key: pending.key,
  });
  if (!response.data?.id) throw new Error('В ответе сервера отсутствует номер заказа.');
  return {id: response.data.id, url: response.data.payment?.confirmation_url ?? response.confirmation_url ?? response.data.confirmation_url ?? null};
}

export async function recoverCheckout(api: ApiRequest, pending: CheckoutPending) {
  const response = await api<Envelope<{id: string}>>({
    path: `/client/orders/recovery?branch_id=${encodeURIComponent(pending.branch)}`,
    key: pending.key,
  });
  return response.data?.id ? {id: response.data.id, url: null} : null;
}
