import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AppState,
  BackHandler,
  Image,
  type LayoutChangeEvent,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import type {DiagnosticsConfig, ApiRequest} from './diagnosticsApi';
import {FulfillmentPanel} from './FulfillmentPanel';
import {useFulfillment} from './useFulfillment';
import type {MobileTarget} from './mobileLinks';
import type {useMobilePush} from './useMobilePush';
import {StageFiveCartPanel} from './StageFiveCartPanel';
import {StoryViewer} from './StoryViewer';
import {ProfileHome, ProfileLoyalty, ProfileSectionPanel, type ProfileSection} from './ProfilePanel';
import {StageFiveOrders} from './StageFiveOrders';
import type {Order} from './stageFiveOrders';
import {useStageFiveCart} from './useStageFiveCart';
import {
  adjustModifier,
  Branch,
  Category,
  configuredPrice,
  fetchStorefront,
  initialSelection,
  mediaUrl,
  money,
  Product,
  Selection,
  selectionCount,
  selectionValid,
  StorefrontSnapshot,
  toggleModifier,
} from './storefront';

const tabs = [
  {id: 'menu', label: 'Меню', icon: require('./icons/menu.png')},
  {id: 'basket', label: 'Корзина', icon: require('./icons/basket.png')},
  {id: 'bonus', label: 'Бонусы', icon: require('./icons/bonus.png')},
  {id: 'profile', label: 'Профиль', icon: require('./icons/profile.png')},
] as const;
type Tab = (typeof tabs)[number]['id'];
type OrderMode = 'active' | 'history' | 'methods';
type Props = {
  config: DiagnosticsConfig;
  api: ApiRequest;
  owner: string;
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

export function Storefront({config, api, owner, onLogout, bonusTargetVersion, orderTarget, storefrontTarget, promoTarget, onTargetUnavailable, push}: Props) {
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
  const [branchId, setBranchId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<StorefrontSnapshot | null>(null);
  const [knownBranches, setKnownBranches] = useState<Branch[]>([]);
  const [theme, setTheme] = useState({
    name: config.displayName || 'Delivest',
    color: config.primary,
    logo: '',
    dark: false,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const menuScroll = useRef<ScrollViewInstance>(null);
  const categoryScroll = useRef<ScrollViewInstance>(null);
  const sectionOffsets = useRef<Record<string, number>>({});
  const chipOffsets = useRef<Record<string, {x: number; width: number}>>({});
  const categoryBarHeight = useRef(72);
  const menuHeight = useRef(0);
  const viewportHeight = useRef(0);
  const menuOffset = useRef(0);
  const activeTap = useRef<number | null>(null);
  const [branchOpen, setBranchOpen] = useState(false);
  const [productId, setProductId] = useState<string | null>(null);
  const [storyIndex, setStoryIndex] = useState<number | null>(null);
  const [fulfillmentOpen, setFulfillmentOpen] = useState(false);
  const [fulfillmentMode, setFulfillmentMode] = useState<'delivery' | 'pickup' | undefined>();
  const [fulfillmentPrompt, setFulfillmentPrompt] = useState(false);
  const promptedBranches = useRef(new Set<string>());
  const [selection, setSelection] = useState<Selection>({});
  const [addingProduct, setAddingProduct] = useState(false);
  const adding = useRef(false);
  const generation = useRef(0);
  const activeBranch = useRef<string | null>(branchId);
  const snapshotRef = useRef<StorefrontSnapshot | null>(null);
  const fallbackTheme = useRef(theme);
  const currentTheme = useRef(theme);
  currentTheme.current = theme;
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
      return null;
    });
  }, []);

  function showLoyalty() {
    setProfileSection(null);
    setOrderId(null);
    setOrderMode(null);
    setTab('bonus');
  }

  const refresh = useCallback(
    async (id: string, clear = false) => {
      const requestGeneration = ++generation.current;
      if (clear) setSnapshot(null);
      setLoading(true);
      setError('');
      try {
        const response = await fetchStorefront(api, id, clear ? null : snapshotRef.current);
        if (requestGeneration !== generation.current || id !== activeBranch.current) return;
        if (!response.selected_branch || response.selected_branch.id !== id)
          throw new Error('Филиал не найден');
        setKnownBranches(response.branches);
        setSnapshot(response);
        setCategoryId((previous) =>
          response.menu?.some((section) => section.id === previous && section.is_active !== false)
            ? previous
            : response.menu?.find(section => section.is_active !== false)?.id ?? null,
        );
        setProductId((previous) =>
          response.menu?.some((section) =>
            section.products.some(
              (product) => product.id === previous && !product.stopped && product.is_active !== false,
            ),
          )
            ? previous
            : null,
        );
      } catch (reason) {
        if (requestGeneration !== generation.current || id !== activeBranch.current) return;
        setError(reason instanceof Error ? reason.message : 'Не удалось загрузить меню');
      } finally {
        if (requestGeneration === generation.current && id === activeBranch.current) setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    if (branchId) void refresh(branchId, true);
    return () => {
      generation.current += 1;
    };
  }, [branchId, refresh]);

  const initialize = useCallback(async () => {
    const requestGeneration = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const response = await api<StorefrontSnapshot>({path: '/client/storefront/v1/bootstrap'});
      if (requestGeneration !== generation.current) return;
      setKnownBranches(response.branches ?? []);
      const first = response.branches?.find((item) => item.is_active !== false);
      if (first) setBranchId(first.id);
      else {
        setError('Нет доступных филиалов');
        setLoading(false);
      }
    } catch (reason) {
      if (requestGeneration === generation.current) {
        setError(reason instanceof Error ? reason.message : 'Не удалось загрузить филиалы');
        setLoading(false);
      }
    }
  }, [api]);

  useEffect(() => {
    void initialize();
    return () => {
      generation.current += 1;
    };
  }, [initialize]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active' && activeBranch.current) void refresh(activeBranch.current);
    });
    return () => listener.remove();
  }, [refresh]);

  useEffect(() => {
    if (!snapshot?.valid_until) return;
    const expiry = Date.parse(snapshot.valid_until);
    if (!Number.isFinite(expiry)) return;
    const delay = Math.max(1000, expiry - Date.now());
    const timer = setTimeout(() => {
      if (activeBranch.current) void refresh(activeBranch.current);
    }, delay);
    return () => clearTimeout(timer);
  }, [snapshot?.valid_until, refresh]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (productId) {
        setProductId(null);
        return true;
      }
      if (branchOpen) {
        setBranchOpen(false);
        return true;
      }
      if (profileSection) {
        closeProfileSection();
        return true;
      }
      if (orderId) {
        setOrderId(null);
        return true;
      }
      if (orderMode) {
        setOrderMode(null);
        return true;
      }
      if (tab !== 'menu') {
        setTab('menu');
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [productId, branchOpen, tab, orderId, orderMode, profileSection, closeProfileSection]);

  const categories = useMemo(
    () =>
      (snapshot?.menu ?? [])
        .filter((item) => item.is_active !== false)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [snapshot?.menu],
  );
  const activateCategory = useCallback((id: string) => {
    if (categoryId === id) return;
    setCategoryId(id);
    const chip = chipOffsets.current[id];
    if (chip) categoryScroll.current?.scrollTo({x: Math.max(0, chip.x - 20), animated: true});
  }, [categoryId]);
  const updateCategoryFromOffset = useCallback((y: number) => {
    if (!menuHeight.current || !viewportHeight.current) return;
    const atEnd = y > 0 && y + viewportHeight.current >= menuHeight.current - 4;
    const current = atEnd ? categories[categories.length - 1] : [...categories].reverse().find(item =>
      (sectionOffsets.current[item.id] ?? Infinity) <= y + categoryBarHeight.current + 8,
    );
    if (current) activateCategory(current.id);
  }, [categories, activateCategory]);
  const scrollToCategory = useCallback((id: string) => {
    const offset = sectionOffsets.current[id];
    if (offset === undefined || !menuScroll.current) return;
    const target = Math.min(
      Math.max(0, offset - categoryBarHeight.current),
      Math.max(0, menuHeight.current - viewportHeight.current),
    );
    if (Math.abs(target - menuOffset.current) <= 1) {
      activeTap.current = null;
      updateCategoryFromOffset(menuOffset.current);
      return;
    }
    activeTap.current = target;
    activateCategory(id);
    menuScroll.current.scrollTo({y: target, animated: true});
  }, [activateCategory, updateCategoryFromOffset]);
  useEffect(() => {
    if (tab === 'menu' && categories.length) {
      menuOffset.current = 0;
      activeTap.current = null;
      setCategoryId(categories[0].id);
    }
  }, [tab, branchId]);
  useEffect(() => {
    sectionOffsets.current = {};
    chipOffsets.current = {};
    activeTap.current = null;
  }, [branchId]);
  const product = categories.flatMap((item) => item.products).find((item) => item.id === productId) ?? null;
  const branch = snapshot?.selected_branch ?? knownBranches.find((item) => item.id === branchId);
  const chooseBranchId = useCallback((id: string) => {
    if (id === activeBranch.current) return;
    generation.current += 1;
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
  const basket = useStageFiveCart({api, config, owner, branch, fulfillment, onOrder});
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
    if (!brand) return;
    const dark = brand.default_theme === 'dark';
    const logoUrl = (dark && brand.logo_dark_url) || brand.logo_url;
    const logo = mediaUrl(logoUrl, config.apiUrl);
    if (logoUrl && !logo) return;
    let cancelled = false;
    const verification = logo ? Image.prefetch(logo) : Promise.resolve(true);
    void verification
      .then((verified) => {
        if (cancelled || !verified) return;
        const candidate = (dark && brand.dark_primary_color) || brand.primary_color;
        fallbackTheme.current = currentTheme.current;
        setTheme({
          name: brand.name || config.displayName || 'Delivest',
          color: candidate && /^#[0-9a-f]{6}$/i.test(candidate) ? candidate : config.primary,
          logo: logo ?? '',
          dark,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [brand, config.apiUrl, config.primary, config.displayName]);
  const valid = product ? selectionValid(product, selection) : false;
  const productActionDisabled = addingProduct || (!basket.pending && (!valid || !basket.ready));
  const stories = useMemo(() => (snapshot?.stories ?? []).filter(item => item.is_active !== false)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), [snapshot?.stories]);
  const products = useMemo(() => categories.flatMap(item => item.products), [categories]);
  const productPan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderRelease: (_event, gesture) => {
      if (gesture.dy > 56 && gesture.dy > Math.abs(gesture.dx)) setProductId(null);
    },
  }), []);

  function openProduct(item: Product) {
    if (item.stopped || item.is_active === false) return;
    setSelection(initialSelection(item));
    setProductId(item.id);
  }

  async function addProduct() {
    if (basket.pending) {
      setProductId(null);
      setTab('basket');
      return;
    }
    if (!product || !valid || adding.current) return;
    adding.current = true;
    setAddingProduct(true);
    const firstRegular = !basket.draft.lines.some(line => !line.stars && line.quantity > 0);
    try {
      const added = await basket.addProduct(product, selection);
      if (added) {
        setProductId(null);
        if (firstRegular) promptForFulfillment();
      }
    } finally {
      adding.current = false;
      setAddingProduct(false);
    }
  }

  function promptForFulfillment() {
    if (!branch?.id || fulfillment.confirmed?.branchId === branch.id || promptedBranches.current.has(branch.id)) return;
    promptedBranches.current.add(branch.id);
    setFulfillmentPrompt(true);
  }

  async function quickAdd(item: Product) {
    if (item.stopped || item.is_active === false || adding.current || basket.busy || !basket.ready || basket.pending) return;
    if ((item.modifier_groups ?? []).some(group => group.min > 0 || (group.max > 0 && group.modifiers.some(modifier => !modifier.stopped && modifier.max_quantity !== 0)))) {
      openProduct(item);
      return;
    }
    adding.current = true;
    setAddingProduct(true);
    const firstRegular = !basket.draft.lines.some(line => !line.stars && line.quantity > 0);
    try {if (await basket.addProduct(item, {}) && firstRegular) promptForFulfillment();}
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
    if (editable) await basket.setQuantity(editable, editable.quantity - 1);
  }

  const branchName = branch?.name ?? 'Выберите филиал';
  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar barStyle={theme.dark ? 'light-content' : 'dark-content'} />
      <View style={styles.top}>
        <View style={styles.topRow}>
            {theme.logo ? (
              <Image
                accessibilityLabel={theme.name}
                source={{uri: theme.logo}}
                resizeMode="contain"
                style={styles.logo}
                onError={() =>
                  setTheme(
                    fallbackTheme.current.logo === theme.logo
                      ? {name: config.displayName || 'Delivest', color: config.primary, logo: '', dark: false}
                      : fallbackTheme.current,
                  )
                }
              />
            ) : (
              <Image accessibilityLabel={theme.name} source={{uri: 'stage_icon'}} style={styles.logo} />
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Выбрать филиал. ${branchName}`}
              accessibilityState={{expanded: branchOpen}}
              onPress={() => setBranchOpen(true)}
              style={styles.branchButton}
            >
              <Text numberOfLines={1} style={[styles.branchName, {color}]}>{branchName}</Text>
              <View style={[styles.branchChevron, {borderColor: color}]} />
            </Pressable>
        </View>
      </View>
      {tab === 'menu' ? (
        <>
          {loading && !snapshot ? (
            <View style={styles.center}>
              <Text style={styles.muted}>Загружаем меню…</Text>
            </View>
          ) : null}
          {error && !snapshot ? (
            <View style={styles.center}>
              <Text style={styles.emptyTitle}>Меню пока недоступно</Text>
              <Text style={styles.muted}>{error}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (branchId) void refresh(branchId);
                  else void initialize();
                }}
                style={[styles.retry, {backgroundColor: color}]}
              >
                <Text style={styles.retryText}>Повторить</Text>
              </Pressable>
            </View>
          ) : null}
          {snapshot ? (
            <ScrollView
              ref={menuScroll}
              showsVerticalScrollIndicator={false}
              stickyHeaderIndices={categories.length ? [stories.length ? 1 : 0] : []}
              onLayout={event => {viewportHeight.current = event.nativeEvent.layout.height;}}
              onContentSizeChange={(_width, height) => {menuHeight.current = height;}}
              onScrollBeginDrag={() => {activeTap.current = null;}}
              onScrollEndDrag={event => {
                menuOffset.current = event.nativeEvent.contentOffset.y;
                if (activeTap.current === null) updateCategoryFromOffset(menuOffset.current);
              }}
              onMomentumScrollEnd={event => {
                menuOffset.current = event.nativeEvent.contentOffset.y;
                activeTap.current = null;
                updateCategoryFromOffset(menuOffset.current);
              }}
              onScroll={event => {
                const y = event.nativeEvent.contentOffset.y;
                menuOffset.current = y;
                if (activeTap.current === null || Math.abs(activeTap.current - y) <= 1) {
                  activeTap.current = null;
                  updateCategoryFromOffset(y);
                }
              }}
              scrollEventThrottle={32}
            >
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
              {categories.length ? (
                <View style={styles.categoryBarShell} onLayout={event => {categoryBarHeight.current = event.nativeEvent.layout.height;}}>
                  <View style={styles.categoryBar}>
                    <ScrollView ref={categoryScroll} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categories}>
                      {categories.map((category) => (
                        <Pressable
                          key={category.id}
                          accessibilityRole="button"
                          accessibilityState={{selected: categoryId === category.id}}
                          onLayout={event => {chipOffsets.current[category.id] = {x: event.nativeEvent.layout.x, width: event.nativeEvent.layout.width};}}
                          onPress={() => scrollToCategory(category.id)}
                          style={[styles.chip, categoryId === category.id && {backgroundColor: color}]}
                        >
                          <Text style={[styles.chipText, categoryId === category.id && styles.chipTextActive]}>
                            {category.name}
                          </Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                </View>
              ) : null}
              {categories.map((category) => (
                <View key={category.id} onLayout={(event: LayoutChangeEvent) => {sectionOffsets.current[category.id] = event.nativeEvent.layout.y;}}>
                  <CategoryBlock category={category} apiUrl={config.apiUrl} color={color} styles={styles}
                    onOpen={openProduct} onQuickAdd={quickAdd} onQuantity={changeCardQuantity}
                    lines={basket.draft.lines} busy={addingProduct || basket.busy || !basket.ready || !!basket.pending} />
                </View>
              ))}
              {!categories.length ? (
                <View style={styles.empty}>
                  <Text style={styles.emptyTitle}>В этом филиале пока нет блюд</Text>
                  <Text style={styles.muted}>Загляните позже или выберите другой филиал.</Text>
                </View>
              ) : null}
              {error ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    if (branchId) void refresh(branchId);
                    else void initialize();
                  }}
                  style={styles.inlineError}
                >
                  <Text style={[styles.inlineErrorText, {color}]}>Не удалось обновить меню. Повторить</Text>
                </Pressable>
              ) : null}
              {!!basket.error && <Text style={styles.cartError}>{basket.error}</Text>}
              <View style={styles.footerSpace} />
            </ScrollView>
          ) : null}
        </>
      ) : tab === 'basket' ? (
        <StageFiveCartPanel promoTarget={promoTarget} basket={basket} branch={branch} fulfillment={fulfillment} color={color}
          dark={theme.dark} apiUrl={config.apiUrl} onContinueShopping={() => setTab('menu')}
          onChooseFulfillment={() => {setFulfillmentMode(undefined); setFulfillmentOpen(true);}} />
      ) : tab === 'profile' && profileSection ? (
        <ProfileSectionPanel api={api} theme={theme} section={profileSection} push={push}
          onNavigate={setProfileSection} onBack={closeProfileSection} onOrders={() => showOrders('history')}
          onLoyalty={showLoyalty} supportPhone={orderMode ? orderSupportPhone : branch?.branch_info?.phone_number} />
      ) : tab === 'profile' && orderMode ? (
        <View style={styles.orderContent}>
          <Pressable accessibilityRole="button" onPress={() => {setOrderMode(null); setOrderId(null);}}>
            <Text style={[styles.orderBack, {color}]}>‹ Профиль</Text>
          </Pressable>
          <StageFiveOrders api={api} config={config} branches={knownBranches} orderId={orderId}
            visible mode={orderMode} onOpenOrder={setOrderId} onCloseOrder={() => setOrderId(null)}
            returnedOrderId={returnedOrderId} initialPaymentUrl={initialPayment?.id === orderId ? initialPayment.url : null}
            onOrderRead={(id) => void basket.acknowledgeReceipt(id)}
            onShowHistory={() => showOrders('history')} onRepeat={repeatOrder}
            onSupport={order => {
              const orderBranch = order ? knownBranches.find(item => item.id === order.branch_id) : branch;
              setOrderSupportPhone(orderBranch?.branch_info?.phone_number ?? null);
              setProfileSection('support');
            }} color={color} dark={theme.dark} />
        </View>
      ) : tab === 'profile' ? (
        <ProfileHome api={api} theme={theme} branchId={branchId} onNavigate={setProfileSection}
          onOrders={showOrders} onLoyalty={showLoyalty} onLogout={onLogout} />
      ) : branchId ? (
        <ProfileLoyalty key={branchId} api={api} theme={theme} branchId={branchId} />
      ) : (
        <View style={styles.center}>
          <Text style={styles.muted}>Выберите филиал, чтобы посмотреть бонусы.</Text>
        </View>
      )}
      <View accessibilityRole="tablist" style={styles.navigation}>
        {tabs.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="tab"
            accessibilityState={{selected: tab === item.id}}
            onPress={() => {setOrderMode(null); setOrderId(null); setProfileSection(null); setTab(item.id);}}
            style={styles.tab}
          >
            <Image
              source={item.icon}
              style={[styles.tabIcon, {tintColor: tab === item.id ? color : '#756F72'}]}
            />
            <Text style={[styles.tabLabel, {color: tab === item.id ? color : '#756F72'}]}>
              {item.label}{item.id === 'basket' && basket.quantity > 0 ? ` · ${basket.quantity}` : ''}
            </Text>
          </Pressable>
        ))}
      </View>
      <Modal visible={branchOpen} transparent animationType="slide" onRequestClose={() => setBranchOpen(false)}>
        <View style={styles.modalScrim}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setBranchOpen(false)} accessibilityLabel="Закрыть список филиалов" />
          <SafeAreaView style={styles.branchSheet} edges={['bottom']}>
            <View style={styles.grab} />
            <Text accessibilityRole="header" style={styles.sheetTitle}>Выберите филиал</Text>
            <ScrollView>
              {knownBranches.filter(item => item.is_active !== false).map(item => (
                <Pressable key={item.id} accessibilityRole="button"
                  accessibilityState={{selected: item.id === branchId}}
                  accessibilityLabel={`${item.name}${item.branch_info?.address ? `, ${item.branch_info.address}` : ''}`}
                  onPress={() => {chooseBranchId(item.id); setBranchOpen(false);}}
                  style={styles.branchRow}>
                  <View><Text style={styles.branchRowName}>{item.name}</Text>
                    {!!item.branch_info?.address && <Text style={styles.muted}>{item.branch_info.address}</Text>}</View>
                  {item.id === branchId && <Text style={{color}}>✓</Text>}
                </Pressable>
              ))}
            </ScrollView>
          </SafeAreaView>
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
          <View style={styles.promptBox}>
            <Text style={styles.sheetTitle}>Какой у вас адрес?</Text>
            <Pressable accessibilityRole="button" style={[styles.promptAction, {backgroundColor: color}]}
              onPress={() => {setFulfillmentPrompt(false); setFulfillmentMode('delivery'); setFulfillmentOpen(true);}}>
              <Text style={styles.promptActionText}>Указать адрес доставки</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={[styles.promptAction, {backgroundColor: color}]}
              onPress={() => {setFulfillmentPrompt(false); setFulfillmentMode('pickup'); setFulfillmentOpen(true);}}>
              <Text style={styles.promptActionText}>Заберу самостоятельно</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <Modal visible={!!product} transparent animationType="slide" onRequestClose={() => setProductId(null)}>
        <View style={styles.modalScrim}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setProductId(null)}
            accessibilityLabel="Закрыть блюдо"
          />
          {product ? (
            <SafeAreaView style={styles.productSheet} edges={['bottom']}>
              <View collapsable={false} pointerEvents="box-only" style={styles.productHandle} {...productPan.panHandlers}>
                <View style={[styles.grab, styles.productGrab]} />
              </View>
              <ScrollView contentContainerStyle={styles.productContent} showsVerticalScrollIndicator={false}>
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
                      : addingProduct ? 'Добавляем…' : `В корзину · ${money(configuredPrice(product, selection))}`}
                  </Text>
                </Pressable>
                {!valid && !basket.pending && <Text style={styles.checkoutNotice}>Выберите обязательные варианты</Text>}
                {!!basket.error && <Text style={styles.cartError}>{basket.error}</Text>}
              </View>
            </SafeAreaView>
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function CategoryBlock({
  category,
  apiUrl,
  color,
  styles,
  onOpen,
  onQuickAdd,
  onQuantity,
  lines,
  busy,
}: {
  category: Category;
  apiUrl: string;
  color: string;
  styles: StorefrontStyles;
  onOpen: (item: Product) => void;
  onQuickAdd: (item: Product) => void;
  onQuantity: (item: Product, direction: -1 | 1) => void;
  lines: {productId: string; quantity: number; stars?: boolean}[];
  busy: boolean;
}) {
  const products = category.products.filter((product) => product.is_active !== false);
  return (
    <View style={styles.categoryBlock}>
      <Text accessibilityRole="header" style={styles.categoryTitle}>
        {category.name}
      </Text>
      {!products.length && <Text style={styles.muted}>В этой категории пока нет блюд.</Text>}
      <View style={styles.grid}>
        {products.map((product) => {
          const stopped = !!product.stopped;
          const quantity = lines.filter(line => line.productId === product.id && !line.stars)
            .reduce((sum, line) => sum + line.quantity, 0);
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
              </View> : <Pressable accessibilityRole="button" accessibilityLabel={`${stopped ? 'Нет в наличии' : 'Добавить'} ${product.name}`}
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
    top: {paddingHorizontal: 16, height: 60, justifyContent: 'center', backgroundColor: dark ? surface : '#E5E7EB'},
    topRow: {flexDirection: 'row', alignItems: 'center', gap: 12},
    logo: {width: 32, height: 32},
    branchButton: {flex: 1, minWidth: 0, minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 5},
    branchName: {fontSize: 14, fontWeight: '600', flexShrink: 1},
    branchChevron: {width: 8, height: 8, marginLeft: 4, marginTop: -4, borderBottomWidth: 2, borderRightWidth: 2, transform: [{rotate: '45deg'}]},
    navigation: {flexDirection: 'row', borderTopWidth: 1, borderTopColor: border},
    tab: {flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 54, gap: 3},
    tabIcon: {width: 23, height: 23},
    tabLabel: {fontSize: 12, fontWeight: '600'},
    storyStrip: {backgroundColor: dark ? surface : '#E5E7EB'},
    stories: {paddingLeft: 21, paddingRight: 21, paddingTop: 8, paddingBottom: 24, gap: 12},
    story: {width: 144, height: 192, borderRadius: 24, overflow: 'hidden', justifyContent: 'center', backgroundColor: raised},
    storyBackdrop: {position: 'absolute', width: '100%', height: '100%'},
    storyForeground: {width: '100%', height: '100%'},
    storyFallback: {color: text, fontSize: 18, fontWeight: '700', textAlign: 'center', padding: 12},
    categoryBarShell: {backgroundColor: dark ? surface : '#E5E7EB'},
    categoryBar: {backgroundColor: surface, borderTopLeftRadius: 32, borderTopRightRadius: 32, minHeight: 72, justifyContent: 'center'},
    categories: {paddingHorizontal: 16, gap: 8, alignItems: 'center', minHeight: 72},
    chip: {paddingHorizontal: 16, minHeight: 44, justifyContent: 'center', borderRadius: 32},
    chipText: {fontSize: 14, fontWeight: '700', color: muted},
    chipTextActive: {color: '#FFFFFF'},
    categoryBlock: {paddingHorizontal: 8, paddingTop: 16, backgroundColor: surface},
    categoryTitle: {fontSize: 30, fontWeight: '800', color: text, marginBottom: 8, marginLeft: 8},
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
    footerSpace: {height: 40},
    center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14},
    orderContent: {flex: 1},
    orderBack: {paddingHorizontal: 20, paddingVertical: 12, fontWeight: '700'},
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
    productSheet: {
      height: '94%',
      backgroundColor: surface,
      borderTopLeftRadius: 30,
      borderTopRightRadius: 30,
    },
    productHandle: {height: 36, justifyContent: 'center'},
    productGrab: {marginTop: 0, marginBottom: 0},
    productContent: {paddingHorizontal: 17, paddingBottom: 28},
    productPhoto: {width: '100%', height: 214, marginTop: 22, marginBottom: 14, backgroundColor: surface},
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
      borderTopWidth: 1,
      borderTopColor: border,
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
