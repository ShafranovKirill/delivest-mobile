import type {ApiRequest, DiagnosticsConfig} from '../diagnosticsApi';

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
type OrderPage = {data: Order[]; next_cursor?: string | null};
type Envelope<T> = {data: T};
const orderPath = (id: string) => `/client/orders/${encodeURIComponent(id)}`;

export async function activeOrders(api: ApiRequest): Promise<Order[]> {
  const orders = new Map<string, Order>();
  const seen = new Set<string>();
  let cursor: string | null | undefined;
  do {
    const page: OrderPage = await api({
      path: '/client/orders/active?scope=all&limit=100' + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
    });
    for (const order of page.data) orders.set(order.id, order);
    cursor = page.next_cursor;
    if (cursor && seen.has(cursor)) throw new Error('Invalid active order cursor');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return [...orders.values()];
}

export function orderHistory(api: ApiRequest, cursor?: string | null) {
  return api<OrderPage>({path: '/client/orders?limit=6' + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '')});
}

export async function readOrder(api: ApiRequest, id: string) {
  const {data} = await api<Envelope<Order>>({path: orderPath(id)});
  if (data.id !== id.toLowerCase() && data.id !== id) throw new Error('Unexpected order');
  return data;
}

export async function cancelOrder(api: ApiRequest, id: string) {
  return (await api<Envelope<Order>>({path: orderPath(id) + '/cancel', method: 'POST'})).data;
}

export function orderPayment(api: ApiRequest, id: string, action: 'current' | 'retry' | 'fallback') {
  const body = action === 'retry'
    ? {retry_payment: true}
    : action === 'fallback' ? {fallback_to_new_method: true} : undefined;
  return api<Envelope<{confirmation_url: string}> | undefined>({path: orderPath(id) + '/pay', method: 'POST', body});
}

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

export async function savedMethods(api: ApiRequest) {
  return (await api<Envelope<SavedMethod[]>>({path: '/client/payment-methods'})).data;
}

export function deleteMethod(api: ApiRequest, id: string) {
  return api<void>({path: '/client/payment-methods/' + encodeURIComponent(id), method: 'DELETE'});
}

export function paymentAction(order: Order, returning: boolean): 'current' | 'retry' | 'fallback' | null {
  if (order.payment_method !== 'online' || !order.awaiting_payment || order.status !== 'created') return null;
  if (order.saved_payment_fallback_available) return 'fallback';
  if (order.payment_retry_available) return 'retry';
  return returning ? null : 'current';
}

type SocketEvent = [string | null, string | null, string, string, unknown];
type SocketOptions = {
  api: ApiRequest;
  apiUrl: string;
  onReady: (ready: boolean) => void;
  onUpdate: (orderId?: string) => void;
  tokenDenied: (error: unknown) => boolean;
};

export function subscribeToOrders({api, apiUrl, onReady, onUpdate, tokenDenied}: SocketOptions) {
  let alive = true;
  let socket: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let deadline: ReturnType<typeof setTimeout> | null = null;
  let backoff = 1000;
  let serial = 1;
  let awaitingHeartbeat: string | null = null;
  const last = new Map<string, string>();

  function stopConnection() {
    if (heartbeat) clearInterval(heartbeat);
    if (deadline) clearTimeout(deadline);
    heartbeat = null;
    deadline = null;
    awaitingHeartbeat = null;
    const connection = socket;
    socket = null;
    connection?.close();
  }

  function reconnect() {
    if (!alive || retry) return;
    stopConnection();
    onReady(false);
    retry = setTimeout(() => {
      retry = null;
      void connect();
    }, backoff);
    backoff = Math.min(20_000, backoff * 2);
  }

  async function connect() {
    try {
      const token = (await api<Envelope<{token: string}>>({path: '/client/socket_token'})).data.token;
      if (!alive) return;
      if (!token) throw new Error('Missing socket token');
      const endpoint = new URL(apiUrl);
      if (endpoint.protocol !== 'https:' && endpoint.protocol !== 'http:') return;
      const protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
      const connection = new WebSocket(`${protocol}//${endpoint.host}/socket/websocket?vsn=2.0.0&token=${encodeURIComponent(token)}`);
      socket = connection;
      const current = () => alive && socket === connection;
      const joinRef = String(serial++);
      const send = (packet: SocketEvent) => {
        if (connection.readyState === WebSocket.OPEN) connection.send(JSON.stringify(packet));
      };
      deadline = setTimeout(reconnect, 10_000);
      connection.onopen = () => send([joinRef, joinRef, 'orders', 'phx_join', {}]);
      connection.onclose = connection.onerror = () => {
        if (current()) reconnect();
      };
      connection.onmessage = ({data}) => {
        if (!current() || typeof data !== 'string') return;
        let packet: SocketEvent;
        try {
          packet = JSON.parse(data);
        } catch {
          return;
        }
        if (!Array.isArray(packet) || packet.length !== 5) return;
        const [, ref, topic, event, payload] = packet;
        if (topic === 'phoenix' && event === 'phx_reply' && ref === awaitingHeartbeat) {
          awaitingHeartbeat = null;
          return;
        }
        if (topic !== 'orders') return;
        if (event === 'phx_reply' && ref === joinRef) {
          if ((payload as {status?: string} | null)?.status !== 'ok') {
            reconnect();
            return;
          }
          if (deadline) clearTimeout(deadline);
          deadline = null;
          backoff = 1000;
          onReady(true);
          onUpdate();
          heartbeat = setInterval(() => {
            if (awaitingHeartbeat) {
              reconnect();
              return;
            }
            awaitingHeartbeat = String(serial++);
            send([null, awaitingHeartbeat, 'phoenix', 'heartbeat', {}]);
          }, 20_000);
        } else if (event === 'phx_error' || event === 'phx_close') {
          reconnect();
        } else if (event === 'order') {
          const update = payload as {v?: number; order?: Order} | null;
          if (update?.v !== 1 || typeof update.order?.id !== 'string') return;
          const signature = JSON.stringify(update);
          if (last.get(update.order.id) === signature) return;
          last.delete(update.order.id);
          last.set(update.order.id, signature);
          const oldest = last.keys().next().value;
          if (oldest && last.size > 200) last.delete(oldest);
          onUpdate(update.order.id);
        }
      };
    } catch (error) {
      if (alive && !tokenDenied(error)) reconnect();
    }
  }

  void connect();
  return () => {
    alive = false;
    if (retry) clearTimeout(retry);
    stopConnection();
  };
}
