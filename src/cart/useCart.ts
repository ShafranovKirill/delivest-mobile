import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {ApiError, device, diagnosticStorage} from '../diagnosticsApi';
import type {ApiRequest, DiagnosticsConfig} from '../diagnosticsApi';
import {deliverySettings, fulfillmentMethods, getQuote} from '../fulfillment/fulfillment';
import {orderTimes} from '../orderTime';
import {configuredPrice, selectionValid} from '../storefront';
import type {Branch, Product, Selection, StorefrontSnapshot} from '../storefront';
import type {useFulfillment} from '../fulfillment/useFulfillment';
import {
  cartStorageKey, cartStorageScope, changeDraft, changesToCart, checkoutAddress, checkoutStorageKey,
  draftIdentity, emptyDraft, fetchCart, maxSpend, postCheckout, promoMutation, reconcileLine, recoverCheckout, resolveCartAddition, serverLine,
  repeatOrderNotices, setCartContext, validPending,
} from './cart';
import type {Order} from '../orders/orders';
import type {
  Cart, CartBranchInfo, CartDraft, CheckoutBody, CheckoutPending, DraftLine, Payment, SavedMethod,
} from './cart';

type Options = {
  api: ApiRequest;
  config: DiagnosticsConfig;
  owner: string;
  online?: boolean;
  branch: Branch | null | undefined;
  fulfillment: ReturnType<typeof useFulfillment>;
  onOrder: (id: string, confirmationUrl?: string | null) => void;
  onScheduleChanged?: () => void;
};

type PaymentConfig = {methods: Payment[]; allowSaved: boolean; saved: SavedMethod[]; loyalty: {enabled: boolean; balance: number}};
export type CheckoutOptions = {
  payment: Payment;
  spendStars: boolean;
  savedMethod: string | null;
  saveMethod: boolean;
  time: string | null;
  comment: string;
};
type Preview = {cart: Cart; total: number; delivery: number; stars: number; changes: string[]; body: CheckoutBody; fingerprint: string};

const defaults: PaymentConfig = {methods: [], allowSaved: false, saved: [], loyalty: {enabled: false, balance: 0}};
const cartConflict = new Set([
  'cart_changed', 'price_changed', 'payment_amount_changed', 'payment_method_disabled',
  'saved_payment_methods_disabled', 'saved_payment_method_not_found', 'saved_payment_method_conflict',
  'cook_by_in_past', 'cook_by_outside_hours', 'preorder_unavailable', 'branch_closed', 'branch_paused',
  'delivery_outside_zones', 'delivery_below_minimum', 'delivery_no_coordinates',
  'incomplete_delivery_address', 'address_by_operator_unavailable',
  'fulfillment_unavailable', 'points_unavailable', 'insufficient_points', 'points_over_limit',
  'product_unavailable', 'combo_requires_delivest', 'cart_is_empty', 'cart_branch_mismatch', 'promo_gift_not_available',
  'branch_not_found', 'cart_not_found', 'cart_already_ordered', 'promo_unavailable',
  'promo_certificate_invalid', 'promo_certificate_changed', 'promo_certificate_unavailable', 'promo_certificate_incompatible',
]);
const timeConflict = new Set(['cook_by_in_past', 'cook_by_outside_hours', 'preorder_unavailable', 'branch_closed', 'branch_paused']);
const paymentPreflight = new Set([
  'saved_payment_methods_disabled', 'saved_payment_method_not_found', 'saved_payment_method_conflict',
]);
const requiresNewTotal = new Set(['cart_changed', 'price_changed', 'payment_amount_changed']);
const acceptedCartReject = new Set(['product_unavailable', 'modifier_unavailable', 'modifiers_required', 'modifiers_limit', 'modifier_quantity', 'quantity_limit_exceeded', 'stars_unavailable']);
const paymentNames = ['cash', 'card_offline', 'online'] as const;

const draftEpoch = new Map<string, number>();
const draftWrites = new Map<string, Promise<unknown>>();

function serializeDraftWrite<T>(scope: string, operation: () => Promise<T>) {
  const prior = draftWrites.get(scope) ?? Promise.resolve();
  const next = prior.catch(() => undefined).then(operation);
  draftWrites.set(scope, next);
  void next.finally(() => {
    if (draftWrites.get(scope) === next) draftWrites.delete(scope);
  }).catch(() => undefined);
  return next;
}

export function privateStorageWriter(config: DiagnosticsConfig, owner: string) {
  const scope = cartStorageScope(config, owner);
  const epoch = draftEpoch.get(scope) ?? 0;
  return (key: string, value: string | null) => serializeDraftWrite(scope, async () => {
    if ((draftEpoch.get(scope) ?? 0) !== epoch) throw new Error('Владелец данных изменился.');
    await device.write(key, value);
  });
}

export async function clearPrivateDrafts(config: DiagnosticsConfig, owner: string) {
  const scope = cartStorageScope(config, owner);
  draftEpoch.set(scope, (draftEpoch.get(scope) ?? 0) + 1);
  await serializeDraftWrite(scope, async () => {
    await Promise.all([
      device.clearStoragePrefix(scope + '/'),
      device.write(diagnosticStorage(config).checkout + '/' + owner, null),
    ]);
  });
}

function atBranch(branch: Branch | undefined | null) {
  const info = branch?.branch_info as CartBranchInfo | undefined;
  return {...info, payment_methods: info?.payment_methods ?? ['cash', 'card_offline'] as Payment[]};
}

function selectedChoices(product: Product, selection: Selection) {
  return (product.modifier_groups ?? []).flatMap(group => group.modifiers
    .filter(modifier => (selection[group.id]?.[modifier.id] ?? 0) > 0)
    .map(modifier => ({id: modifier.id, quantity: selection[group.id]![modifier.id]!, name: modifier.name})));
}

function readValue<T>(raw: string | null, fallback: T): T {
  return raw ? JSON.parse(raw) as T : fallback;
}

export function useCart({api, config, owner, online = true, branch, fulfillment, onOrder, onScheduleChanged}: Options) {
  const branchId = branch?.id;
  const scopedBranch = branchId ? cartStorageKey(config, owner, branchId) : '';
  const pendingKey = checkoutStorageKey(config, owner);
  const scope = cartStorageScope(config, owner);
  const ownerDraft = useRef({scope, epoch: draftEpoch.get(scope) ?? 0});
  if (ownerDraft.current.scope !== scope) ownerDraft.current = {scope, epoch: draftEpoch.get(scope) ?? 0};
  const epoch = ownerDraft.current.epoch;
  const [stored, setStored] = useState<{key: string; value: CartDraft} | null>(null);
  const [operation, setOperation] = useState<{key: string; value: CheckoutPending | null} | null>(null);
  const [paymentState, setPaymentState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const paymentRequest = useRef(0);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig>(defaults);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const state = useRef({scopedBranch, pendingKey, mounted: true});
  state.current = {...state.current, scopedBranch, pendingKey};
  const draft = stored?.key === scopedBranch ? stored.value : emptyDraft();
  const pending = operation?.key === pendingKey ? operation.value : null;
  const checkoutReady = operation?.key === pendingKey;

  useEffect(() => {
    state.current.mounted = true;
    return () => { state.current.mounted = false; };
  }, []);

  useEffect(() => {
    setError('');
    setPreview(null);
    let active = true;
    if (scopedBranch) {
      void device.read(scopedBranch).then(
        raw => { if (active) setStored({key: scopedBranch, value: readValue(raw, emptyDraft())}); },
      ).catch(() => { if (active) setError('Не удалось восстановить черновик корзины.'); });
    }
    return () => { active = false; };
  }, [scopedBranch]);

  useEffect(() => {
    let active = true;
    void device.read(pendingKey).then(
      raw => {
        if (!active) return;
        const value = readValue<CheckoutPending | null>(raw, null);
        if (value && !validPending(value, owner)) {
          setError('Не удалось проверить сохранённый заказ.');
          return;
        }
        setOperation({key: pendingKey, value});
      },
    ).catch(() => { if (active) setError('Не удалось прочитать состояние оформления.'); });
    return () => { active = false; };
  }, [owner, pendingKey]);

  const writeOwned = useCallback((key: string, value: string | null) =>
    serializeDraftWrite(scope, async () => {
      if (!state.current.mounted || ownerDraft.current.scope !== scope || (draftEpoch.get(scope) ?? 0) !== epoch)
        throw new Error('Владелец корзины изменился.');
      await device.write(key, value);
    }), [epoch, scope]);

  const persist = useCallback(async (key: string, value: CartDraft) => {
    await writeOwned(key, JSON.stringify(value));
    if (state.current.mounted && state.current.scopedBranch === key) setStored({key, value});
  }, [writeOwned]);

  const sync = useCallback(async (initial: CartDraft, notices: boolean, mode = fulfillment.confirmed?.mode) => {
    if (!branchId) throw new Error('Выберите филиал.');
    let current = await fetchCart(api, branchId);
    if (state.current.scopedBranch !== scopedBranch || !state.current.mounted) throw new Error('Филиал изменился.');
    if (mode) current = await setCartContext(api, current, mode);
    const rejected: string[] = [];
    let remaining = [...initial.targets];
    for (const intent of initial.targets) {
      if (state.current.scopedBranch !== scopedBranch || !state.current.mounted) throw new Error('Филиал изменился.');
      const target = resolveCartAddition(current, intent);
      if (intent.pendingAdd != null) {
        remaining = remaining.map(line => line.id === target.id ? target : line);
        const beforeRequest = remaining.reduce(changeDraft, {
          cart: current, lines: current.items.filter(item => !item.gift).map(serverLine), targets: [], repeatNotices: initial.repeatNotices,
        });
        // Convert relative adds to an absolute quantity durably before any non-idempotent POST.
        await persist(scopedBranch, beforeRequest);
      }
      try {
        current = await reconcileLine(api, current, target);
      } catch (reason) {
        if (!(reason instanceof ApiError) || !reason.code || !acceptedCartReject.has(reason.code)) throw reason;
        rejected.push(`${target.name} · ${target.stars ? 'награда недоступна' : 'выбранная комплектация недоступна'}`);
      }
      remaining = remaining.filter((line) => line.id !== target.id);
      // Persist after each completed intent. A retry reconciles any remaining quantity against GET.
      const serverLines = current.items.filter(item => !item.gift).map(serverLine);
      const interim = remaining.reduce(changeDraft, {cart: current, lines: serverLines, targets: [], notices: rejected, repeatNotices: initial.repeatNotices});
      await persist(scopedBranch, interim);
    }
    const changes = [...(notices ? changesToCart(initial.cart, current) : []), ...rejected];
    const value = {cart: current, lines: current.items.filter(item => !item.gift).map(serverLine), targets: [], notices: changes, repeatNotices: initial.repeatNotices};
    await persist(scopedBranch, value);
    return value;
  }, [api, branchId, fulfillment.confirmed?.mode, persist, scopedBranch]);

  const run = useCallback(async function <T>(task: () => Promise<T>, fallback: string, onFailure?: (code?: string) => void): Promise<T | undefined> {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      return await task();
    } catch (reason) {
      if (state.current.mounted && state.current.pendingKey === pendingKey) {
        if (onFailure) onFailure(reason instanceof ApiError ? reason.code : undefined);
        else setError(reason instanceof ApiError ? fallback : reason instanceof Error ? reason.message : fallback);
      }
    } finally {
      lock.current = false;
      if (state.current.mounted) setBusy(false);
    }
  }, [pendingKey]);

  const loadDraft = useCallback(async () => readValue(await device.read(scopedBranch), emptyDraft()), [scopedBranch]);

  const refresh = useCallback(async () => {
    if (!online || !scopedBranch || pending || !checkoutReady) return;
    await run(async () => {
      const current = await sync(await loadDraft(), true);
      setPreview(null);
      return current;
    }, 'Не удалось обновить корзину. Черновик сохранён.');
  }, [checkoutReady, loadDraft, online, pending, run, scopedBranch, sync]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active' && !preview) void refresh();
    });
    return () => subscription.remove();
  }, [preview, refresh]);

  const mutateLine = useCallback(async (operationFn: (current: CartDraft) => DraftLine) => {
    if (!scopedBranch || pending || !checkoutReady) return false;
    return (await run(async () => {
      const current = await loadDraft();
      const value = changeDraft(current, operationFn(current));
      setPreview(null);
      await persist(scopedBranch, value);
      if (!online) return true;
      try {
        const synced = await sync(value, false);
        return (synced.notices?.length ?? 0) === 0;
      } catch {
        if (state.current.scopedBranch === scopedBranch) setError('Изменения сохранены на телефоне. Обновите корзину, когда появится связь.');
        return true;
      }
    }, 'Не удалось сохранить корзину.')) === true;
  }, [checkoutReady, loadDraft, online, pending, persist, run, scopedBranch, sync]);

  const addProduct = useCallback((product: Product, selection: Selection, quantity = 1, stars = false) => {
    if ((!stars && !selectionValid(product, selection)) || product.stopped || product.is_active === false) return Promise.resolve(false);
    const choices = selectedChoices(product, selection);
    const modifiers = choices.map(({id, quantity}) => ({id, quantity}));
    const id = draftIdentity(product.id, modifiers, stars);
    return mutateLine(current => {
      const increase = Number.isFinite(quantity) ? Math.min(99, Math.max(1, Math.floor(quantity))) : 1;
      const previous = current.lines.find(line => line.id === id);
      const target = current.targets.find(line => line.id === id);
      return {
        id, productId: product.id, name: product.name, image_url: product.photo_variants?.[0]?.url ?? product.photo_url,
        price: stars ? 0 : configuredPrice(product, selection),
        quantity: Math.min(99, (previous?.quantity ?? 0) + increase),
        modifiers, modifierNames: choices.map(modifier => modifier.name), stars,
        pendingAdd: !target || target.pendingAdd != null ? Math.min(99, (target?.pendingAdd ?? 0) + increase) : undefined,
      };
    });
  }, [mutateLine]);

  const setQuantity = useCallback((line: DraftLine, quantity: number) => (
    mutateLine(() => ({...line, pendingAdd: undefined, quantity: Math.min(99, Math.max(0, Math.floor(quantity)))}))
  ), [mutateLine]);

  const repeatOrder = useCallback(async (order: Order) => {
    if (!scopedBranch || pending || !checkoutReady) return false;
    return (await run(async () => {
      const synced = await sync(await loadDraft(), true);
      const before = synced.cart;
      if (!before || !state.current.mounted || state.current.scopedBranch !== scopedBranch) return false;
      let after: Cart;
      try {
        const response = await api<{data: Cart}>({
          path: `/client/cart/${encodeURIComponent(before.id)}/repeat/${encodeURIComponent(order.id)}`,
          method: 'POST',
        });
        after = response.data;
      } catch (reason) {
        if (reason instanceof ApiError && reason.status >= 400 && reason.status < 500) throw reason;
        // The server may have applied the repeat before the connection failed.
        // Show the cart for verification instead of replaying the POST.
        await persist(scopedBranch, {
          ...synced, repeatNotices: ['Не удалось подтвердить повтор заказа. Обновите корзину и проверьте позиции.'],
        });
        setPreview(null);
        return state.current.mounted && state.current.scopedBranch === scopedBranch;
      }
      await persist(scopedBranch, {
        cart: after, lines: after.items.filter(item => !item.gift).map(serverLine), targets: [],
        notices: synced.notices, repeatNotices: repeatOrderNotices(order, before, after),
      });
      setPreview(null);
      return state.current.mounted && state.current.scopedBranch === scopedBranch;
    }, 'Не удалось повторить заказ.')) === true;
  }, [api, checkoutReady, loadDraft, pending, persist, run, scopedBranch, sync]);

  const updateCart = useCallback(async (
    suffix: string | ((cart: Cart) => string), method: 'PUT' | 'POST' | 'DELETE', body?: unknown,
    failure = 'Не удалось применить изменение. Проверьте условия акции и повторите.',
    onFailure?: (code?: string) => void,
  ) => {
    if (!scopedBranch || pending || !checkoutReady) return false;
    return (await run(async () => {
      const synced = await sync(await loadDraft(), true);
      if (!synced.cart || state.current.scopedBranch !== scopedBranch) return false;
      const resource = typeof suffix === 'string' ? suffix : suffix(synced.cart);
      const response = await api<{data: Cart}>({path: `/client/cart/${encodeURIComponent(synced.cart.id)}${resource}`, method, body});
      await persist(scopedBranch, {
        cart: response.data, lines: response.data.items.filter(item => !item.gift).map(serverLine),
        targets: [], notices: changesToCart(synced.cart, response.data), repeatNotices: synced.repeatNotices,
      });
      setPreview(null);
      return true;
    }, failure, onFailure)) === true;
  }, [api, checkoutReady, loadDraft, pending, persist, run, scopedBranch, sync]);

  const editProduct = useCallback((line: DraftLine, product: Product, selection: Selection) => {
    if (line.productId !== product.id || !selectionValid(product, selection)) return Promise.resolve(false);
    const modifiers = selectedChoices(product, selection).map(({id, quantity}) => ({id, quantity}));
    return updateCart(cart => {
      const current = cart.items.find(item => !item.gift && serverLine(item).id === line.id);
      if (!current) throw new Error('Позиция уже изменилась. Откройте её из корзины ещё раз.');
      return `/items/${encodeURIComponent(current.key)}`;
    }, 'PUT', {modifiers}, 'Не удалось изменить комплектацию товара.');
  }, [updateCart]);

  const refreshPayment = useCallback(async () => {
    if (!branchId) return defaults;
    const request = ++paymentRequest.current;
    const current = () => state.current.mounted && state.current.scopedBranch === scopedBranch &&
      paymentRequest.current === request;
    setPaymentState('loading');
    try {
      const response = await api<StorefrontSnapshot>({path: `/client/storefront/v1/bootstrap?branch_id=${encodeURIComponent(branchId)}`});
      const selected = response.selected_branch;
      if (!selected || selected.id !== branchId) throw new Error('Филиал недоступен.');
      const methods = paymentNames.filter(method => atBranch(selected).payment_methods.includes(method));
      const [capabilities, loyalty] = await Promise.all([
        methods.includes('online') ? api<{saved_payment_methods_enabled?: boolean}>({path: '/client/capabilities'}) : Promise.resolve({saved_payment_methods_enabled: false}),
        api<{data: PaymentConfig['loyalty']}>({path: `/client/loyalty?branch_id=${encodeURIComponent(branchId)}`})
          .then(response => response.data).catch(() => defaults.loyalty),
      ]);
      const allowSaved = capabilities.saved_payment_methods_enabled === true;
      const saved = allowSaved ? (await api<{data: SavedMethod[]}>({path: '/client/payment-methods'})).data : [];
      const value = {methods, allowSaved, saved, loyalty};
      if (current()) {
        setPaymentConfig(value);
        setPaymentState('ready');
      }
      return value;
    } catch (reason) {
      if (current()) setPaymentState('error');
      throw reason;
    }
  }, [api, branchId, scopedBranch]);

  useEffect(() => {
    paymentRequest.current++;
    setPaymentConfig(defaults);
    setPaymentState('idle');
  }, [scopedBranch]);

  const prepareSnapshot = useCallback(async (options: CheckoutOptions, initial: CartDraft): Promise<Preview> => {
    if (!branchId || !fulfillment.confirmed || fulfillment.confirmed.branchId !== branchId)
      throw new Error('Выберите способ получения.');
    const chosen = fulfillment.confirmed;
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
  }, [api, branchId, fulfillment.confirmed, onScheduleChanged, refreshPayment, sync]);

  const replay = useCallback(async (saved: CheckoutPending, firstAttempt = false) => {
    if (!validPending(saved, owner) || state.current.pendingKey !== pendingKey || !state.current.mounted) return false;
    let receipt = saved.receipt;
    if (!receipt && !firstAttempt) receipt = (await recoverCheckout(api, saved).catch(() => null)) ?? undefined;
    if (!receipt) {
      try {
        receipt = await postCheckout(api, saved);
      } catch (reason) {
        // These explicit validation replies guarantee checkout did not create an order.
        if (reason instanceof ApiError && reason.status >= 400 && reason.status < 500 &&
            reason.code && cartConflict.has(reason.code) &&
            (firstAttempt || !paymentPreflight.has(reason.code))) {
          await writeOwned(pendingKey, null);
          if (state.current.pendingKey === pendingKey) {
            setOperation({key: pendingKey, value: null});
            setPreview(null);
            if (timeConflict.has(reason.code)) {
              setError('Это время недоступно. Выберите другое при оформлении.');
              if (saved.branch === branchId) onScheduleChanged?.();
            } else {
              setError(reason.code === 'combo_requires_delivest'
                ? 'Комбо недоступно. Вернитесь в корзину, удалите или замените его.'
                : 'Условия заказа изменились. Обновите корзину и подтвердите новый итог.');
            }
            if (reason.code === 'payment_method_disabled' || paymentPreflight.has(reason.code)) {
              await refreshPayment().catch(() => undefined);
            }
          }
          return requiresNewTotal.has(reason.code) ? 'requote' as const : false;
        }
        receipt = (await recoverCheckout(api, saved).catch(() => null)) ?? undefined;
        if (!receipt) {
          if (reason instanceof ApiError && reason.code === 'idempotency_conflict') {
            throw new Error('Сервер отклонил повтор этого оформления. Нажмите «Восстановить заказ» или обратитесь в поддержку.');
          }
          throw new Error('Ответ об оформлении не получен. Нажмите «Восстановить заказ», чтобы повторить ту же операцию.');
        }
      }
    }
    if (!saved.receipt) {
      const completed = {...saved, receipt};
      await writeOwned(pendingKey, JSON.stringify(completed));
      if (state.current.pendingKey === pendingKey) setOperation({key: pendingKey, value: completed});
    }
    if (!state.current.mounted || state.current.pendingKey !== pendingKey) return false;
    await writeOwned(cartStorageKey(config, owner, saved.branch), null);
    if (state.current.scopedBranch === cartStorageKey(config, owner, saved.branch)) {
      setStored({key: state.current.scopedBranch, value: emptyDraft()});
      setPreview(null);
    }
    onOrder(receipt.id, receipt.url);
    return true;
  }, [api, branchId, config, onOrder, onScheduleChanged, owner, pendingKey, refreshPayment, writeOwned]);

  const retry = useCallback(async () => {
    if (!checkoutReady) return false;
    return (await run(async () => {
      const saved = readValue<CheckoutPending | null>(await device.read(pendingKey), null);
      return saved ? replay(saved) : false;
    }, 'Не удалось восстановить заказ. Повторите ещё раз.')) === true;
  }, [checkoutReady, pendingKey, replay, run]);

  const submit = useCallback(async (options: CheckoutOptions, displayedTotal: number) => {
    if (!online || !checkoutReady || pending || !scopedBranch) return false;
    return (await run(async () => {
      const existing = readValue<CheckoutPending | null>(await device.read(pendingKey), null);
      if (existing) return replay(existing);
      const next = await prepareSnapshot(options, await loadDraft());
      if (state.current.scopedBranch !== scopedBranch || !state.current.mounted) return false;
      if (preview ? next.fingerprint !== preview.fingerprint : next.total !== displayedTotal || next.changes.length > 0) {
        setPreview({...next, changes: [...next.changes, 'Итог обновился. Проверьте изменения и подтвердите заказ.']});
        return false;
      }
      const saved = {owner, branch: next.body.branch_id, key: await device.uuid(), body: next.body};
      if (state.current.scopedBranch !== scopedBranch || !state.current.mounted) return false;
      await writeOwned(pendingKey, JSON.stringify(saved));
      setOperation({key: pendingKey, value: saved});
      const accepted = await replay(saved, true);
      if (accepted === 'requote' && state.current.mounted && state.current.scopedBranch === scopedBranch &&
          !(await device.read(pendingKey))) {
        try {
          const updated = await prepareSnapshot(options, await loadDraft());
          if (state.current.mounted && state.current.scopedBranch === scopedBranch) {
            setPreview({...updated, changes: [...updated.changes, 'Проверьте изменения и подтвердите новый итог.']});
          }
        } catch {
          // A branch or payment conflict may need an explicit new choice before preview can be rebuilt.
        }
      }
      return accepted === true;
    }, 'Не удалось оформить заказ.')) === true;
  }, [checkoutReady, loadDraft, online, owner, pending, pendingKey, prepareSnapshot, preview, replay, run, scopedBranch, writeOwned]);

  const acknowledgeReceipt = useCallback(async (id: string) => {
    if (!state.current.mounted || state.current.pendingKey !== pendingKey) return;
    try {
      const current = readValue<CheckoutPending | null>(await device.read(pendingKey), null);
      if (!current || !validPending(current, owner) || current.receipt?.id !== id) return;
      await writeOwned(pendingKey, null);
      if (state.current.mounted && state.current.pendingKey === pendingKey) setOperation({key: pendingKey, value: null});
    } catch {
      // The persisted response can still be recovered if clearing storage fails.
    }
  }, [owner, pendingKey, writeOwned]);

  const clearPreview = useCallback(() => setPreview(null), []);

  return {
    addProduct, editProduct, setQuantity, repeatOrder, refresh, draft, pending, preview, busy, error, paymentConfig, paymentState, online,
    quantity: draft.lines.reduce((sum, line) => sum + line.quantity, 0),
    maxStars: draft.cart && !draft.targets.length ? maxSpend(draft.cart, atBranch(branch), paymentConfig.loyalty) : 0,
    ready: checkoutReady && (!scopedBranch || stored?.key === scopedBranch),
    refreshPayment, submit, retry, acknowledgeReceipt, clearPreview,
    changePromo: (code: string | null, onFailure: (code?: string) => void) => {
      const {method, body} = promoMutation(code);
      return updateCart('/promo_code', method, body, undefined, onFailure);
    },
    chooseGifts: (promotionId: string, productIds: string[]) =>
      updateCart(`/promotions/${encodeURIComponent(promotionId)}/gifts`, 'PUT', {product_ids: productIds}),
    removeSaved: (method: string) => run(async () => {
      await api({path: `/client/payment-methods/${encodeURIComponent(method)}`, method: 'DELETE'});
      await refreshPayment();
    }, 'Не удалось удалить сохранённый способ.'),
  };
}
