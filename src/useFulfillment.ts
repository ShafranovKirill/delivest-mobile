import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppState} from 'react-native';
import type {ApiRequest} from './diagnosticsApi';
import {
  addressAt, cartChanges, deliverySettings, fulfillmentMethods, getQuote, getSavedAddresses,
  hasPoint, loadCart, storeAddress, suggestionsFor, updateCartMode,
} from './fulfillment';
import type {Address, DeliveryQuote, FulfillmentCart, Mode} from './fulfillment';
import {orderTimes} from './orderTime';
import type {Branch, StorefrontSnapshot} from './storefront';

type Options = {addressMap?: boolean | null; branchRevision?: string};
type CustomerMode = Exclude<Mode, 'dine_in'>;

function customerMethods(branch: Branch | null | undefined): CustomerMode[] {
  return fulfillmentMethods(branch).filter((mode): mode is CustomerMode => mode !== 'dine_in');
}
export type FulfillmentChoice = {
  branchId: string;
  mode: Mode;
  address: Address | null;
  time: string | null;
  quote: DeliveryQuote | null;
};

const defaultMessage = 'Не удалось обновить условия получения. Попробуйте ещё раз.';

function manualAddress(text: string): Address | null {
  const label = text.trim();
  if (!label) return null;
  return {label, street: label, latitude: null, longitude: null};
}

function isComplete(address: Address, requiresCoordinates: boolean) {
  return requiresCoordinates ? hasPoint(address) && !!address.street && !!address.house : !!address.street;
}

export function useFulfillment(
  api: ApiRequest,
  branch: Branch | null | undefined,
  onBranchChange: (branchId: string) => void,
  options: Options = {},
) {
  const [mode, changeMode] = useState<CustomerMode>('delivery');
  const [query, changeQuery] = useState('');
  const [address, changeAddress] = useState<Address | null>(null);
  const [suggestions, setSuggestions] = useState<Address[]>([]);
  const [suggestionError, setSuggestionError] = useState('');
  const [savedAddresses, setSavedAddresses] = useState<Address[]>([]);
  const [quote, setQuote] = useState<DeliveryQuote | null>(null);
  const [time, changeTime] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [freshDetails, setFreshDetails] = useState<{
    branch: Branch;
    addressMap?: boolean | null;
  } | null>(null);
  const [cart, setCart] = useState<FulfillmentCart | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [changes, setChanges] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState<FulfillmentChoice | null>(null);
  const suggestionGeneration = useRef(0);
  const quoteGeneration = useRef(0);
  const addressGeneration = useRef(0);
  const draftGeneration = useRef(0);
  const lastCart = useRef<{branchId: string; cart: FulfillmentCart | null} | null>(null);
  const comparisonCart = useRef<FulfillmentCart | null>(null);
  const confirmationPending = useRef(false);
  const savePending = useRef(false);
  const latestBranch = useRef(branch?.id);
  latestBranch.current = branch?.id;
  const branchId = branch?.id;
  const city = branch?.branch_info?.city;
  const latestDetails = freshDetails?.branch.id === branchId ? freshDetails : null;
  const currentBranch = latestDetails?.branch ?? branch;
  const methods = useMemo(() => customerMethods(currentBranch), [currentBranch]);
  const settings = deliverySettings(currentBranch, latestDetails?.addressMap ?? options.addressMap);
  const candidateAddress = useMemo(
    () => address ?? (!settings.requiresCoordinates ? manualAddress(query) : null),
    [address, query, settings.requiresCoordinates],
  );

  const invalidateDraft = useCallback((resetTime = true) => {
    draftGeneration.current += 1;
    quoteGeneration.current += 1;
    setQuote(null);
    setLoadingQuote(false);
    setError('');
    if (resetTime) changeTime(null);
  }, []);

  useEffect(() => {
    invalidateDraft();
    setFreshDetails(null);
    setLocating(false);
    return () => {
      draftGeneration.current += 1;
      quoteGeneration.current += 1;
      addressGeneration.current += 1;
    };
  }, [branchId, invalidateDraft]);

  useEffect(() => { setFreshDetails(null); }, [options.addressMap, options.branchRevision]);

  const setMode = useCallback((value: CustomerMode) => {
    if (value === mode) return;
    if (lastCart.current) comparisonCart.current ??= lastCart.current.cart;
    addressGeneration.current += 1;
    setLocating(false);
    setChanges([]);
    invalidateDraft();
    changeMode(value);
  }, [invalidateDraft, mode]);

  useEffect(() => {
    if (methods[0] && !methods.includes(mode)) setMode(methods[0]);
  }, [methods, mode, setMode]);

  const setQuery = useCallback((value: string) => {
    addressGeneration.current += 1;
    suggestionGeneration.current += 1;
    setSuggestions([]);
    setSuggestionError('');
    setLocating(false);
    invalidateDraft();
    changeAddress(null);
    changeQuery(value);
  }, [invalidateDraft]);

  const selectAddress = useCallback((value: Address) => {
    addressGeneration.current += 1;
    suggestionGeneration.current += 1;
    setSuggestions([]);
    setSuggestionError('');
    setLocating(false);
    invalidateDraft();
    changeAddress(value);
    changeQuery(value.label);
  }, [invalidateDraft]);

  useEffect(() => {
    if (mode !== 'delivery' || address || query.trim().length < 3) return;
    const generation = ++suggestionGeneration.current;
    const timer = setTimeout(() => {
      void suggestionsFor(api, query, city).then((values) => {
        if (generation === suggestionGeneration.current) setSuggestions(values);
      }, () => {
        if (generation === suggestionGeneration.current) {
          setSuggestionError('Подсказки недоступны. Можно продолжить ввод адреса.');
        }
      });
    }, 350);
    return () => {
      clearTimeout(timer);
      suggestionGeneration.current += 1;
    };
  }, [address, api, city, mode, query]);

  const selectPoint = useCallback(async (latitude: number, longitude: number) => {
    const point = {label: '', latitude, longitude};
    if (!hasPoint(point)) return false;
    const generation = ++addressGeneration.current;
    const targetBranch = latestBranch.current;
    setLocating(true);
    invalidateDraft();
    try {
      const match = await addressAt(api, latitude, longitude);
      if (generation !== addressGeneration.current || targetBranch !== latestBranch.current) return false;
      const value = match ?? (address ?? manualAddress(query));
      if (!value) {
        setError('Дом на карте не найден. Укажите адрес вручную и повторите выбор точки.');
        return false;
      }
      selectAddress({...value, ...point, label: value.label});
      if (!match) setSuggestionError('Дом на карте не найден. Используется введённый адрес.');
      return true;
    } catch {
      if (generation !== addressGeneration.current || targetBranch !== latestBranch.current) return false;
      const value = address ?? manualAddress(query);
      if (value) {
        selectAddress({...value, ...point, label: value.label});
        setSuggestionError('Не удалось определить дом по точке. Используется введённый адрес.');
        return true;
      }
      setError('Не удалось определить адрес на карте. Введите адрес вручную.');
      return false;
    } finally {
      if (generation === addressGeneration.current) setLocating(false);
    }
  }, [address, api, invalidateDraft, query, selectAddress]);

  const loadSaved = useCallback(async () => {
    try {
      setSavedAddresses(await getSavedAddresses(api));
    } catch {
      setError('Не удалось загрузить сохранённые адреса.');
    }
  }, [api]);

  const saveAddress = useCallback(async (details: Partial<Address> = {}) => {
    if (!candidateAddress || savePending.current) return false;
    const value = {...candidateAddress, ...details};
    if (!isComplete(value, settings.requiresCoordinates)) {
      setError('Укажите улицу, дом и точку на карте.');
      return false;
    }
    const generation = addressGeneration.current;
    const targetBranch = latestBranch.current;
    const active = () => generation === addressGeneration.current && targetBranch === latestBranch.current;
    savePending.current = true;
    setSaving(true);
    setError('');
    try {
      const saved = await storeAddress(api, value);
      if (active()) selectAddress(saved);
      await loadSaved();
      return true;
    } catch {
      if (active()) setError('Не удалось сохранить адрес.');
      return false;
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  }, [api, candidateAddress, loadSaved, selectAddress, settings.requiresCoordinates]);

  const refresh = useCallback(async () => {
    if (!branchId || confirmationPending.current) return false;
    const generation = ++quoteGeneration.current;
    const active = () => generation === quoteGeneration.current && branchId === latestBranch.current;
    setLoadingQuote(true);
    setError('');
    try {
      const freshCart = await loadCart(api, branchId, true);
      if (!active()) return false;
      if (lastCart.current?.branchId !== branchId && lastCart.current) {
        comparisonCart.current ??= lastCart.current.cart;
        setChanges(cartChanges(comparisonCart.current, freshCart));
      }
      lastCart.current = {branchId, cart: freshCart};
      setCart(freshCart);
      if (mode !== 'delivery' || !candidateAddress || !isComplete(candidateAddress, settings.requiresCoordinates)) {
        setQuote(null);
        return true;
      }
      const result = await getQuote(api, branchId, candidateAddress, freshCart?.total_amount ?? 0, settings.requiresCoordinates);
      if (!active()) return false;
      setQuote(result);
      return true;
    } catch {
      if (active()) {
        setQuote(null);
        setError(defaultMessage);
      }
      return false;
    } finally {
      if (active()) setLoadingQuote(false);
    }
  }, [api, branchId, candidateAddress, mode, settings.requiresCoordinates]);

  useEffect(() => {
    const timer = setTimeout(() => { void refresh(); }, candidateAddress && !address ? 350 : 0);
    return () => {
      clearTimeout(timer);
      quoteGeneration.current += 1;
    };
  }, [address, candidateAddress, refresh, options.branchRevision]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setNow(new Date());
        void refresh();
      }
    });
    return () => {
      clearInterval(timer);
      listener.remove();
    };
  }, [refresh]);

  const schedule = useMemo(() => orderTimes(
    currentBranch?.branch_info, mode, quote?.minutes ?? null, now, cart?.prep_minutes ?? null,
  ), [currentBranch?.branch_info, cart?.prep_minutes, mode, now, quote?.minutes]);

  const setTime = useCallback((value: string | null) => {
    draftGeneration.current += 1;
    changeTime(value);
  }, []);

  const changeBranch = useCallback((id: string) => {
    if (id === branchId || confirmationPending.current) return;
    if (lastCart.current) comparisonCart.current ??= lastCart.current.cart;
    invalidateDraft();
    addressGeneration.current += 1;
    setLocating(false);
    setCart(null);
    onBranchChange(id);
  }, [branchId, invalidateDraft, onBranchChange]);

  const confirm = useCallback(async (details: Partial<Address> = {}) => {
    if (!branchId || confirmationPending.current) return false;
    const value = mode === 'delivery' && candidateAddress ? {...candidateAddress, ...details} : null;
    if (mode === 'delivery' && (!value || !isComplete(value, settings.requiresCoordinates))) {
      setError(settings.requiresCoordinates ? 'Укажите адрес и подтвердите точку на карте.' : 'Укажите адрес доставки.');
      return false;
    }
    const generation = draftGeneration.current;
    const active = () => generation === draftGeneration.current && branchId === latestBranch.current;
    confirmationPending.current = true;
    quoteGeneration.current += 1;
    setLoadingQuote(false);
    setConfirming(true);
    setError('');
    try {
      const response = await api<StorefrontSnapshot>({
        path: `/client/storefront/v1/bootstrap?branch_id=${encodeURIComponent(branchId)}`,
      });
      if (!active()) return false;
      const currentBranch = response.selected_branch;
      if (currentBranch?.id !== branchId) {
        setError('Филиал сейчас недоступен. Выберите другой.');
        return false;
      }
      setFreshDetails({branch: currentBranch, addressMap: response.franchise?.address_map});
      if (!customerMethods(currentBranch).includes(mode)) {
        setError('Этот способ получения сейчас недоступен. Выберите другой.');
        return false;
      }
      setNow(new Date());
      const freshSettings = deliverySettings(currentBranch, response.franchise?.address_map ?? options.addressMap);
      if (value && !isComplete(value, freshSettings.requiresCoordinates)) {
        setError('Для этого адреса нужно подтвердить точку на карте.');
        return false;
      }
      const original = await loadCart(api, branchId, true);
      if (!active()) return false;
      const initialQuote = value
        ? await getQuote(api, branchId, value, original?.total_amount ?? 0, freshSettings.requiresCoordinates)
        : null;
      if (!active()) return false;
      let available = orderTimes(
        currentBranch.branch_info, mode, initialQuote?.minutes ?? null, new Date(), original?.prep_minutes ?? null,
      );
      if (!available.isAvailable(time)) {
        setQuote(initialQuote);
        setCart(original);
        changeTime(null);
        if (!available.paused) setError('Это время больше недоступно. Выберите другое.');
        return false;
      }

      if (initialQuote && initialQuote.status !== 'ok' && initialQuote.status !== 'below_minimum') {
        setQuote(initialQuote);
        setError('Доставка по этому адресу недоступна. Укажите другой адрес или выберите самовывоз.');
        return false;
      }
      const result = original ? await updateCartMode(api, original, mode) : null;
      if (!active()) return false;
      const resultQuote = value
        ? await getQuote(api, branchId, value, result?.total_amount ?? 0, freshSettings.requiresCoordinates)
        : null;
      if (!active()) return false;
      const oldCart = comparisonCart.current ?? lastCart.current?.cart ?? original;
      const differences = cartChanges(oldCart, result);
      comparisonCart.current = null;
      lastCart.current = {branchId, cart: result};
      setCart(result);
      if (differences.length > 0) setChanges(differences);
      setQuote(resultQuote);
      available = orderTimes(
        currentBranch.branch_info, mode, resultQuote?.minutes ?? null, new Date(), result?.prep_minutes ?? null,
      );
      if (!available.isAvailable(time)) {
        changeTime(null);
        setError('Это время больше недоступно. Выберите другое.');
        return false;
      }
      if (resultQuote && resultQuote.status !== 'ok' && resultQuote.status !== 'below_minimum') {
        setError('Доставка по этому адресу недоступна. Укажите другой адрес или выберите самовывоз.');
        return false;
      }
      setConfirmed({branchId, mode, address: value, time, quote: resultQuote});
      return true;
    } catch {
      if (active()) setError(defaultMessage);
      return false;
    } finally {
      confirmationPending.current = false;
      setConfirming(false);
    }
  }, [api, branchId, candidateAddress, mode, options.addressMap, settings.requiresCoordinates, time]);

  return {
    mode, query, address, suggestions, suggestionError, savedAddresses, quote, time, schedule,
    busy: loadingQuote || locating || saving || confirming, confirming, locating, error, changes,
    confirmed, methods, ...settings,
    setMode, setQuery, selectAddress, selectPoint, loadSaved, saveAddress, setTime, refresh, confirm, changeBranch,
  };
}
