import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Alert, AppState, Linking, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {ApiError, type ApiRequest, type DiagnosticsConfig} from './diagnosticsApi';
import {
  activeOrders, cancelOrder, deleteMethod, orderHistory, orderPayment, paymentAction, paymentUrl,
  readOrder, savedMethods, subscribeToOrders, type Order, type SavedMethod,
} from './stageFiveOrders';
import {money, type Branch} from './storefront';
import {ActiveOrderCards} from './StorefrontNotices';

const statusLabels: Record<string, string> = {
  created: 'Новый', accepted: 'Принят', preparing: 'Готовится', ready: 'Готов',
  delivering: 'В пути', completed: 'Завершён', cancelled: 'Отменён',
};
const methodLabels: Record<string, string> = {cash: 'Наличными', card_offline: 'Картой при получении', online: 'Онлайн'};
const fulfillmentLabels: Record<string, string> = {delivery: 'Доставка', pickup: 'Самовывоз', dine_in: 'В кафе'};

function when(value?: string | null, zone?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: zone || undefined,
    }).format(date);
  } catch {
    return null;
  }
}

function paymentLabel(order: Order, returning: boolean) {
  if (order.payment_method !== 'online') return methodLabels[order.payment_method] ?? 'При получении';
  if (!order.awaiting_payment) return order.status === 'cancelled' ? 'Онлайн' : 'Оплата подтверждена';
  const action = paymentAction(order, returning);
  if (action === 'retry' || action === 'fallback') return 'Оплата не прошла';
  return returning ? 'Ждём подтверждения оплаты' : 'Ожидает онлайн-оплаты';
}

export type StageFiveOrdersProps = {
  api: ApiRequest;
  config: DiagnosticsConfig;
  branches: Branch[];
  orderId: string | null;
  returnedOrderId?: string | null;
  initialPaymentUrl?: string | null;
  visible: boolean;
  mode: 'active' | 'history' | 'methods';
  storefront?: boolean;
  onOpenOrder: (id: string) => void;
  onShowHistory?: () => void;
  onOrderRead?: (id: string) => void;
  onRepeat?: (order: Order) => Promise<boolean>;
  onSupport?: (order: Order | null) => void;
  color?: string;
  dark?: boolean;
};

function Control({label, onPress, color, disabled}: {label: string; onPress: () => void; color: string; disabled?: boolean}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={styles.control}>
      <Text style={[styles.controlText, {color}, disabled && styles.disabled]}>{label}</Text>
    </Pressable>
  );
}

export function StageFiveOrders({
  api, config, branches, orderId, returnedOrderId, initialPaymentUrl, visible, mode, storefront,
  onOpenOrder, onShowHistory, onOrderRead, onRepeat, onSupport, color = config.primary, dark = false,
}: StageFiveOrdersProps) {
  const [active, setActive] = useState<Order[]>([]);
  const [history, setHistory] = useState<Order[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [methods, setMethods] = useState<SavedMethod[]>([]);
  const [detail, setDetail] = useState<Order | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [pageError, setPageError] = useState('');
  const [failedCursor, setFailedCursor] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [liveLoading, setLiveLoading] = useState(true);
  const [pageLoading, setPageLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [paymentOpened, setPaymentOpened] = useState<Set<string>>(new Set());
  const [cancelSuppressed, setCancelSuppressed] = useState<Set<string>>(new Set());
  const liveGeneration = useRef(0);
  const pageGeneration = useRef(0);
  const pageReading = useRef<number | null>(null);
  const reading = useRef<number | null>(null);
  const action = useRef(false);
  const previousId = useRef(orderId);
  const acknowledgedId = useRef<string | null>(null);
  const reportOrderRead = useRef(onOrderRead);
  previousId.current = orderId;
  reportOrderRead.current = onOrderRead;

  const refreshLive = useCallback(async (supersede = false) => {
    if (!supersede && reading.current != null) return;
    const stamp = ++liveGeneration.current;
    reading.current = stamp;
    const [orderList, orderDetail] = await Promise.allSettled([
      activeOrders(api), orderId ? readOrder(api, orderId) : Promise.resolve(null),
    ]);
    if (stamp !== liveGeneration.current) return;
    reading.current = null;
    setLiveLoading(false);
    setLiveError('');
    if (orderList.status === 'fulfilled') setActive(orderList.value);
    if (orderDetail.status === 'fulfilled') {
      setDetail(orderDetail.value);
      setUnavailable(false);
      const readId = orderDetail.value?.id ?? null;
      if (readId && readId !== acknowledgedId.current && reportOrderRead.current) {
        acknowledgedId.current = readId;
        reportOrderRead.current(readId);
      }
    } else if (orderDetail.reason instanceof ApiError && [401, 403, 404].includes(orderDetail.reason.status)) {
      setDetail(null);
      setUnavailable(true);
    } else {
      setLiveError('Не удалось обновить заказ');
    }
    if (!orderId && orderList.status === 'rejected') setLiveError('Не удалось обновить активные заказы');
  }, [api, orderId]);

  const refreshPage = useCallback(async (cursor?: string | null) => {
    if (pageReading.current !== null) return;
    const stamp = ++pageGeneration.current;
    pageReading.current = stamp;
    setPageLoading(true);
    setPageError('');
    try {
      if (mode === 'methods') {
        const result = await savedMethods(api);
        if (stamp === pageGeneration.current) setMethods(result);
      } else {
        const result = await orderHistory(api, cursor);
        if (stamp === pageGeneration.current) {
          setHistory(previous => cursor
            ? [...new Map([...previous, ...result.data].map(order => [order.id, order])).values()]
            : result.data);
          setNextCursor(result.next_cursor ?? null);
        }
      }
    } catch {
      if (stamp === pageGeneration.current) {
        setFailedCursor(cursor ?? null);
        setPageError(mode === 'methods' ? 'Не удалось загрузить способы оплаты'
          : cursor ? 'Не удалось загрузить следующую страницу' : 'Не удалось загрузить заказы');
      }
    } finally {
      if (pageReading.current === stamp) pageReading.current = null;
      if (stamp === pageGeneration.current) setPageLoading(false);
    }
  }, [api, mode]);

  useEffect(() => {
    if (!visible || mode === 'methods') return;
    let closeSocket: (() => void) | null = null;
    let socketReady = false;
    let delayedUpdate: ReturnType<typeof setTimeout> | null = null;
    acknowledgedId.current = null;
    setUnavailable(false);
    setLiveLoading(true);

    function update() {
      if (!delayedUpdate) {
        delayedUpdate = setTimeout(() => {
          delayedUpdate = null;
          void refreshLive(true);
        }, 200);
      }
    }

    function start() {
      void refreshLive(true);
      if (!closeSocket) {
        closeSocket = subscribeToOrders({
          api,
          apiUrl: config.apiUrl,
          onReady: (ready) => {
            if (socketReady && !ready) update();
            socketReady = ready;
          },
          onUpdate: update,
          tokenDenied: (error) => error instanceof ApiError && [401, 403, 404].includes(error.status),
        });
      }
    }

    function stop() {
      closeSocket?.();
      closeSocket = null;
      socketReady = false;
      if (delayedUpdate) clearTimeout(delayedUpdate);
      delayedUpdate = null;
    }

    if (!AppState.currentState || AppState.currentState === 'active') start();
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') start();
      else stop();
    });
    const fallback = setInterval(() => {
      if (AppState.currentState === 'active' && (!socketReady || orderId)) void refreshLive();
    }, orderId ? 5_000 : 15_000);
    return () => {
      stop();
      listener.remove();
      clearInterval(fallback);
      liveGeneration.current += 1;
      reading.current = null;
    };
  }, [api, config.apiUrl, mode, orderId, refreshLive, visible]);

  useEffect(() => {
    if (!visible || (mode !== 'history' && mode !== 'methods') || orderId) return;
    void refreshPage();
    return () => {
      pageGeneration.current += 1;
      pageReading.current = null;
    };
  }, [mode, orderId, refreshPage, visible]);

  useEffect(() => { setActionError(''); }, [mode, orderId, visible]);

  const statusColor = dark ? '#EAE5E7' : '#211B1E';
  const secondary = dark ? '#BDB1B8' : '#665961';
  const borderColor = dark ? '#57454D' : '#E5DBE0';
  const card = [styles.card, {borderColor}];
  const heading = [styles.heading, {color: statusColor}];
  const title = [styles.title, {color: statusColor}];
  const subtle = [styles.subtle, {color: secondary}];
  const returning = (id: string) => returnedOrderId?.toLowerCase() === id.toLowerCase() || paymentOpened.has(id.toLowerCase());
  const branchOf = (order: Order) => branches.find(branch => branch.id === order.branch_id);
  const branchName = (order: Order) => branchOf(order)?.name ?? order.branch_id;
  const numberOf = (order: Order) => order.short_number ?? order.number ?? order.id;

  async function pay(id: string) {
    if (action.current) return;
    action.current = true;
    setActionBusy(true);
    setActionError('');
    try {
      const current = await readOrder(api, id);
      if (previousId.current !== id) return;
      const kind = paymentAction(current, returning(id));
      if (!kind) return;
      const raw = kind === 'current' && initialPaymentUrl ? initialPaymentUrl
        : (await orderPayment(api, id, kind))?.data.confirmation_url;
      if (previousId.current !== id) return;
      const url = paymentUrl(raw, config);
      if (!url && raw) throw new Error('Unsupported payment link');
      if (url) {
        await Linking.openURL(url);
        setPaymentOpened(previous => new Set(previous).add(id.toLowerCase()));
      }
    } catch {
      if (previousId.current === id) setActionError('Не удалось открыть оплату. Проверьте состояние заказа.');
    } finally {
      action.current = false;
      setActionBusy(false);
      if (previousId.current === id) void refreshLive(true);
    }
  }

  async function cancel(id: string) {
    if (action.current) return;
    action.current = true;
    setActionBusy(true);
    setActionError('');
    try {
      const result = await cancelOrder(api, id);
      if (previousId.current === id) setDetail(result);
    } catch (error) {
      if (error instanceof ApiError && [403, 404, 422].includes(error.status)) {
        setCancelSuppressed(previous => new Set(previous).add(id));
        if (previousId.current === id) setActionError('Этот заказ больше нельзя отменить.');
      } else if (previousId.current === id) {
        setActionError('Не удалось подтвердить отмену. Обновляем заказ.');
      }
    } finally {
      action.current = false;
      setActionBusy(false);
      if (previousId.current === id) void refreshLive(true);
    }
  }

  async function remove(id: string) {
    if (action.current) return;
    action.current = true;
    setActionBusy(true);
    setActionError('');
    try {
      await deleteMethod(api, id);
      setMethods(previous => previous.filter(method => method.id !== id));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) setActionError('Не удалось удалить способ оплаты.');
    } finally {
      action.current = false;
      setActionBusy(false);
      void refreshPage();
    }
  }

  async function repeat(order: Order) {
    if (!onRepeat || action.current) return;
    action.current = true;
    setActionBusy(true);
    setActionError('');
    try {
      if (!await onRepeat(order)) throw new Error('Cart repeat failed');
    } catch {
      if (previousId.current === order.id) setActionError('Не удалось повторить заказ. Проверьте текущий филиал и корзину.');
    } finally {
      action.current = false;
      setActionBusy(false);
    }
  }

  function confirmRemoval(method: SavedMethod) {
    Alert.alert('Удалить способ оплаты?', method.title, [
      {text: 'Оставить', style: 'cancel'},
      {text: 'Удалить', style: 'destructive', onPress: () => void remove(method.id)},
    ]);
  }

  function confirmCancellation(id: string) {
    Alert.alert('Отменить заказ?', 'Кафе получит запрос на отмену.', [
      {text: 'Оставить заказ', style: 'cancel'},
      {text: 'Отменить заказ', style: 'destructive', onPress: () => void cancel(id)},
    ]);
  }

  if (!visible) return null;
  if (storefront) return <ActiveOrderCards orders={active} theme={{color, dark}} onOpen={onOpenOrder} />;
  if (orderId && mode !== 'methods') {
    const order = detail?.id.toLowerCase() === orderId.toLowerCase() ? detail : null;
    const actionKind = order ? paymentAction(order, returning(order.id)) : null;
    const canCancel = order && !cancelSuppressed.has(order.id) && order.status === 'created'
      && active.some(row => row.id === order.id && row.can_cancel === true);
    const branch = order ? branchOf(order) : undefined;
    const delivery = order?.fulfillment_type === 'delivery';
    const address = order?.address?.formatted || [order?.address?.street, order?.address?.house].filter(Boolean).join(', ');
    const timing = order ? when(delivery
      ? order.promised_delivery_at ?? order.estimated_delivery_at ?? order.cook_by
      : order.cook_by ?? order.estimated_ready_at, branch?.branch_info?.timezone) : null;
    return (
      <ScrollView contentContainerStyle={styles.content}>
        {liveLoading && !order ? <ActivityIndicator color={color} /> : null}
        {unavailable ? <Text style={heading} accessibilityRole="header">Заказ недоступен</Text> : null}
        {order ? (
          <>
            <Text style={heading} accessibilityRole="header">Заказ №{numberOf(order)}</Text>
            <View style={card}>
              <Text style={title}>{branchName(order)} · {statusLabels[order.status] ?? order.status}</Text>
              <Text style={subtle} accessibilityLiveRegion="polite">{paymentLabel(order, returning(order.id))}</Text>
              <Text style={subtle}>{fulfillmentLabels[order.fulfillment_type] ?? order.fulfillment_type}</Text>
              {address || (!delivery && branch?.branch_info?.address) ? (
                <Text style={subtle}>{address || branch?.branch_info?.address}</Text>
              ) : null}
              {timing ? <Text style={subtle}>Получение · {timing}</Text> : null}
              {actionKind ? <Control
                color={color} disabled={actionBusy}
                label={actionKind === 'retry' ? 'Повторить оплату' : actionKind === 'fallback' ? 'Оплатить другим способом' : 'Перейти к оплате'}
                onPress={() => void pay(orderId)}
              /> : null}
              {order.awaiting_payment ? <Control label="Проверить оплату" color={color} disabled={actionBusy}
                onPress={() => void refreshLive(true)} /> : null}
              {canCancel ? <Control label="Отменить заказ" color={color} disabled={actionBusy}
                onPress={() => confirmCancellation(order.id)} /> : null}
            </View>
            <View style={card}>
              {order.items?.map((item, index) => (
                <View key={index} style={styles.line}>
                  <Text style={title}>{item.title} × {item.quantity}</Text>
                  {item.modifiers?.length ? <Text style={subtle}>{item.modifiers.map(modifier => {
                    const label = modifier.name ?? modifier.title;
                    return label && modifier.quantity && modifier.quantity > 1 ? `${label} × ${modifier.quantity}` : label;
                  }).filter(Boolean).join(', ')}</Text> : null}
                  <Text style={subtle}>{item.gift ? 'Подарок' : money(item.price * item.quantity)}</Text>
                </View>
              ))}
              {order.discount_amount ? <Text style={subtle}>Скидка {money(order.discount_amount)}</Text> : null}
              {order.promotions?.map((promo, index) => (
                <Text key={index} style={subtle}>{promo.name}{promo.discount > 0 ? ` · −${money(promo.discount)}` : ''}</Text>
              ))}
              {order.delivery_amount ? <Text style={subtle}>Доставка {money(order.delivery_amount)}</Text> : null}
              <Text style={title}>Итого {money(order.total_amount)}</Text>
            </View>
            {onRepeat && order.items?.some(item => !item.gift) ? (
              <Control label="Повторить заказ" color={color} disabled={actionBusy}
                onPress={() => void repeat(order)} />
            ) : null}
          </>
        ) : null}
        {onSupport ? <Control label="Связаться с поддержкой" color={color} onPress={() => onSupport(order)} /> : null}
        {actionError ? <Text style={subtle} accessibilityLiveRegion="polite">{actionError}</Text> : null}
        {liveError ? (
          <View><Text style={subtle}>{liveError}</Text>
            <Control label="Повторить" color={color} onPress={() => void refreshLive(true)} />
          </View>
        ) : null}
      </ScrollView>
    );
  }

  if (mode === 'methods') {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={heading} accessibilityRole="header">Сохранённые способы оплаты</Text>
        {pageLoading && !methods.length ? <ActivityIndicator color={color} /> : null}
        {!pageLoading && !pageError && !methods.length ? <Text style={subtle}>Сохранённых способов пока нет</Text> : null}
        {methods.map(method => (
          <View key={method.id} style={card}>
            <Text style={title}>{method.title}</Text>
            {method.last4 && !method.title.includes(method.last4) ? <Text style={subtle}>•••• {method.last4}</Text> : null}
            <Control label="Удалить способ оплаты" color={color} disabled={actionBusy} onPress={() => confirmRemoval(method)} />
          </View>
        ))}
        {actionError ? <Text style={subtle} accessibilityLiveRegion="polite">{actionError}</Text> : null}
        {pageError ? <View><Text style={subtle}>{pageError}</Text>
          <Control label="Повторить" color={color} onPress={() => void refreshPage()} />
        </View> : null}
      </ScrollView>
    );
  }

  const isHistory = mode === 'history';
  const rows = isHistory ? history : active;
  const loading = isHistory ? pageLoading : liveLoading;
  const error = isHistory ? pageError : liveError;
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={heading} accessibilityRole="header">{isHistory ? 'История заказов' : 'Активные заказы'}</Text>
      {loading && !rows.length ? <ActivityIndicator color={color} /> : null}
      {!loading && !error && !rows.length ? <Text style={subtle}>{isHistory ? 'История пока пуста' : 'Активных заказов нет'}</Text> : null}
      {rows.map(order => (
        <Pressable key={order.id} style={card} accessibilityRole="button" onPress={() => onOpenOrder(order.id)}>
          <Text style={title}>Заказ №{numberOf(order)} · {money(order.total_amount)}</Text>
          <Text style={subtle}>{branchName(order)} · {statusLabels[order.status] ?? order.status}</Text>
          <Text style={subtle}>{fulfillmentLabels[order.fulfillment_type] ?? order.fulfillment_type} · {paymentLabel(order, returning(order.id))}</Text>
          {isHistory && order.inserted_at ? <Text style={subtle}>{when(order.inserted_at, branchOf(order)?.branch_info?.timezone)}</Text> : null}
        </Pressable>
      ))}
      {error ? <View><Text style={subtle}>{error}</Text>
        <Control label="Повторить" color={color} disabled={loading}
          onPress={() => isHistory ? void refreshPage(failedCursor) : void refreshLive(true)} />
      </View> : null}
      {isHistory && nextCursor && !pageError ? <Control label="Показать ещё" color={color} disabled={loading}
        onPress={() => void refreshPage(nextCursor)} /> : null}
      {!isHistory && onShowHistory ? <Control label="История заказов" color={color} onPress={onShowHistory} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {padding: 20, gap: 12, paddingBottom: 32, flexGrow: 1},
  heading: {fontSize: 24, fontWeight: '700'},
  title: {fontSize: 16, fontWeight: '600'},
  subtle: {fontSize: 14, lineHeight: 20},
  card: {borderWidth: 1, borderRadius: 16, paddingHorizontal: 15, paddingVertical: 13, gap: 6},
  line: {gap: 2, marginBottom: 8},
  control: {minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start'},
  controlText: {fontWeight: '600', fontSize: 15},
  disabled: {opacity: 0.55},
});
