import {BasketLoader} from './BasketLoader';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  BackHandler,
  Easing,
  FlatList,
  Image,
  type FlatListProps,
  Modal,
  Pressable,
  requireNativeComponent,
  ScrollView,
  type ScrollViewInstance,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewProps,
} from 'react-native';
import {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';
import {ApiError, device, type DiagnosticsConfig, type ApiRequest} from './diagnosticsApi';
import {FulfillmentPanel} from './FulfillmentPanel';
import {CheckIcon} from './CheckIcon';
import {useFulfillment} from './useFulfillment';
import type {MobileTarget} from './mobileLinks';
import type {useMobilePush} from './useMobilePush';
import {StageFiveCartPanel} from './StageFiveCartPanel';
import {cartStorageScope, draftTotals, type DraftLine} from './stageFiveCart';
import {StoryViewer} from './StoryViewer';
import {ProfileHome, ProfileLoyalty, ProfileSectionPanel, type ProfileSection} from './ProfilePanel';
import {StageFiveOrders} from './StageFiveOrders';
import {ClosedNotice, FulfillmentNotice} from './StorefrontNotices';
import type {Order} from './stageFiveOrders';
import {privateStorageWriter, useStageFiveCart} from './useStageFiveCart';
import {
  adjustModifier,
  Branch,
  Category,
  configuredPrice,
  fetchStorefront,
  initialSelection,
  initialStorefrontBranch,
  mediaUrl,
  money,
  Product,
  readStorefrontCache,
  Selection,
  selectionCount,
  selectionValid,
  StorefrontSnapshot,
  toggleModifier,
} from './storefront';

type MenuRow = {key: string; category?: Category; heading?: boolean; products?: Product[]};

const storefrontInset = 16;
const storefrontIcons = {
  brand: require('./icons/delivest.png'),
  profile: require('./icons/profile.png'),
  bonusStar: require('./icons/storefront/bonus_star.png'),
  bonusShade: require('./icons/storefront/bonus-shade.png'),
};
const AnimatedSafeAreaView = Animated.createAnimatedComponent(SafeAreaView);
const ProductSheet = requireNativeComponent<ViewProps & {onProductSheetDismiss: () => void}>('DelivestProductSheet');
type Tab = 'menu' | 'basket' | 'bonus' | 'profile';
type OrderMode = 'active' | 'history' | 'methods';
type Props = {
  config: DiagnosticsConfig;
  api: ApiRequest;
  owner: string;
  online: boolean;
  onReconnect: () => void;
  onLogout: () => void;
  bonusTargetVersion?: number;
  orderTarget?: {id: string; version: number} | null;
  storefrontTarget: {link: Extract<MobileTarget, {type: 'product' | 'cart'}>; version: number} | null;
  promoTarget: {code: string} | null;
  onTargetUnavailable: () => void;
  push: ReturnType<typeof useMobilePush>;
};

function Photo({
  url,
  apiUrl,
  style,
  styles,
  contain = false,
}: {
  url?: string | null;
  apiUrl: string;
  style: object;
  styles: StorefrontStyles;
  contain?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const source = mediaUrl(url, apiUrl);
  useEffect(() => setFailed(false), [source]);
  return (
    <View style={[styles.photoFallback, style]}>
      {source && !failed ? (
        <Image
          source={{uri: source}}
          style={styles.fullImage}
          resizeMode={contain ? 'contain' : 'cover'}
          onError={() => setFailed(true)}
        />
      ) : contain ? (
        <Text style={styles.muted}>Фото недоступно</Text>
      ) : null}
    </View>
  );
}

function StoryArtwork({url, apiUrl, title, styles}: {url?: string | null; apiUrl: string; title?: string | null; styles: StorefrontStyles}) {
  const [failed, setFailed] = useState(false);
  const source = mediaUrl(url, apiUrl);
  useEffect(() => setFailed(false), [source]);
  if (!source || failed) return <Text style={styles.storyFallback}>{title}</Text>;
  return (
    <>
      <Image source={{uri: source}} style={styles.storyBackdrop} blurRadius={16} resizeMode="cover" />
      <Image source={{uri: source}} style={styles.storyForeground} resizeMode="contain" onError={() => setFailed(true)} />
    </>
  );
}

export function Storefront({config, api, owner, online, onReconnect, onLogout, bonusTargetVersion, orderTarget, storefrontTarget, promoTarget, onTargetUnavailable, push}: Props) {
  const {height: windowHeight} = useWindowDimensions();
  const {bottom: bottomInset} = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>('menu');
  const [profileSection, setProfileSection] = useState<ProfileSection | null>(null);
  const [orderSupportPhone, setOrderSupportPhone] = useState<string | null>(null);
  const appliedLink = useRef(0);
  const [orderMode, setOrderMode] = useState<OrderMode | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [initialPayment, setInitialPayment] = useState<{id: string; url: string} | null>(null);
  const [returnedOrderId, setReturnedOrderId] = useState<string | null>(null);
  const presentedReceipt = useRef<string | null>(null);
  useEffect(() => {
    if (bonusTargetVersion) {
      setOrderId(null);
      setOrderMode(null);
      setProfileSection(null);
      setTab('bonus');
    }
  }, [bonusTargetVersion]);
  const writePrivate = useMemo(() => privateStorageWriter(config, owner), [config, owner]);
  const branchStorageKey = cartStorageScope(config, owner) + '/last-branch';
  const catalogScope = `${config.apiUrl}/${config.registryAppId}/catalog/`;
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const catalogRequest = useRef<AbortController | null>(null);
  const initialSnapshot = useRef<StorefrontSnapshot | null>(null);
  const [branchId, setBranchId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<StorefrontSnapshot | null>(null);
  const [knownBranches, setKnownBranches] = useState<Branch[]>([]);
  const [theme, setTheme] = useState({
    name: config.displayName || 'Delivest',
    color: config.primary,
    dark: false,
    logo: null as string | null,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const menuScroll = useRef<FlatList<MenuRow>>(null);
  const categoryScroll = useRef<ScrollViewInstance>(null);
  const chipOffsets = useRef<Record<string, number>>({});
  const categoryBarHeight = useRef(72);
  const categoryJump = useRef<{index: number; attempts: number} | null>(null);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [branchOpen, setBranchOpen] = useState(false);
  const branchSheetOffset = useRef(new Animated.Value(0)).current;
  const [productId, setProductId] = useState<string | null>(null);
  const [editingLine, setEditingLine] = useState<DraftLine | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const closeProduct = useCallback(() => {
    setProductId(null);
    setEditingLine(null);
  }, []);
  useEffect(() => {
    if (tab !== 'basket') setCheckoutOpen(false);
  }, [tab]);
  const [storyIndex, setStoryIndex] = useState<number | null>(null);
  const [bonusFromProfile, setBonusFromProfile] = useState(false);
  const [fulfillmentOpen, setFulfillmentOpen] = useState(false);
  const [fulfillmentMode, setFulfillmentMode] = useState<'delivery' | 'pickup' | undefined>();
  const [fulfillmentPrompt, setFulfillmentPrompt] = useState(false);
  const [selection, setSelection] = useState<Selection>({});
  const [addingProduct, setAddingProduct] = useState(false);
  const adding = useRef(false);
  const generation = useRef(0);
  const activeBranch = useRef<string | null>(branchId);
  const snapshotRef = useRef<StorefrontSnapshot | null>(null);
  snapshotRef.current = snapshot;
  activeBranch.current = branchId;

  useEffect(() => {
    if (!orderTarget) return;
    setProductId(null);
    setStoryIndex(null);
    setBranchOpen(false);
    setProfileSection(null);
    setReturnedOrderId(orderTarget.id);
    setOrderId(orderTarget.id);
    setOrderMode('active');
    setTab('profile');
  }, [orderTarget]);

  function showOrders(mode: OrderMode) {
    setProfileSection(null);
    setOrderId(null);
    setOrderMode(mode);
    setTab('profile');
  }

  const closeProfileSection = useCallback(() => {
    setProfileSection(current => {
      if (current === 'privacy' || current === 'consent' || current === 'offer' || current === 'terms') return 'documents';
      if (current === 'documents' || current === 'deletion' || (current === 'support' && !orderMode)) return 'settings';
      return null;
    });
  }, [orderMode]);

  function showLoyalty() {
    setBonusFromProfile(tab === 'profile');
    setProfileSection(null);
    setOrderId(null);
    setOrderMode(null);
    setTab('bonus');
  }

  const saveSnapshot = useCallback((response: StorefrontSnapshot) => {
    const id = response.selected_branch?.id;
    if (!id || !response.revisions?.menu || !Array.isArray(response.menu)) return;
    void device.write(catalogScope + id, JSON.stringify({
      version: 1, registration: config.registryAppId, savedAt: Date.now(), snapshot: response,
    })).catch(() => undefined);
  }, [catalogScope, config.registryAppId]);

  const refresh = useCallback(async (id: string, previous = snapshotRef.current) => {
    if (!online) {
      onReconnect();
      return;
    }
    const requestGeneration = ++generation.current;
    catalogRequest.current?.abort();
    const request = new AbortController();
    catalogRequest.current = request;
    setLoading(true);
    try {
      const response = await fetchStorefront(options => api({...options, signal: request.signal}), id, previous);
      if (requestGeneration !== generation.current || id !== activeBranch.current) return;
      if (response.selected_branch?.id !== id) throw new Error('Филиал не найден');
      setKnownBranches(response.branches);
      setSnapshot(response);
      setCachedAt(null);
      setError('');
      saveSnapshot(response);
      setCategoryId(current => response.menu?.some(section => section.id === current && section.is_active !== false)
        ? current : response.menu?.find(section => section.is_active !== false)?.id ?? null);
    } catch (reason) {
      if (requestGeneration !== generation.current || id !== activeBranch.current) return;
      if (reason instanceof ApiError && reason.status === 404) {
        try {
          const response = await api<StorefrontSnapshot>({path: '/client/storefront/v1/bootstrap', signal: request.signal});
          if (requestGeneration !== generation.current) return;
          const first = initialStorefrontBranch(response.branches, null);
          setKnownBranches(response.branches);
          if (first && first.id !== id) {
            setSnapshot(null);
            setCachedAt(null);
            setBranchId(first.id);
            return;
          }
        } catch {
          if (requestGeneration !== generation.current) return;
        }
        setError('Этот филиал недоступен. Выберите другой или повторите.');
      } else {
        setError('Не удалось связаться с сервером. Повторите загрузку меню.');
      }
    } finally {
      if (catalogRequest.current === request) catalogRequest.current = null;
      if (requestGeneration === generation.current && id === activeBranch.current) setLoading(false);
    }
  }, [api, onReconnect, online, saveSnapshot]);

  useEffect(() => {
    if (!branchId) return;
    const requestGeneration = ++generation.current;
    const seed = initialSnapshot.current;
    initialSnapshot.current = null;
    if (online && seed?.selected_branch?.id === branchId) {
      setLoading(false);
    } else {
      void (async () => {
        let previous = snapshotRef.current?.selected_branch?.id === branchId ? snapshotRef.current : null;
        if (!previous) {
          try {
            const cached = readStorefrontCache(await device.read(catalogScope + branchId), config.registryAppId, branchId);
            if (requestGeneration !== generation.current) return;
            if (cached) {
              previous = cached.snapshot;
              setSnapshot(previous);
              setKnownBranches(previous.branches);
              setCachedAt(cached.savedAt);
            }
          } catch {
            if (requestGeneration !== generation.current) return;
            setError('Сохранённое меню повреждено.');
          }
        }
        if (requestGeneration !== generation.current) return;
        if (online) void refresh(branchId, previous);
        else setLoading(false);
      })();
    }
    return () => { generation.current++; catalogRequest.current?.abort(); };
  }, [branchId, catalogScope, config.registryAppId, online, refresh]);

  const initialize = useCallback(async () => {
    if (activeBranch.current) return;
    const requestGeneration = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const savedBranch = await device.read(branchStorageKey).catch(() => null);
      if (requestGeneration !== generation.current) return;
      if (savedBranch) {
        setBranchId(savedBranch);
        return;
      }
      if (!online) {
        setLoading(false);
        setError('Сохранённого меню нет. Подключитесь к сети.');
        return;
      }
      const response = await api<StorefrontSnapshot>({path: '/client/storefront/v1/bootstrap'});
      if (requestGeneration !== generation.current) return;
      setKnownBranches(response.branches ?? []);
      const first = initialStorefrontBranch(response.branches ?? [], null);
      if (!first) throw new Error('Нет доступных филиалов');
      if (response.selected_branch?.id === first.id && Array.isArray(response.menu)) {
        initialSnapshot.current = response;
        setSnapshot(response);
        saveSnapshot(response);
      }
      setBranchId(first.id);
    } catch (reason) {
      if (requestGeneration === generation.current) {
        setError(reason instanceof Error ? reason.message : 'Не удалось загрузить филиалы');
        setLoading(false);
      }
    }
  }, [api, branchStorageKey, online, saveSnapshot]);

  useEffect(() => {
    void initialize();
    return () => { generation.current++; };
  }, [initialize]);

  useEffect(() => {
    if (!branchId) return;
    void writePrivate(branchStorageKey, branchId).catch(() => undefined);
  }, [branchId, branchStorageKey, writePrivate]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active' && activeBranch.current) void refresh(activeBranch.current);
    });
    return () => listener.remove();
  }, [refresh]);

  useEffect(() => {
    if (!online || !error || !branchId) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refresh(branchId);
    }, 30_000);
    return () => clearInterval(timer);
  }, [branchId, error, online, refresh]);

  useEffect(() => {
    if (!online || !snapshot?.valid_until) return;
    const expiry = Date.parse(snapshot.valid_until);
    if (!Number.isFinite(expiry)) return;
    const delay = Math.max(1000, expiry - Date.now());
    const timer = setTimeout(() => {
      if (activeBranch.current) void refresh(activeBranch.current);
    }, delay);
    return () => clearTimeout(timer);
  }, [online, snapshot?.valid_until, refresh]);

  const goBack = useCallback(() => {
    if (productId) {
      closeProduct();
    } else if (tab === 'basket' && checkoutOpen) {
      setCheckoutOpen(false);
    } else if (profileSection) {
      closeProfileSection();
    } else if (orderId) {
      setOrderId(null);
    } else if (orderMode) {
      setOrderMode(null);
    } else if (tab === 'bonus' && bonusFromProfile) {
      setTab('profile');
    } else if (tab !== 'menu') {
      setTab('menu');
    } else {
      return false;
    }
    return true;
  }, [productId, closeProduct, checkoutOpen, profileSection, closeProfileSection, orderId, orderMode, tab, bonusFromProfile]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', goBack);
    return () => subscription.remove();
  }, [goBack]);

  const categories = useMemo(
    () =>
      (snapshot?.menu ?? [])
        .filter((item) => item.is_active !== false)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [snapshot?.menu],
  );
  const activeCategoryId = categoryId ?? categories[0]?.id;
  const activateCategory = useCallback((id: string) => {
    if (activeCategoryId === id) return;
    setCategoryId(id);
    const offset = chipOffsets.current[id];
    if (offset !== undefined) categoryScroll.current?.scrollTo({
      x: id === categories[0]?.id ? 0 : Math.max(0, offset - storefrontInset),
      animated: true,
    });
  }, [activeCategoryId, categories]);
  const menuRows = useMemo(() => {
    const rows: MenuRow[] = [{key: 'category-bar'}];
    for (const category of categories) {
      rows.push({key: `category/${category.id}`, category, heading: true});
      const items = category.products.filter(product => product.is_active !== false);
      for (let index = 0; index < items.length; index += 2) {
        rows.push({key: `${category.id}/${items[index].id}`, category, products: items.slice(index, index + 2)});
      }
      if (!items.length) rows.push({key: `empty/${category.id}`, category, products: []});
    }
    return rows;
  }, [categories]);
  const categoryChanged = useRef(activateCategory);
  categoryChanged.current = activateCategory;
  const onVisibleRows = useRef<NonNullable<FlatListProps<MenuRow>['onViewableItemsChanged']>>(({viewableItems}) => {
    const row = viewableItems.find(entry => entry.item.category);
    const jump = categoryJump.current;
    if (jump && !viewableItems.some(entry => entry.index === jump.index)) return;
    if (jump) {
      categoryJump.current = null;
      return;
    }
    if (row?.item.category) categoryChanged.current(row.item.category.id);
  }).current;
  const scrollToCategory = useCallback((id: string) => {
    const index = menuRows.findIndex(row => row.heading && row.category?.id === id);
    if (index < 0 || !menuScroll.current) return;
    if (jumpTimer.current) clearTimeout(jumpTimer.current);
    categoryJump.current = {index, attempts: 0};
    activateCategory(id);
    menuScroll.current.scrollToIndex({index, viewOffset: categoryBarHeight.current, animated: true});
  }, [activateCategory, menuRows]);
  useEffect(() => {
    categoryJump.current = null;
    chipOffsets.current = {};
    return () => { if (jumpTimer.current) clearTimeout(jumpTimer.current); };
  }, [branchId, tab]);
  const products = useMemo(() => categories.flatMap(item => item.products), [categories]);
  const product = products.find(item => item.id === productId) ?? null;
  const branch = snapshot?.selected_branch ?? knownBranches.find((item) => item.id === branchId);
  const chooseBranchId = useCallback((id: string) => {
    if (id === activeBranch.current) return;
    generation.current += 1;
    catalogRequest.current?.abort();
    activeBranch.current = id;
    setSnapshot(null);
    setProductId(null);
    setStoryIndex(null);
    setCategoryId(null);
    setBranchId(id);
  }, []);
  useEffect(() => {
    if (!promoTarget) return;
    setProductId(null);
    setStoryIndex(null);
    setBranchOpen(false);
    setProfileSection(null);
    setOrderMode(null);
    setTab('basket');
  }, [promoTarget]);

  useEffect(() => {
    if (!storefrontTarget || appliedLink.current >= storefrontTarget.version || loading) return;
    const {link, version} = storefrontTarget;
    const destination = knownBranches.find(item => item.slug === link.branch && item.is_active !== false);
    if (!destination) {
      appliedLink.current = version;
      onTargetUnavailable();
      return;
    }
    if (branchId !== destination.id) {
      chooseBranchId(destination.id);
      return;
    }
    if (!snapshot) return;
    appliedLink.current = version;
    const item = link.type === 'product'
      ? categories.flatMap(section => section.products).find(candidate =>
          (candidate.id === link.key || candidate.slug === link.key) &&
          candidate.is_active !== false && !candidate.stopped,
        )
      : null;
    if (link.type === 'product' && !item) {
      onTargetUnavailable();
      return;
    }
    setStoryIndex(null);
    setBranchOpen(false);
    setProfileSection(null);
    setOrderMode(null);
    if (item) {
      setEditingLine(null);
      setSelection(initialSelection(item));
      setProductId(item.id);
      setTab('menu');
    } else {
      setProductId(null);
      setTab('basket');
    }
  }, [branchId, categories, chooseBranchId, knownBranches, loading, onTargetUnavailable, snapshot, storefrontTarget]);

  const fulfillment = useFulfillment(api, branch, chooseBranchId, {
    addressMap: snapshot?.franchise?.address_map,
    branchRevision: snapshot?.revisions?.branches,
    addressSelectionKey: cartStorageScope(config, owner) + '/last-delivery-address',
    writePrivate,
  });
  const onOrder = useCallback((id: string, url?: string | null) => {
    presentedReceipt.current = id;
    setProfileSection(null);
    setInitialPayment(url ? {id, url} : null);
    setReturnedOrderId(null);
    setOrderId(id);
    setOrderMode('active');
    setTab('profile');
  }, []);
  const cartOnline = online && (!error || !snapshot);
  const basket = useStageFiveCart({api, config, owner, online: cartOnline, branch, fulfillment, onOrder});
  useEffect(() => {
    if (cartOnline && basket.ready) void basket.refresh();
  // Refresh pending local edits when the connection or selected branch changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartOnline, branch?.id, basket.ready]);
  const needsFulfillment = !!branch?.id && fulfillment.choiceReady && !fulfillment.confirmed && fulfillment.methods.length > 0;
  const needsFulfillmentOnCartOpen = useRef(false);
  needsFulfillmentOnCartOpen.current = cartOnline && needsFulfillment && basket.ready && !basket.pending && !fulfillmentOpen;
  useEffect(() => {
    if (tab === 'basket' && needsFulfillmentOnCartOpen.current) setFulfillmentPrompt(true);
  }, [tab, branch?.id, basket.ready, cartOnline, needsFulfillment]);

  async function repeatOrder(order: Order) {
    if (!branch || !await basket.repeatOrder(order)) return false;
    setProfileSection(null);
    setOrderMode(null);
    setOrderId(null);
    setTab('basket');
    return true;
  }
  const pendingReceipt = basket.pending?.receipt;
  useEffect(() => {
    if (pendingReceipt && !orderId && presentedReceipt.current !== pendingReceipt.id) {
      onOrder(pendingReceipt.id, pendingReceipt.url);
    }
  }, [onOrder, orderId, pendingReceipt]);
  const color = theme.color;
  const styles = theme.dark ? darkStyles : lightStyles;
  const brand = snapshot?.franchise;

  useEffect(() => {
    let current = true;
    const key = catalogScope + 'theme';
    void (async () => {
      try {
        const raw = await device.read(key);
        if (!current) return;
        const saved = raw ? JSON.parse(raw) : null;
        if (saved && typeof saved.name === 'string' && typeof saved.dark === 'boolean' &&
            /^#[0-9a-f]{6}$/i.test(saved.color) && (saved.logo === null || typeof saved.logo === 'string')) {
          const available = !saved.logo || (await Image.queryCache([saved.logo]))[saved.logo];
          if (current && available) setTheme(saved);
        }
      } catch {
        // The build profile provides the fallback theme.
      }
      if (!current || !brand || !online || cachedAt) return;
      const dark = brand.default_theme === 'dark';
      const candidate = (dark && brand.dark_primary_color) || brand.primary_color;
      const requestedLogo = (dark && brand.logo_dark_url) || brand.logo_url;
      const logo = mediaUrl(requestedLogo, config.apiUrl) ?? null;
      if (requestedLogo && !logo) return;
      const next = {
        name: brand.name || config.displayName || 'Delivest',
        color: candidate && /^#[0-9a-f]{6}$/i.test(candidate) ? candidate : config.primary,
        dark, logo,
      };
      try {
        if (logo && !await Image.prefetch(logo)) return;
      } catch {
        return;
      }
      if (!current) return;
      setTheme(next);
      void device.write(key, JSON.stringify(next)).catch(() => undefined);
    })();
    return () => { current = false; };
  }, [brand, cachedAt, catalogScope, config.apiUrl, config.primary, config.displayName, online]);
  const valid = product ? selectionValid(product, selection) : false;
  const productActionDisabled = addingProduct || (editingLine && basket.busy) || (!basket.pending && (!valid || !basket.ready));
  const stories = useMemo(() => (snapshot?.stories ?? []).filter(item => item.is_active !== false)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), [snapshot?.stories]);
  const quantities = useMemo(() => {
    const counts = new Map<string, number>();
    for (const line of basket.draft.lines) {
      if (!line.stars) counts.set(line.productId, (counts.get(line.productId) ?? 0) + line.quantity);
    }
    return counts;
  }, [basket.draft.lines]);

  const rewardProduct = (id: string) => products.find(item => item.id === id);

  function showMenu() {
    setOrderMode(null);
    setOrderId(null);
    setProfileSection(null);
    setTab('menu');
  }

  function showProfile() {
    setOrderMode(null);
    setOrderId(null);
    setProfileSection(null);
    setTab('profile');
  }

  function openProduct(item: Product, line?: DraftLine) {
    if (item.stopped || item.is_active === false) return;
    const selected = new Map(line?.modifiers.map(modifier => [modifier.id, modifier.quantity]));
    setSelection(line ? Object.fromEntries((item.modifier_groups ?? []).map(group => [
      group.id, Object.fromEntries(group.modifiers.flatMap(modifier => selected.has(modifier.id)
        ? [[modifier.id, selected.get(modifier.id)!]] : [])),
    ])) : initialSelection(item));
    setEditingLine(line ?? null);
    setProductId(item.id);
  }

  function cartProduct(line: DraftLine) {
    return products.find(item => item.id === line.productId && !item.stopped && item.is_active !== false &&
      ((item.modifier_groups?.length ?? 0) > 0 || line.modifiers.length > 0));
  }

  async function addProduct() {
    if (basket.pending) {
      closeProduct();
      setTab('basket');
      return;
    }
    if (!product || !valid || adding.current) return;
    adding.current = true;
    setAddingProduct(true);
    try {
      const saved = editingLine
        ? await basket.editProduct(editingLine, product, selection)
        : await basket.addProduct(product, selection);
      if (saved) {
        AccessibilityInfo.announceForAccessibility(editingLine ? 'Позиция обновлена' : `${product.name}, добавлено в корзину`);
        closeProduct();
        promptForFulfillment();
      }
    } finally {
      adding.current = false;
      setAddingProduct(false);
    }
  }

  function promptForFulfillment() {
    if (cartOnline && needsFulfillment && !fulfillmentOpen && !basket.pending) setFulfillmentPrompt(true);
  }

  async function quickAdd(item: Product) {
    if (item.stopped || item.is_active === false || adding.current || basket.busy || !basket.ready || basket.pending) return;
    if ((item.modifier_groups ?? []).some(group => group.min > 0 || (group.max > 0 && group.modifiers.some(modifier => !modifier.stopped && modifier.max_quantity !== 0)))) {
      openProduct(item);
      return;
    }
    adding.current = true;
    setAddingProduct(true);
    try {
      if (await basket.addProduct(item, {})) {
        AccessibilityInfo.announceForAccessibility(`${item.name}, добавлено в корзину`);
        promptForFulfillment();
      }
    }
    finally {adding.current = false; setAddingProduct(false);}
  }

  async function changeCardQuantity(item: Product, direction: -1 | 1) {
    if (adding.current || basket.busy || !basket.ready || basket.pending) return;
    const lines = basket.draft.lines.filter(line => line.productId === item.id && !line.stars);
    if (direction > 0) {
      if (lines.some(line => line.modifiers.length)) openProduct(item);
      else await quickAdd(item);
      return;
    }
    const editable = [...lines].reverse().find(line => line.quantity > 0);
    if (editable) {
      await basket.setQuantity(editable, editable.quantity - 1);
      promptForFulfillment();
    }
  }

  function openBranchPicker() {
    branchSheetOffset.setValue(windowHeight);
    setBranchOpen(true);
  }

  function animateBranchPicker(open: boolean) {
    Animated.timing(branchSheetOffset, {
      toValue: open ? 0 : windowHeight,
      duration: open ? 260 : 200,
      easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({finished}) => {if (finished && !open) setBranchOpen(false);});
  }

  const branchName = branch?.name ?? 'Выберите филиал';
  const profileScreen = tab === 'profile' || tab === 'bonus';
  const profileHomeOpen = tab === 'profile' && !profileSection && !orderMode;
  const profileSettingsOpen = tab === 'profile' && profileSection === 'settings';
  const closeInHeader = profileHomeOpen || profileSettingsOpen;
  const backLabel = profileHomeOpen ? 'Закрыть профиль' : profileSettingsOpen ? 'Закрыть настройки'
    : tab === 'basket' && checkoutOpen ? 'Вернуться в корзину'
    : (tab === 'profile' && (profileSection || orderMode)) || (tab === 'bonus' && bonusFromProfile)
      ? 'Назад' : 'Вернуться в меню';
  const savedChoice = fulfillment.confirmed?.branchId === branch?.id ? fulfillment.confirmed : null;
  const {total: cartTotal, preliminary: preliminaryCart} = draftTotals(basket.draft);
  const openFulfillment = (mode?: 'delivery' | 'pickup') => {
    if (savedChoice?.address && savedChoice.address !== fulfillment.address) {
      fulfillment.selectAddress(savedChoice.address);
    }
    setFulfillmentMode(mode ?? savedChoice?.mode);
    setFulfillmentOpen(true);
  };
  return (
    <SafeAreaView edges={['left', 'right', 'bottom']} style={styles.screen}>
      <StatusBar barStyle={theme.dark ? 'light-content' : 'dark-content'} />
      <SafeAreaView edges={['top']} style={[styles.top, profileScreen && styles.profileBackdrop]}>
        <View style={styles.topRow}>
          {tab === 'menu' ? (
            <View style={styles.headerSide}>
              <Image accessible accessibilityLabel={theme.name} source={theme.logo ? {uri: theme.logo} : storefrontIcons.brand}
                resizeMode="contain" style={styles.headerIcon} />
            </View>
          ) : (
            <Pressable accessibilityRole="button" accessibilityLabel={backLabel}
              onPress={goBack} style={styles.headerSide}>
              {closeInHeader ? <Text style={styles.headerClose}>×</Text>
                : <View style={[styles.backChevron, {borderColor: color}]} />}
            </Pressable>
          )}
          {profileScreen ? (
            <View style={styles.profileHeaderCenter}>
              {profileSettingsOpen ? <Text accessibilityRole="header" style={styles.profileHeaderTitle}>Настройки</Text> : null}
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Выбрать филиал. ${branchName}`}
              accessibilityState={{expanded: branchOpen}}
              onPress={openBranchPicker}
              style={styles.branchButton}
            >
              <Text numberOfLines={1} style={[styles.branchName, {color}]}>{branchName}</Text>
              <View style={[styles.branchChevron, {borderColor: color}]} />
            </Pressable>
          )}
          {profileHomeOpen ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Настройки"
              onPress={() => setProfileSection('settings')} style={styles.headerProfile}>
              <View style={styles.settingsIcon}>
                <View style={styles.settingsIconRow}>
                  <View style={styles.settingsIconTrack} />
                  <View style={[styles.settingsIconKnob, styles.settingsIconKnobLeft]} />
                </View>
                <View style={styles.settingsIconRow}>
                  <View style={styles.settingsIconTrack} />
                  <View style={[styles.settingsIconKnob, styles.settingsIconKnobRight]} />
                </View>
              </View>
            </Pressable>
          ) : profileScreen ? <View style={styles.headerSide} /> : (
            <Pressable accessibilityRole="button" accessibilityLabel="Профиль"
              onPress={showProfile} style={styles.headerProfile}>
              <Image source={storefrontIcons.profile} style={[styles.profileIcon, {tintColor: color}]} />
            </Pressable>
          )}
        </View>
      </SafeAreaView>
      {tab === 'menu' ? (
        <>
          {loading && !snapshot ? (
            <View style={styles.center}>
              <BasketLoader label="Загружаем меню…" color={color} dark={theme.dark} />
            </View>
          ) : null}
          {(error || (!online && !loading)) && !snapshot ? (
            <View style={styles.center}>
              <Text style={styles.emptyTitle}>Меню пока недоступно</Text>
              <Text style={styles.muted}>{error || 'Сохранённого меню нет. Подключитесь к сети.'}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (!online) onReconnect();
                  else if (branchId) void refresh(branchId);
                  else void initialize();
                }}
                style={[styles.retry, {backgroundColor: color}]}
              >
                <Text style={styles.retryText}>Повторить</Text>
              </Pressable>
            </View>
          ) : null}
          {snapshot ? (
            <FlatList
              key={branchId}
              ref={menuScroll}
              data={menuRows}
              keyExtractor={row => row.key}
              stickyHeaderIndices={[1]}
              showsVerticalScrollIndicator={false}
              initialNumToRender={8}
              windowSize={7}
              onViewableItemsChanged={onVisibleRows}
              onScrollBeginDrag={() => { categoryJump.current = null; }}
              onScrollToIndexFailed={({index, averageItemLength}) => {
                const jump = categoryJump.current;
                if (!jump || jump.index !== index) return;
                menuScroll.current?.scrollToOffset({offset: Math.max(0, averageItemLength * index - categoryBarHeight.current), animated: false});
                if (jump.attempts++ >= 5) { categoryJump.current = null; return; }
                jumpTimer.current = setTimeout(() => {
                  if (categoryJump.current === jump)
                    menuScroll.current?.scrollToIndex({index, viewOffset: categoryBarHeight.current, animated: true});
                }, 100);
              }}
              ListHeaderComponent={(
              <View style={styles.storefrontTop}>
                {loading && online && !cachedAt ? <BasketLoader label="Обновляем меню…" compact color={color} dark={theme.dark} /> : null}
                {!online || error || cachedAt ? <Pressable accessibilityRole="button"
                  onPress={() => !online ? onReconnect() : branchId && void refresh(branchId)} style={styles.inlineError}>
                  <Text style={[styles.inlineErrorText, {color}]}>
                    {cachedAt ? `Меню от ${new Date(cachedAt).toLocaleString('ru-RU')}. ` : ''}
                    {error || (!online ? 'Нет связи с сервером. Повторить' : 'Проверяем актуальность меню…')}
                  </Text>
                </Pressable> : null}
                {fulfillment.branchNotice ? <ClosedNotice notice={fulfillment.branchNotice} theme={theme} /> : null}
                {stories.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    snapToInterval={156}
                    decelerationRate="fast"
                    style={styles.storyStrip}
                    contentContainerStyle={styles.stories}
                  >
                    {stories.map((story, index) => (
                        <Pressable
                          key={story.id}
                          style={styles.story}
                          accessibilityRole="button"
                          accessibilityLabel={story.text ?? 'История'}
                          onPress={() => setStoryIndex(index)}
                        >
                          <StoryArtwork url={story.photo_url} apiUrl={config.apiUrl} title={story.text} styles={styles} />
                        </Pressable>
                      ))}
                  </ScrollView>
                ) : null}
                {savedChoice && branch ? (
                  <FulfillmentNotice choice={savedChoice} branch={branch} theme={theme} onPress={() => openFulfillment()} />
                ) : null}
                {online ? <StageFiveOrders api={api} config={config} branches={knownBranches} orderId={null} visible storefront
                  mode="active" onOpenOrder={onOrder} color={color} dark={theme.dark} /> : null}
              </View>
              )}
              renderItem={({item}) => !item.category ? (
              <View style={styles.categoryBarShell} onLayout={event => {categoryBarHeight.current = event.nativeEvent.layout.height;}}>
                <View style={styles.categoryBar}>
                  <ScrollView ref={categoryScroll} horizontal showsHorizontalScrollIndicator={false}
                    style={styles.categoryViewport} contentContainerStyle={styles.categories}>
                    <Pressable accessibilityRole="button" accessibilityLabel="Бонусы" onPress={showLoyalty}
                      style={[styles.chip, styles.bonusChip, {
                        borderColor: color + '29',
                        boxShadow: `0px 3px 10px ${color}26, inset 0px 1px 0px #FFFFFFD9, inset 0px -1px 2px ${color}16`,
                      }]}>
                      <View pointerEvents="none" style={styles.bonusShadeFrame}>
                        <Image source={storefrontIcons.bonusShade} resizeMode="stretch"
                          style={[styles.bonusShade, {tintColor: color}]} />
                      </View>
                      <Image source={storefrontIcons.bonusStar} style={[styles.bonusStar, {tintColor: color}]} />
                      <Text style={[styles.chipText, styles.bonusLabel, {color}]}>Бонусы</Text>
                    </Pressable>
                    {categories.map((category) => (
                      <Pressable
                        key={category.id}
                        accessibilityRole="button"
                        accessibilityState={{selected: activeCategoryId === category.id}}
                        onLayout={event => {chipOffsets.current[category.id] = event.nativeEvent.layout.x;}}
                        onPress={() => scrollToCategory(category.id)}
                        style={[styles.chip, activeCategoryId === category.id && {backgroundColor: color}]}
                      >
                        <Text style={[styles.chipText, activeCategoryId === category.id && styles.activeChipText]}>
                          {category.name}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              </View>
              ) : item.heading ? (
                <View style={styles.categoryBlock}>
                  <Text accessibilityRole="header" style={styles.categoryTitle}>{item.category.name}</Text>
                </View>
              ) : (
                <ProductRow products={item.products ?? []} apiUrl={config.apiUrl} color={color} styles={styles}
                  onOpen={openProduct} onQuickAdd={quickAdd} onQuantity={changeCardQuantity}
                  quantities={quantities} busy={addingProduct || basket.busy || !basket.ready || !!basket.pending} />
              )}
              ListFooterComponent={(
                <View style={styles.footerContent}>
              {!categories.length ? (
                <View style={styles.empty}>
                  <Text style={styles.emptyTitle}>В этом филиале пока нет блюд</Text>
                  <Text style={styles.muted}>Загляните позже или выберите другой филиал.</Text>
                </View>
              ) : null}
              {!!basket.error && <Text style={styles.cartError}>{basket.error}</Text>}
                </View>
              )}
            />
          ) : null}
        </>
      ) : tab === 'basket' ? (
        <StageFiveCartPanel api={api} promoTarget={promoTarget} basket={basket} branch={branch} fulfillment={fulfillment} color={color}
          dark={theme.dark} apiUrl={config.apiUrl} onContinueShopping={showMenu}
          categories={categories} onOpenRecommendation={openProduct} onAddRecommendation={quickAdd}
          onChooseFulfillment={openFulfillment} onOrderInteraction={promptForFulfillment}
          checkoutOpen={checkoutOpen} onCheckout={() => {setCheckoutOpen(true); promptForFulfillment();}}
          onEditLine={line => {const item = cartProduct(line); if (item) openProduct(item, line);}}
          canEditLine={line => !!cartProduct(line)} />
      ) : (
        <View style={[styles.profileBackdrop, styles.profileBody]}>
          <View style={styles.profileSurface}>
            {tab === 'profile' && profileSection ? (
              <ProfileSectionPanel api={api} theme={theme} section={profileSection} push={push}
                onNavigate={setProfileSection} onLogout={onLogout}
                supportPhone={orderMode ? orderSupportPhone : branch?.branch_info?.phone_number} />
            ) : tab === 'profile' && orderMode ? (
              <StageFiveOrders api={api} config={config} branches={knownBranches} orderId={orderId}
                visible mode={orderMode} onOpenOrder={setOrderId}
                returnedOrderId={returnedOrderId} initialPaymentUrl={initialPayment?.id === orderId ? initialPayment.url : null}
                onOrderRead={(id) => void basket.acknowledgeReceipt(id)}
                onShowHistory={() => showOrders('history')} onRepeat={repeatOrder}
                onSupport={order => {
                  const orderBranch = order ? knownBranches.find(item => item.id === order.branch_id) : branch;
                  setOrderSupportPhone(orderBranch?.branch_info?.phone_number ?? null);
                  setProfileSection('support');
                }} color={color} dark={theme.dark} />
            ) : tab === 'profile' ? (
              <ProfileHome api={api} theme={theme} branchId={branchId} branchInfo={branch?.branch_info} onNavigate={setProfileSection}
                onOrders={showOrders} onLoyalty={showLoyalty} />
            ) : branchId ? (
              <ProfileLoyalty key={branchId} api={api} theme={theme} branchId={branchId}
                rewardAvailable={id => {
                  const item = rewardProduct(id);
                  return !item?.stopped && item?.is_active !== false;
                }} rewardBusy={!cartOnline || !basket.ready || basket.busy || !!basket.pending}
                rewardReserved={basket.draft.cart?.items.reduce((sum, item) => sum + (item.stars ? (item.stars_price ?? 0) * item.quantity : 0), 0)}
                onRedeem={({id, name}) => basket.addProduct(rewardProduct(id) ?? {id, name, price: 0}, {}, 1, true)} />
            ) : (
              <View style={styles.center}>
                <Text style={styles.muted}>Выберите филиал, чтобы посмотреть бонусы.</Text>
              </View>
            )}
          </View>
        </View>
      )}
      <View accessibilityRole="tablist" style={styles.tabs}>
        {([
          ['menu', 'Меню', showMenu],
          ['basket', 'Корзина', () => setTab('basket')],
          ['bonus', 'Бонусы', showLoyalty],
          ['profile', 'Профиль', showProfile],
        ] as const).map(([id, label, open]) => (
          <Pressable key={id} accessibilityRole="tab" accessibilityState={{selected: tab === id}}
            onPress={open} style={styles.tab}>
            <Text style={[styles.chipText, tab === id && {color}]}>{label}</Text>
            {id === 'basket' && basket.quantity > 0 ? <Text style={[styles.muted, tab === id && {color}]}>
              {preliminaryCart ? '≈ ' : ''}{money(cartTotal)}
            </Text> : null}
          </Pressable>
        ))}
      </View>
      <Modal visible={branchOpen} transparent animationType="none"
        onShow={() => animateBranchPicker(true)} onRequestClose={() => animateBranchPicker(false)}>
        <View style={styles.modalScrim}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => animateBranchPicker(false)} accessibilityLabel="Закрыть список филиалов" />
          <AnimatedSafeAreaView style={[styles.branchSheet, {transform: [{translateY: branchSheetOffset}]}]} edges={['bottom']}>
            <View style={styles.grab} />
            <Text accessibilityRole="header" style={styles.sheetTitle}>Выберите филиал</Text>
            <ScrollView>
              {knownBranches.filter(item => item.is_active !== false).map(item => (
                <Pressable key={item.id} accessibilityRole="button"
                  accessibilityState={{selected: item.id === branchId}}
                  accessibilityLabel={`${item.name}${item.branch_info?.address ? `, ${item.branch_info.address}` : ''}`}
                  onPress={() => {chooseBranchId(item.id); animateBranchPicker(false);}}
                  style={styles.branchRow}>
                  <View><Text style={styles.branchRowName}>{item.name}</Text>
                    {!!item.branch_info?.address && <Text style={styles.muted}>{item.branch_info.address}</Text>}</View>
                  {item.id === branchId && <CheckIcon color={color} />}
                </Pressable>
              ))}
            </ScrollView>
          </AnimatedSafeAreaView>
        </View>
      </Modal>
      {fulfillmentOpen ? (
        <FulfillmentPanel
          branch={branch}
          branches={knownBranches}
          fulfillment={fulfillment}
          color={color}
          dark={theme.dark}
          initialMode={fulfillmentMode}
          onClose={() => setFulfillmentOpen(false)}
        />
      ) : null}
      {storyIndex !== null && <StoryViewer stories={stories} initialIndex={storyIndex} apiUrl={config.apiUrl}
        products={products} onClose={() => setStoryIndex(null)} onProduct={openProduct} />}
      <Modal visible={fulfillmentPrompt} transparent animationType="fade" onRequestClose={() => setFulfillmentPrompt(false)}>
        <View style={styles.promptScrim}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setFulfillmentPrompt(false)} accessibilityLabel="Закрыть выбор получения" />
          <View style={styles.promptBox}>
            <Text style={styles.sheetTitle}>Как хотите получить заказ?</Text>
            {fulfillment.methods.includes('delivery') ? <Pressable accessibilityRole="button" style={[styles.promptAction, {backgroundColor: color}]}
              onPress={() => {setFulfillmentPrompt(false); setFulfillmentMode('delivery'); setFulfillmentOpen(true);}}>
              <Text style={styles.promptActionText}>Указать адрес доставки</Text>
            </Pressable> : null}
            {fulfillment.methods.includes('pickup') ? <Pressable accessibilityRole="button" style={[styles.promptAction, {backgroundColor: color}]}
              onPress={() => {setFulfillmentPrompt(false); setFulfillmentMode('pickup'); setFulfillmentOpen(true);}}>
              <Text style={styles.promptActionText}>Заберу самостоятельно</Text>
            </Pressable> : null}
          </View>
        </View>
      </Modal>
      <Modal visible={!!product} transparent animationType="fade" onRequestClose={closeProduct}>
        {product ? (
          <ProductSheet key={product.id} style={styles.productModal} onProductSheetDismiss={closeProduct}>
            <Pressable collapsable={false} style={[StyleSheet.absoluteFill, styles.modalScrim]}
              onPress={closeProduct} accessibilityLabel="Закрыть блюдо" />
            <SafeAreaView style={styles.productSheet} edges={['bottom']}>
              <View style={styles.productHandle}>
                <View style={[styles.grab, styles.productGrab]} />
              </View>
              <ScrollView contentContainerStyle={styles.productContent} showsVerticalScrollIndicator={false} overScrollMode="never">
                <Photo
                  url={product.photo_url}
                  apiUrl={config.apiUrl}
                  style={styles.productPhoto}
                  styles={styles}
                  contain
                />
                <Text style={styles.productTitle}>{product.name}</Text>
                {product.description ? <Text style={styles.description}>{product.description}</Text> : null}
                {(product.modifier_groups ?? []).map((group) => (
                  <View key={group.id} style={styles.optionGroup}>
                    <Text style={styles.groupTitle}>
                      {group.name === 'Добавки' ? 'Дополни вкус' : group.name}
                    </Text>
                    {group.is_size ? (
                      <View style={styles.segmentRow}>
                        {group.modifiers.map((modifier) => {
                          const selected = !!selection[group.id]?.[modifier.id];
                          return (
                            <Pressable
                              key={modifier.id}
                              accessibilityRole="button"
                              accessibilityState={{selected, disabled: !!modifier.stopped}}
                              disabled={!!modifier.stopped}
                              onPress={() =>
                                setSelection((current) => toggleModifier(current, group, modifier))
                              }
                              style={[
                                styles.segment,
                                selected && styles.selectedSegment,
                                modifier.stopped && styles.disabled,
                              ]}
                            >
                              <Text style={[styles.segmentText, selected && {color}]}>{modifier.name}</Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    ) : (
                      <View style={styles.optionWrap}>
                        {group.modifiers.map((modifier) => {
                          const quantity = selection[group.id]?.[modifier.id] ?? 0;
                          const selected = quantity > 0;
                          const atMax = selectionCount(selection, group) >= group.max;
                          const disabled = !!modifier.stopped || (!selected && atMax);
                          return (
                            <View key={modifier.id} style={styles.optionItem}>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityState={{selected, disabled}}
                                disabled={disabled}
                                onPress={() =>
                                  setSelection((current) => toggleModifier(current, group, modifier))
                                }
                                style={[
                                  styles.optionChip,
                                  selected && [styles.selectedOption, {borderColor: color}],
                                  disabled && styles.disabled,
                                ]}
                              >
                                <Text style={styles.optionText}>
                                  {modifier.name}
                                  {modifier.stopped
                                    ? ' · нет'
                                    : modifier.price
                                      ? ` +${money(modifier.price)}`
                                      : ''}
                                  {quantity > 1 ? ` ×${quantity}` : ''}
                                </Text>
                              </Pressable>
                              {selected && (modifier.max_quantity ?? 1) > 1 ? (
                                <View style={styles.quantityRow}>
                                  <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={`Убрать ${modifier.name}`}
                                    onPress={() =>
                                      setSelection((current) => adjustModifier(current, group, modifier, -1))
                                    }
                                    style={styles.quantityButton}
                                  >
                                    <Text style={[styles.quantityText, {color}]}>−</Text>
                                  </Pressable>
                                  <Text style={[styles.quantityText, {color}]}>{quantity}</Text>
                                  <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={`Добавить ${modifier.name}`}
                                    disabled={atMax || quantity >= (modifier.max_quantity ?? 1)}
                                    onPress={() =>
                                      setSelection((current) => adjustModifier(current, group, modifier, 1))
                                    }
                                    style={styles.quantityButton}
                                  >
                                    <Text style={[styles.quantityText, {color}]}>+</Text>
                                  </Pressable>
                                </View>
                              ) : null}
                            </View>
                          );
                        })}
                      </View>
                    )}
                    {group.min > selectionCount(selection, group) ? (
                      <Text style={[styles.required, {color}]}>Выберите минимум {group.min}</Text>
                    ) : null}
                  </View>
                ))}
              </ScrollView>
              <View style={styles.productBottom}>
                <Pressable accessibilityRole="button" disabled={productActionDisabled}
                  onPress={() => void addProduct()}
                  style={[{backgroundColor: color, borderRadius: 28}, productActionDisabled && styles.disabled]}>
                  <Text style={styles.configuredPrice}>
                    {basket.pending ? 'Восстановить заказ'
                      : addingProduct ? (editingLine ? 'Сохраняем…' : 'Добавляем…')
                        : `${editingLine ? 'Сохранить изменения' : 'В корзину'} · ${money(configuredPrice(product, selection))}`}
                  </Text>
                </Pressable>
                {!valid && !basket.pending && <Text style={styles.checkoutNotice}>Выберите обязательные варианты</Text>}
                {!!basket.error && <Text style={styles.cartError}>{basket.error}</Text>}
              </View>
            </SafeAreaView>
          </ProductSheet>
        ) : null}
      </Modal>
    </SafeAreaView>
  );
}

function ProductRow({
  products,
  apiUrl,
  color,
  styles,
  onOpen,
  onQuickAdd,
  onQuantity,
  quantities,
  busy,
}: {
  products: Product[];
  apiUrl: string;
  color: string;
  styles: StorefrontStyles;
  onOpen: (item: Product) => void;
  onQuickAdd: (item: Product) => void;
  onQuantity: (item: Product, direction: -1 | 1) => void;
  quantities: ReadonlyMap<string, number>;
  busy: boolean;
}) {
  return (
    <View style={styles.productRow}>
      {!products.length && <Text style={styles.muted}>В этой категории пока нет блюд.</Text>}
      <View style={styles.grid}>
        {products.map((product) => {
          const stopped = !!product.stopped;
          const quantity = quantities.get(product.id) ?? 0;
          const image =
            product.photo_variants?.find((variant) => variant.width >= 384)?.url ?? product.photo_url;
          return (
            <View
              key={product.id}
              style={[styles.card, stopped && styles.disabled]}
            >
              <Pressable accessibilityRole="button" accessibilityLabel={`Открыть ${product.name}`}
                accessibilityState={{disabled: stopped}} disabled={stopped} onPress={() => onOpen(product)} style={styles.cardOpen}>
                <Photo url={image} apiUrl={apiUrl} style={styles.cardPhoto} styles={styles} />
                <Text style={styles.cardTitle} numberOfLines={2}>{product.name}</Text>
              </Pressable>
              {quantity && !stopped ? <View style={[styles.cardControls, {backgroundColor: color}]}>
                <Pressable accessibilityRole="button" accessibilityLabel={`Убрать ${product.name}`}
                  disabled={busy} onPress={() => onQuantity(product, -1)} style={styles.cardControl}>
                  <Text style={styles.cardControlText}>−</Text>
                </Pressable>
                <Text style={styles.cardControlText}>{quantity}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Добавить ${product.name}`}
                  disabled={busy} onPress={() => onQuantity(product, 1)} style={styles.cardControl}>
                  <Text style={styles.cardControlText}>+</Text>
                </Pressable>
              </View> : <Pressable accessibilityRole="button" accessibilityLabel={`${stopped ? 'Нет в наличии' : 'Добавить'} ${product.name}${stopped ? '' : ', ' + money(product.price)}`}
                accessibilityState={{disabled: stopped || busy}} disabled={stopped || busy}
                onPress={() => onQuickAdd(product)}
                style={[styles.cardPrice, stopped ? styles.cardStopped : {backgroundColor: color}]}>
                <Text style={styles.cardPriceText}>{stopped ? 'Нет в наличии' : money(product.price)}</Text>
              </Pressable>}
            </View>
          );
        })}
      </View>
    </View>
  );
}

type StorefrontStyles = ReturnType<typeof createStyles>;
const lightStyles = createStyles(false);
const darkStyles = createStyles(true);

function createStyles(dark: boolean) {
  const surface = dark ? '#181518' : '#FFFFFF';
  const raised = dark ? '#2B2629' : '#F4F1F2';
  const text = dark ? '#F4EDF0' : '#262024';
  const muted = dark ? '#C9BBBF' : '#756F72';
  const border = dark ? '#473B40' : '#EEE8EA';
  return StyleSheet.create({
    screen: {flex: 1, backgroundColor: surface},
    top: {paddingHorizontal: storefrontInset, backgroundColor: dark ? surface : '#E5E7EB'},
    topRow: {height: 48, flexDirection: 'row', alignItems: 'center', gap: 8},
    headerSide: {width: 44, height: 44, justifyContent: 'center'},
    headerProfile: {width: 44, height: 44, alignItems: 'flex-end', justifyContent: 'center'},
    headerClose: {color: text, fontSize: 31, lineHeight: 34, marginLeft: 3},
    settingsIcon: {width: 22, height: 22, marginRight: 3, justifyContent: 'center', gap: 3},
    settingsIconRow: {height: 8, justifyContent: 'center'},
    settingsIconTrack: {height: 2, borderRadius: 1, backgroundColor: text},
    settingsIconKnob: {position: 'absolute', width: 8, height: 8, borderRadius: 4, borderWidth: 2,
      borderColor: text, backgroundColor: dark ? raised : '#E5E7EB'},
    settingsIconKnobLeft: {left: 4},
    settingsIconKnobRight: {right: 4},
    profileHeaderCenter: {flex: 1, alignItems: 'center'},
    profileHeaderTitle: {fontSize: 19, fontWeight: '800', color: text},
    headerIcon: {width: 32, height: 32},
    profileIcon: {width: 26, height: 26},
    backChevron: {width: 11, height: 11, marginLeft: 6, borderBottomWidth: 2, borderLeftWidth: 2, transform: [{rotate: '45deg'}]},
    branchButton: {flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5},
    branchName: {fontSize: 18, fontWeight: '800', flexShrink: 1},
    branchChevron: {width: 8, height: 8, marginLeft: 4, borderBottomWidth: 2, borderRightWidth: 2, transform: [{rotate: '45deg'}]},
    storefrontTop: {backgroundColor: dark ? surface : '#E5E7EB'},
    storyStrip: {backgroundColor: dark ? surface : '#E5E7EB'},
    stories: {paddingHorizontal: storefrontInset, paddingTop: 8, paddingBottom: 24, gap: 12},
    story: {width: 144, height: 192, borderRadius: 24, overflow: 'hidden', justifyContent: 'center', backgroundColor: raised},
    storyBackdrop: {position: 'absolute', width: '100%', height: '100%'},
    storyForeground: {width: '100%', height: '100%'},
    storyFallback: {color: text, fontSize: 18, fontWeight: '700', textAlign: 'center', padding: 12},
    categoryBarShell: {backgroundColor: dark ? surface : '#E5E7EB'},
    categoryBar: {backgroundColor: surface, borderTopLeftRadius: 32, borderTopRightRadius: 32, minHeight: 72, justifyContent: 'center', overflow: 'hidden'},
    categoryViewport: {overflow: 'hidden'},
    categories: {paddingHorizontal: storefrontInset, gap: 8, alignItems: 'center', minHeight: 72},
    chip: {paddingHorizontal: 15, minHeight: 44, justifyContent: 'center', borderRadius: 22, borderWidth: 1, borderColor: 'transparent'},
    activeChipText: {color: '#FFFFFF'},
    bonusChip: {flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: dark ? '#302129' : '#FFFEFE'},
    bonusStar: {width: 20, height: 20, resizeMode: 'contain'},
    bonusShadeFrame: {...StyleSheet.absoluteFill, borderRadius: 22, overflow: 'hidden'},
    bonusShade: {width: '100%', height: '100%'},
    bonusLabel: {fontWeight: '800'},
    chipText: {fontSize: 14, fontWeight: '700', color: muted},
    tabs: {flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: border, backgroundColor: surface},
    tab: {flex: 1, minHeight: 52, padding: 4, alignItems: 'center', justifyContent: 'center'},
    footerContent: {paddingBottom: 40},
    productRow: {paddingHorizontal: 8, paddingBottom: 4, backgroundColor: surface},
    categoryBlock: {paddingHorizontal: 8, paddingTop: 16, backgroundColor: surface},
    categoryTitle: {fontSize: 30, fontWeight: '800', color: text, marginBottom: 8, marginLeft: storefrontInset - 8},
    grid: {flexDirection: 'row', flexWrap: 'wrap', columnGap: 4, rowGap: 4},
    card: {width: '49%', padding: 8, borderRadius: 32, backgroundColor: surface, alignItems: 'center'},
    cardOpen: {width: '100%', alignItems: 'center'},
    cardPhoto: {width: '100%', aspectRatio: 1, borderRadius: 24, overflow: 'hidden', backgroundColor: surface},
    cardTitle: {fontSize: 20, fontWeight: '700', color: text, marginTop: 8, minHeight: 56, textAlign: 'center'},
    cardPrice: {fontSize: 16, fontWeight: '800', marginTop: 8, minHeight: 40, width: '100%', textAlign: 'center', textAlignVertical: 'center', color: '#FFFFFF', borderRadius: 24, overflow: 'hidden'},
    cardPriceText: {fontSize: 16, fontWeight: '800', color: '#FFFFFF', textAlign: 'center', paddingVertical: 9},
    cardControls: {marginTop: 8, minHeight: 40, width: '100%', borderRadius: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
    cardControl: {minWidth: 42, minHeight: 40, alignItems: 'center', justifyContent: 'center'},
    cardControlText: {fontSize: 20, fontWeight: '700', color: '#FFFFFF'},
    cardStopped: {backgroundColor: raised, color: muted},
    disabled: {opacity: 0.45},
    fullImage: {width: '100%', height: '100%'},
    photoFallback: {backgroundColor: raised, alignItems: 'center', justifyContent: 'center'},
    center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14},
    profileBackdrop: {backgroundColor: dark ? raised : '#E5E7EB'},
    profileBody: {flex: 1},
    profileSurface: {flex: 1, backgroundColor: surface, borderTopLeftRadius: 32, borderTopRightRadius: 32, overflow: 'hidden'},
    muted: {color: muted, fontSize: 14, lineHeight: 21},
    empty: {padding: 25, alignItems: 'center', gap: 9},
    emptyTitle: {fontSize: 19, fontWeight: '700', color: text, textAlign: 'center'},
    retry: {paddingHorizontal: 22, paddingVertical: 13, borderRadius: 14},
    retryText: {color: 'white', fontWeight: '700'},
    inlineError: {margin: 20, padding: 12},
    inlineErrorText: {textAlign: 'center'},
    cartError: {color: '#C52736', textAlign: 'center', margin: 16},
    modalScrim: {flex: 1, backgroundColor: 'rgba(25,10,14,.45)', justifyContent: 'flex-end'},
    promptScrim: {flex: 1, backgroundColor: 'rgba(25,10,14,.55)', justifyContent: 'center', padding: 24},
    promptBox: {backgroundColor: surface, borderRadius: 28, padding: 24, gap: 12},
    promptAction: {borderRadius: 48, minHeight: 52, alignItems: 'center', justifyContent: 'center'},
    promptActionText: {color: '#FFFFFF', fontWeight: '700', fontSize: 16},
    branchSheet: {
      backgroundColor: surface,
      borderTopLeftRadius: 30,
      borderTopRightRadius: 30,
      paddingHorizontal: 22,
      paddingBottom: 16,
      maxHeight: '80%',
    },
    grab: {
      height: 5,
      width: 42,
      borderRadius: 3,
      backgroundColor: '#D8D2D3',
      alignSelf: 'center',
      marginTop: 12,
      marginBottom: 20,
    },
    sheetTitle: {fontSize: 22, fontWeight: '800', color: text, marginBottom: 14},
    branchRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 16,
      borderBottomWidth: 1,
      borderBottomColor: border,
    },
    branchRowName: {fontSize: 17, fontWeight: '700', color: text},
    productModal: {flex: 1, justifyContent: 'flex-end'},
    productSheet: {
      height: '94%',
      backgroundColor: surface,
      borderTopLeftRadius: 30,
      borderTopRightRadius: 30,
    },
    productHandle: {height: 36, justifyContent: 'center'},
    productGrab: {marginTop: 0, marginBottom: 0},
    productContent: {paddingHorizontal: 17, paddingBottom: 28},
    productPhoto: {width: '100%', height: 214, marginTop: 8, marginBottom: 14, backgroundColor: surface},
    productTitle: {fontSize: 27, fontWeight: '800', color: text},
    description: {fontSize: 15, lineHeight: 23, color: muted, marginTop: 9},
    optionGroup: {marginTop: 18},
    groupTitle: {fontSize: 18, fontWeight: '800', color: text, marginBottom: 12},
    segmentRow: {flexDirection: 'row', backgroundColor: raised, borderRadius: 14, padding: 4, gap: 4},
    segment: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 43,
      borderRadius: 11,
      paddingHorizontal: 6,
    },
    selectedSegment: {backgroundColor: surface},
    selectedOption: {backgroundColor: dark ? '#3A252E' : '#FFF2F3'},
    segmentText: {fontSize: 13, fontWeight: '700', color: text, textAlign: 'center'},
    optionWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
    optionItem: {alignItems: 'center'},
    quantityRow: {flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 4},
    quantityButton: {paddingHorizontal: 10, paddingVertical: 3},
    quantityText: {fontSize: 16, fontWeight: '700'},
    optionChip: {
      borderWidth: 1,
      borderColor: border,
      borderRadius: 13,
      paddingHorizontal: 14,
      paddingVertical: 11,
    },
    optionText: {fontSize: 14, fontWeight: '600', color: text},
    required: {fontSize: 13, marginTop: 9},
    productBottom: {
      paddingHorizontal: 17,
      paddingTop: 14,
      paddingBottom: 10,
      backgroundColor: surface,
    },
    configuredPrice: {
      fontSize: 16,
      fontWeight: '700',
      color: '#FFFFFF',
      paddingVertical: 16,
      textAlign: 'center',
      borderRadius: 28,
    },
    checkoutNotice: {fontSize: 13, color: muted, marginTop: 4, textAlign: 'center'},
  });
}
