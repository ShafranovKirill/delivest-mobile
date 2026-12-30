import type {DiagnosticsConfig} from '../mobileConfig';

export type Order = {
  id: string;
  branch_id: string;
  number?: string | number;
  short_number?: string | number;
  status: string;
  fulfillment_type: string;
  payment_method: string;
  awaiting_payment: boolean;
  card_payment_state?: 'pending' | 'confirmed' | 'review' | 'declined' | 'refund_pending' | 'partially_refunded' | 'refunded';
  payment_retry_available?: boolean;
  saved_payment_fallback_available?: boolean;
  can_cancel?: boolean;
  payment?: {confirmation_url?: string | null} | null;
  total_amount: number;
  delivery_amount?: number;
  subtotal_amount?: number;
  discount_amount?: number;
  promotions?: Array<{name: string; discount: number}>;
  cook_by?: string | null;
  promised_delivery_at?: string | null;
  estimated_ready_at?: string | null;
  estimated_delivery_at?: string | null;
  inserted_at?: string;
  comment?: string | null;
  address?: {
    formatted?: string | null;
    city?: string | null;
    street?: string | null;
    house?: string | null;
    apartment?: string | null;
    entrance?: string | null;
    floor?: string | null;
    intercom?: string | null;
    comment?: string | null;
  } | null;
  items?: Array<{
    product_id?: string | null;
    title: string;
    price: number;
    base_price?: number;
    quantity: number;
    gift?: boolean;
    modifiers?: Array<{id?: string | null; modifier_id?: string | null; name?: string; title?: string; quantity?: number}>;
  }>;
};

const guestStatusLabels: Record<string, string> = {
  created: 'На проверке',
  accepted: 'Принят',
  preparing: 'Готовится',
  ready: 'Готов',
  delivering: 'В пути',
  completed: 'Завершён',
  cancelled: 'Отменён',
};

export function guestOrderStatus(status: string) {
  return guestStatusLabels[status] ?? status;
}

export function terminalOrder(status: string) {
  return status === 'completed' || status === 'cancelled';
}

export function guestPaymentStatus(order: Order, returning = false) {
  if (order.payment_method === 'cash') return 'Наличными';
  if (order.payment_method === 'card_offline') return 'Картой при получении';
  if (order.payment_method !== 'online') return 'При получении';
  if (order.card_payment_state === 'review') return 'Проверяем оплату';
  if (order.card_payment_state === 'refund_pending') return 'Возврат в обработке';
  if (order.card_payment_state === 'refunded') return 'Оплата возвращена';
  if (order.card_payment_state === 'partially_refunded') return 'Часть оплаты возвращена';
  if (!order.awaiting_payment) return order.status === 'cancelled' ? 'Онлайн' : 'Оплата подтверждена';
  const action = paymentAction(order, returning);
  if (action === 'retry' || action === 'fallback') return 'Оплата не прошла';
  return returning ? 'Ждём подтверждения оплаты' : 'Ожидает онлайн-оплаты';
}

export function guestOrderTiming(order: Order, timezone?: string | null) {
  const delivery = order.fulfillment_type === 'delivery';
  const confirmed = delivery ? order.promised_delivery_at ?? order.cook_by : order.cook_by;
  const estimated = delivery ? order.estimated_delivery_at : order.estimated_ready_at;
  const value = confirmed ?? estimated;
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  try {
    const time = new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
      timeZone: timezone || undefined,
    }).format(date);
    if (!confirmed) return `Ориентировочное время · ${time}`;
    return delivery && order.promised_delivery_at ? `Доставка до ${time}` : `Получение к ${time}`;
  } catch {
    return null;
  }
}

export function orderAddressLines(order: Order, pickupAddress?: string | null) {
  const {address} = order;
  const street = address?.formatted?.trim() || [address?.city, address?.street, address?.house].filter(Boolean).join(', ');
  const comment = order.comment?.trim();
  if (order.fulfillment_type !== 'delivery') {
    return [street || pickupAddress, comment && `Комментарий: ${comment}`].filter(Boolean);
  }
  const details = [
    address?.apartment && `кв. ${address.apartment}`,
    address?.entrance && `подъезд ${address.entrance}`,
    address?.floor && `этаж ${address.floor}`,
    address?.intercom && `домофон ${address.intercom}`,
  ].filter(Boolean).join(', ');
  const courierNote = address?.comment?.trim();
  return [
    street,
    details,
    courierNote && courierNote !== comment && `Курьеру: ${courierNote}`,
    comment && `Комментарий: ${comment}`,
  ].filter(Boolean);
}

export type SavedMethod = {id: string; title: string; last4?: string | null};
export {activeOrders, orderHistory, readOrder, cancelOrder, orderPayment, savedMethods, deleteMethod} from './ordersApi.ts';

export function paymentUrl(raw: string | null | undefined, config: DiagnosticsConfig) {
  if (!raw || /[\s\\\x00-\x1f\x7f]/.test(raw)) return null;
  // React Native's URL getters do not strictly parse the authority.
  const authority = /^(https?):\/\/([a-z\d.-]+)(?::(\d{1,5}))?(?=[/?#]|$)/i.exec(raw);
  if (!authority) return null;
  const [, scheme, hostname, port] = authority;
  if (scheme === 'https' && (!port || port === '443') && /(^|\.)(yoomoney|yookassa)\.ru$/i.test(hostname)) {
    return raw;
  }
  const localOrigin = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?(?=\/|$)/.exec(config.apiUrl)?.[0];
  return localOrigin && localOrigin === authority[0] ? raw : null;
}

export function paymentAction(order: Order, returning: boolean): 'current' | 'retry' | 'fallback' | null {
  if (order.payment_method !== 'online' || !order.awaiting_payment || order.status !== 'created') return null;
  if (order.saved_payment_fallback_available) return 'fallback';
  if (order.payment_retry_available) return 'retry';
  return returning ? null : 'current';
}

export {subscribeToOrders} from './orderUpdates.ts';
