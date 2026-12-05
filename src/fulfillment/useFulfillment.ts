import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {device} from '../diagnosticsApi';
import type {ApiRequest} from '../diagnosticsApi';
import {
  addressAt, cartChanges, deliverySettings, encodeFulfillmentChoice, fulfillmentMethods, getQuote, getSavedAddresses,
  hasPoint, loadCart, restoreFulfillmentChoice, splitStreetLine, storeAddress, suggestionsFor,
} from './fulfillment';
import type {Address, DeliveryQuote, FulfillmentCart, FulfillmentChoice, Mode} from './fulfillment';
import {branchNotice, orderTimes} from '../orderTime';
import type {Branch, StorefrontSnapshot} from '../storefront';

type Options = {addressMap?: boolean | null; branchRevision?: string; addressSelectionKey?: string; writePrivate?: typeof device.write};
type CustomerMode = Exclude<Mode, 'dine_in'>;

function customerMethods(branch: Branch | null | undefined): CustomerMode[] {
  return fulfillmentMethods(branch).filter((mode): mode is CustomerMode => mode !== 'dine_in');
}
const defaultMessage = 'Не удалось обновить условия получения. Попробуйте ещё раз.';

function manualAddress(text: string): Address | null {
  const label = text.trim();
  if (!label) return null;
  return {label, ...splitStreetLine(label), latitude: null, longitude: null};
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
  const [addressBookError, setAddressBookError] = useState('');
  const [savingAddress, setSavingAddress] = useState(false);
  const savingAddressRef = useRef(false);
  const [quote, setQuote] = useState<DeliveryQuote | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [freshDetails, setFreshDetails] = useState<{
    branch: Branch;
    addressMap?: boolean | null;
  } | null>(null);
  const [cart, setCart] = useState<FulfillmentCart | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [locating, setLocating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [changes, setChanges] = useState<string[]>([]);
  const [choices, setChoices] = useState<Record<string, FulfillmentChoice>>({});
  const [loadedChoiceKey, setLoadedChoiceKey] = useState<string | null>(null);
  const suggestionGeneration = useRef(0);
  const quoteGeneration = useRef(0);
  const addressGeneration = useRef(0);
  const draftGeneration = useRef(0);
  const lastCart = useRef<{branchId: string; cart: FulfillmentCart | null} | null>(null);
  const confirmationPending = useRef(false);
  const latestBranch = useRef(branch?.id);
  latestBranch.current = branch?.id;
  const branchId = branch?.id;
  const city = branch?.branch_info?.city;
  const latestDetails = freshDetails?.branch.id === branchId ? freshDetails : null;
  const currentBranch = latestDetails?.branch ?? branch;
  const methods = useMemo(() => customerMethods(currentBranch), [currentBranch]);
  const settings = deliverySettings(currentBranch, latestDetails?.addressMap ?? options.addressMap);
  const addressSelectionKey = options.addressSelectionKey;
  const writePrivate = options.writePrivate ?? device.write;
  const choiceScope = addressSelectionKey ? addressSelectionKey + '/fulfillment/' : '';
  const choiceKey = branchId ? choiceScope + encodeURIComponent(branchId) : null;
  const savedChoice = choiceKey ? choices[choiceKey] : undefined;
  const choiceReady = !addressSelectionKey || !choiceKey || !!savedChoice || loadedChoiceKey === choiceKey;
  const confirmed = savedChoice && methods.includes(savedChoice.mode) &&
    (savedChoice.mode !== 'delivery' || (savedChoice.address && isComplete(savedChoice.address, settings.requiresCoordinates)))
    ? savedChoice : null;
  const candidateAddress = useMemo(
    () => address ?? (!settings.requiresCoordinates ? manualAddress(query) : null),
    [address, query, settings.requiresCoordinates],
  );

  useEffect(() => {
    if (!addressSelectionKey || !branchId || !choiceKey || savedChoice) return;
    let active = true;
    void device.read(choiceKey)
      .then(raw => active ? restoreFulfillmentChoice(branchId, raw, () => getSavedAddresses(api)) : null)
      .then(choice => {
        if (active && choice) setChoices(previous => previous[choiceKey] ? previous : {...previous, [choiceKey]: choice});
      })
      .catch(() => undefined)
      .finally(() => { if (active) setLoadedChoiceKey(choiceKey); });
    return () => { active = false; };
  }, [addressSelectionKey, api, branchId, choiceKey, savedChoice]);

  const invalidateDraft = useCallback(() => {
    draftGeneration.current += 1;
    quoteGeneration.current += 1;
    setQuote(null);
    setLoadingQuote(false);
    setError('');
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
    setAddressBookError('');
    try {
      const [list, preferredId] = await Promise.all([
        getSavedAddresses(api),
        options.addressSelectionKey ? device.read(options.addressSelectionKey).catch(() => null) : null,
      ]);
      setSavedAddresses(list);
      return list.find(item => preferredId && item.id === preferredId) ?? list[0] ?? null;
    } catch {
      setAddressBookError('Не удалось загрузить адреса. Попробуйте ещё раз.');
      return undefined;
    }
  }, [api, options.addressSelectionKey]);

  const saveDeliveryAddress = useCallback(async (id: string | null, details: Partial<Address>) => {
    if (savingAddressRef.current || !candidateAddress) return null;
    const value = {...candidateAddress, ...details, id: id ?? undefined};
    if (!isComplete(value, settings.requiresCoordinates) || !value.house?.trim() || (settings.showCity && !value.city?.trim())) {
      setAddressBookError('Укажите улицу и дом для доставки.');
      return null;
    }
    savingAddressRef.current = true;
    setSavingAddress(true);
    setAddressBookError('');
    try {
      const saved = await storeAddress(api, value);
      setSavedAddresses(previous => [saved, ...previous.filter(item => item.id !== saved.id)]);
      selectAddress(saved);
      return saved;
    } catch {
      setAddressBookError('Не удалось сохранить адрес. Проверьте данные и повторите.');
      return null;
    } finally {
      savingAddressRef.current = false;
      setSavingAddress(false);
    }
  }, [api, candidateAddress, selectAddress, settings.requiresCoordinates, settings.showCity]);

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
        setChanges(cartChanges(lastCart.current.cart, freshCart));
      }
      lastCart.current = {branchId, cart: freshCart};
      setCart(freshCart);
      if (mode !== 'delivery' || !settings.requiresCoordinates || !candidateAddress || !isComplete(candidateAddress, true)) {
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
    currentBranch?.branch_info, confirmed?.mode ?? mode, (confirmed ? confirmed.quote : quote)?.minutes ?? null,
    now, cart?.prep_minutes ?? null,
  ), [currentBranch?.branch_info, cart?.prep_minutes, confirmed, mode, now, quote]);
  const notice = useMemo(() => currentBranch?.branch_info ? branchNotice(currentBranch.branch_info, now) : null,
    [currentBranch?.branch_info, now]);

  const confirm = useCallback(async (details: Partial<Address> = {}, pickupBranchId?: string) => {
    const targetId = mode === 'pickup' ? pickupBranchId ?? branchId : branchId;
    if (!targetId || confirmationPending.current) return false;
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
      let resultQuote: DeliveryQuote | null = null;
      if (mode === 'pickup' || settings.requiresCoordinates) {
        const response = await api<StorefrontSnapshot>({
          path: `/client/storefront/v1/bootstrap?branch_id=${encodeURIComponent(targetId)}`,
        });
        if (!active()) return false;
        const currentBranch = response.selected_branch;
        if (currentBranch?.id !== targetId || !customerMethods(currentBranch).includes(mode)) {
          setError('Этот способ получения сейчас недоступен. Выберите другой.');
          return false;
        }
        if (targetId === branchId) setFreshDetails({branch: currentBranch, addressMap: response.franchise?.address_map});
        const freshSettings = deliverySettings(currentBranch, response.franchise?.address_map ?? options.addressMap);
        if (value && !isComplete(value, freshSettings.requiresCoordinates)) {
          setError('Для этого адреса нужно подтвердить точку на карте.');
          return false;
        }
        if (value && freshSettings.requiresCoordinates) {
          const subtotal = lastCart.current?.branchId === targetId ? lastCart.current.cart?.total_amount ?? 0 : 0;
          resultQuote = await getQuote(api, targetId, value, subtotal, true);
          if (!active()) return false;
          setQuote(resultQuote);
          if (resultQuote.status !== 'ok' && resultQuote.status !== 'below_minimum') {
            setError('Доставка по этому адресу недоступна. Укажите другой адрес или выберите самовывоз.');
            return false;
          }
        }
      }
      if (!active()) return false;
      const choice = {branchId: targetId, mode, address: value, quote: resultQuote};
      const targetKey = choiceScope + encodeURIComponent(targetId);
      if (addressSelectionKey) {
        await Promise.all([
          writePrivate(targetKey, encodeFulfillmentChoice(choice)),
          value?.id ? writePrivate(addressSelectionKey, value.id) : Promise.resolve(),
        ]).catch(() => undefined);
        if (!active()) return false;
      }
      if (value) {
        changeAddress(value);
        changeQuery(value.label);
      }
      setChoices(previous => ({...previous, [targetKey]: choice}));
      if (targetId !== branchId) onBranchChange(targetId);
      return true;
    } catch {
      if (active()) setError(defaultMessage);
      return false;
    } finally {
      confirmationPending.current = false;
      setConfirming(false);
    }
  }, [addressSelectionKey, api, branchId, candidateAddress, choiceScope, mode, onBranchChange, options.addressMap, settings.requiresCoordinates, writePrivate]);

  return {
    mode, query, address, suggestions, suggestionError, savedAddresses, quote, schedule,
    busy: loadingQuote || locating || confirming, confirming, locating, error, changes,
    confirmed, choiceReady, methods, ...settings,
    branchNotice: notice, addressBookError, savingAddress,
    clearAddressBookError: () => setAddressBookError(''),
    setMode, setQuery, selectAddress, selectPoint, loadSaved, saveDeliveryAddress, refresh, confirm,
  };
}
