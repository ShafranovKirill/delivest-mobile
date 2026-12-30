import type {ApiRequest} from '../mobileHttp';
import type {Order, SavedMethod} from './orders';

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

export async function savedMethods(api: ApiRequest) {
  return (await api<Envelope<SavedMethod[]>>({path: '/client/payment-methods'})).data;
}

export function deleteMethod(api: ApiRequest, id: string) {
  return api<void>({path: '/client/payment-methods/' + encodeURIComponent(id), method: 'DELETE'});
}
