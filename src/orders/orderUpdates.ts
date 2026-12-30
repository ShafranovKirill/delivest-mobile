import type {ApiRequest} from '../diagnosticsApi';
import type {Order} from './orders';

type Envelope<T> = {data: T};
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
