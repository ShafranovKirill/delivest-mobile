import type {ApiRequest} from '../mobileHttp';
import {deliverySettings, fulfillmentMethods, getQuote} from '../fulfillment/fulfillment';
import type {FulfillmentChoice} from '../fulfillment/fulfillment';
import {orderTimes} from '../orderTime';
import type {Branch, StorefrontSnapshot} from '../storefront';
import {checkoutAddress, maxSpend} from './cart';
import type {Cart, CartDraft, CartBranchInfo, CheckoutBody, Payment, SavedMethod} from './cart';

export type PaymentConfig = {methods: Payment[]; allowSaved: boolean; saved: SavedMethod[]; loyalty: {enabled: boolean; balance: number}};
export type CheckoutOptions = {
  payment: Payment;
  spendStars: boolean;
  savedMethod: string | null;
  saveMethod: boolean;
  time: string | null;
  comment: string;
};
export type Preview = {cart: Cart; total: number; delivery: number; stars: number; changes: string[]; body: CheckoutBody; fingerprint: string};

export const defaults: PaymentConfig = {methods: [], allowSaved: false, saved: [], loyalty: {enabled: false, balance: 0}};
export function atBranch(branch: Branch | undefined | null) {
  const info = branch?.branch_info as CartBranchInfo | undefined;
  return {...info, payment_methods: info?.payment_methods ?? ['cash', 'card_offline'] as Payment[]};
}

export async function prepareCheckoutPreview({api, branchId, choice, options, initial, sync, refreshPayment, onScheduleChanged}: {
  api: ApiRequest; branchId: string | undefined; choice: FulfillmentChoice | null; options: CheckoutOptions; initial: CartDraft;
  sync: (draft: CartDraft, notices: boolean, mode: FulfillmentChoice['mode']) => Promise<CartDraft>;
  refreshPayment: () => Promise<unknown>; onScheduleChanged?: () => void;
}): Promise<Preview> {
    if (!branchId || !choice || choice.branchId !== branchId)
      throw new Error('Выберите способ получения.');
    const chosen = choice;
    const response = await api<StorefrontSnapshot>({path: `/client/storefront/v1/bootstrap?branch_id=${encodeURIComponent(branchId)}`});
    const selected = response.selected_branch;
    if (selected?.id !== branchId || !fulfillmentMethods(selected).includes(chosen.mode)) throw new Error('Способ получения больше недоступен.');
    if (!atBranch(selected).payment_methods.includes(options.payment)) {
      await refreshPayment().catch(() => undefined);
      throw new Error('Способ оплаты больше недоступен. Выберите другой.');
    }
    const settings = deliverySettings(selected, response.franchise?.address_map);
    const synced = await sync(initial, true, chosen.mode);
    const cart = synced.cart!;
    if (cart.items.every(item => item.gift)) throw new Error('Добавьте товары в корзину.');
    if (cart.items.some(item => item.unavailable || item.stopped)) throw new Error('Удалите недоступные позиции из корзины.');
    if (cart.promotions?.some(promo => promo.gift_choice?.available && promo.gift_choice.selected.length < promo.gift_choice.required))
      throw new Error('Выберите подарки для действующей акции.');
    const address = chosen.mode === 'delivery' ? chosen.address : null;
    if (chosen.mode === 'delivery' && (!address?.street?.trim() || (settings.showCity && !address.city?.trim()))) {
      throw new Error('Уточните адрес доставки.');
    }
    const loyalty = options.spendStars
      ? (await api<{data: PaymentConfig['loyalty']}>({path: `/client/loyalty?branch_id=${encodeURIComponent(branchId)}`})).data
      : defaults.loyalty;
    const stars = maxSpend(cart, atBranch(selected), loyalty);
    const subtotal = cart.total_amount - stars * 100;
    const quote = address ? await getQuote(api, branchId, address, subtotal, settings.requiresCoordinates) : null;
    if (chosen.mode === 'delivery' && quote?.status !== 'ok') throw new Error('Доставка недоступна для выбранного адреса или суммы.');
    const availability = orderTimes(selected.branch_info, chosen.mode, quote?.minutes ?? null, new Date(), cart.prep_minutes);
    if (!availability.isAvailable(options.time)) {
      onScheduleChanged?.();
      throw new Error(availability.paused
        ? 'Приём заказов временно приостановлен.'
        : 'Это время недоступно. Выберите другое при оформлении.');
    }
    const delivery = quote?.price ?? 0;
    const total = subtotal + delivery;
    const body: CheckoutBody = {
      branch_id: branchId, cart_id: cart.id, cart_revision: cart.revision, expected_total: subtotal,
      fulfillment_type: chosen.mode, cook_by: options.time, payment_method: options.payment,
      address: checkoutAddress(address), cash_given: null, comment: options.comment.trim() || null,
      spend_points: stars || null, confirmed_payment_total: total,
    };
    if (options.payment === 'online') {
      if (options.savedMethod || options.saveMethod) {
        const capabilities = await api<{saved_payment_methods_enabled?: boolean}>({path: '/client/capabilities'});
        if (!capabilities.saved_payment_methods_enabled) {
          await refreshPayment().catch(() => undefined);
          throw new Error('Сохранённые способы оплаты больше недоступны. Выберите новый способ.');
        }
        if (options.savedMethod) {
          const methods = (await api<{data: SavedMethod[]}>({path: '/client/payment-methods'})).data;
          if (!methods.some(method => method.id === options.savedMethod)) {
            await refreshPayment().catch(() => undefined);
            throw new Error('Сохранённый способ больше недоступен. Выберите другой.');
          }
          body.saved_payment_method_id = options.savedMethod;
        } else {
          body.save_payment_method = true;
        }
      }
    }
    const changes = [...(synced.notices ?? [])];
    if (quote && chosen.quote && quote.price !== chosen.quote.price) changes.push('Изменилась стоимость доставки');
    return {cart, total, delivery, stars, body, changes, fingerprint: JSON.stringify({body, delivery, total})};
}
