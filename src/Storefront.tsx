import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AppState,
  BackHandler,
  Image,
  Modal,
  Pressable,
  ScrollView,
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
import {StageFiveOrders} from './StageFiveOrders';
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
  Story,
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

export function Storefront({config, api, owner, onLogout, bonusTargetVersion, orderTarget, storefrontTarget, promoTarget, onTargetUnavailable, push}: Props) {
  const [tab, setTab] = useState<Tab>('menu');
  const [notificationSettings, setNotificationSettings] = useState(false);
  const [notificationSettingsError, setNotificationSettingsError] = useState(false);
  const appliedLink = useRef(0);
  const [orderMode, setOrderMode] = useState<OrderMode | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [initialPayment, setInitialPayment] = useState<{id: string; url: string} | null>(null);
  const [returnedOrderId, setReturnedOrderId] = useState<string | null>(null);
  const presentedReceipt = useRef<string | null>(null);
  useEffect(() => {
    if (bonusTargetVersion) {
      setOrderMode(null);
      setNotificationSettings(false);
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
  const [branchOpen, setBranchOpen] = useState(false);
  const [productId, setProductId] = useState<string | null>(null);
  const [selectedStory, setSelectedStory] = useState<Story | null>(null);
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
    setSelectedStory(null);
    setBranchOpen(false);
    setNotificationSettings(false);
    setReturnedOrderId(orderTarget.id);
    setOrderId(orderTarget.id);
    setOrderMode('active');
    setTab('profile');
  }, [orderTarget]);

  function showOrders(mode: OrderMode) {
    setOrderId(null);
    setOrderMode(mode);
    setTab('profile');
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
            : null,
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
  }, [productId, branchOpen, tab, orderId, orderMode]);

  const categories = useMemo(
    () =>
      (snapshot?.menu ?? [])
        .filter((item) => item.is_active !== false)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [snapshot?.menu],
  );
  const visibleCategories = categoryId ? categories.filter((item) => item.id === categoryId) : categories;
  const product = categories.flatMap((item) => item.products).find((item) => item.id === productId) ?? null;
  const branch = snapshot?.selected_branch ?? knownBranches.find((item) => item.id === branchId);
  const chooseBranchId = useCallback((id: string) => {
    if (id === activeBranch.current) return;
    generation.current += 1;
    activeBranch.current = id;
    setSnapshot(null);
    setProductId(null);
    setSelectedStory(null);
    setCategoryId(null);
    setBranchId(id);
  }, []);
  useEffect(() => {
    if (!promoTarget) return;
    setProductId(null);
    setSelectedStory(null);
    setBranchOpen(false);
    setNotificationSettings(false);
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
    setSelectedStory(null);
    setBranchOpen(false);
    setNotificationSettings(false);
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
    setNotificationSettings(false);
    setInitialPayment(url ? {id, url} : null);
    setReturnedOrderId(null);
    setOrderId(id);
    setOrderMode('active');
    setTab('profile');
  }, []);
  const basket = useStageFiveCart({api, config, owner, branch, fulfillment, onOrder});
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
    try {
      const added = await basket.addProduct(product, selection);
      if (added) setProductId(null);
    } finally {
      adding.current = false;
      setAddingProduct(false);
    }
  }

  const branchName = branch?.name ?? 'Выберите филиал';
  const selectedFulfillment = fulfillment.confirmed?.branchId === branch?.id ? fulfillment.confirmed : null;
  const fulfillmentLabel = selectedFulfillment?.mode === 'delivery'
    ? selectedFulfillment.address?.label ?? 'Доставка'
    : selectedFulfillment?.mode === 'pickup' ? 'Самовывоз · ' + branchName
      : selectedFulfillment?.mode === 'dine_in' ? 'В кафе · ' + branchName
        : 'Как получить заказ · ' + branchName;
  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar barStyle={theme.dark ? 'light-content' : 'dark-content'} />
      <View style={styles.top}>
        <View style={styles.topRow}>
          <View>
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
              <Text style={[styles.brand, {color}]}>{theme.name}</Text>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={fulfillmentLabel}
              onPress={() => setBranchOpen(true)}
              style={styles.branchButton}
            >
              <Text numberOfLines={1} style={[styles.branchName, {color}]}>{fulfillmentLabel} ▾</Text>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Открыть профиль"
            onPress={() => {setOrderMode(null); setTab('profile');}}
            style={styles.profileButton}
          >
            <Image source={tabs[3].icon} style={[styles.tabIcon, {tintColor: color}]} />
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
            <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
              {(snapshot.stories ?? []).filter((story) => story.is_active !== false).length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.stories}
                >
                  {(snapshot.stories ?? [])
                    .filter((story) => story.is_active !== false)
                    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
                    .map((story) => (
                      <Pressable
                        key={story.id}
                        style={styles.story}
                        accessibilityRole="button"
                        onPress={() => {
                          const featured =
                            story.product_slug &&
                            categories
                              .flatMap((category) => category.products)
                              .find((item) => item.slug === story.product_slug);
                          if (featured && !featured.stopped) openProduct(featured);
                          else setSelectedStory(story);
                        }}
                      >
                        <Photo
                          url={story.photo_url}
                          apiUrl={config.apiUrl}
                          style={styles.storyPhoto}
                          styles={styles}
                        />
                        <View style={styles.storyShade} />
                        <Text style={styles.storyText} numberOfLines={2}>
                          {story.text}
                        </Text>
                      </Pressable>
                    ))}
                </ScrollView>
              ) : null}
              {categories.length ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.categories}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{selected: categoryId === null}}
                    onPress={() => setCategoryId(null)}
                    style={[styles.chip, categoryId === null && {backgroundColor: color}]}
                  >
                    <Text style={[styles.chipText, categoryId === null && styles.chipTextActive]}>Все</Text>
                  </Pressable>
                  {categories.map((category) => (
                    <Pressable
                      key={category.id}
                      accessibilityRole="button"
                      accessibilityState={{selected: categoryId === category.id}}
                      onPress={() => setCategoryId(category.id)}
                      style={[styles.chip, categoryId === category.id && {backgroundColor: color}]}
                    >
                      <Text style={[styles.chipText, categoryId === category.id && styles.chipTextActive]}>
                        {category.name}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}
              {visibleCategories.map((category) => (
                <CategoryBlock
                  key={category.id}
                  category={category}
                  apiUrl={config.apiUrl}
                  color={color}
                  styles={styles}
                  onOpen={openProduct}
                />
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
              <View style={styles.footerSpace} />
            </ScrollView>
          ) : null}
        </>
      ) : tab === 'basket' ? (
        <StageFiveCartPanel promoTarget={promoTarget} basket={basket} branch={branch} fulfillment={fulfillment} color={color}
          dark={theme.dark} onChooseFulfillment={() => setBranchOpen(true)} />
      ) : tab === 'profile' && notificationSettings ? (
        <View style={styles.orderContent}>
          <Pressable accessibilityRole="button" onPress={() => setNotificationSettings(false)}>
            <Text style={[styles.orderBack, {color}]}>‹ Профиль</Text>
          </Pressable>
          <Text accessibilityRole="header" style={styles.emptyTitle}>Уведомления</Text>
          <View style={styles.profileAction}>
            <Text style={styles.emptyTitle}>Push на этом устройстве</Text>
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {push.allowed === null ? 'Проверяем разрешение…' : push.allowed ? 'Разрешены в Android' : 'Выключены в Android'}
            </Text>
            {push.allowed && push.registered === false && (
              <Text style={styles.muted}>Доставка временно недоступна. Статус заказа доступен в профиле.</Text>
            )}
            <Pressable accessibilityRole="button" onPress={() => {
              setNotificationSettingsError(false);
              void push.openSettings().catch(() => setNotificationSettingsError(true));
            }}>
              <Text style={[styles.profileActionText, {color, marginTop: 12}]}>Настройки Android</Text>
            </Pressable>
            {notificationSettingsError && <Text style={styles.muted}>Не удалось открыть настройки Android.</Text>}
          </View>
        </View>
      ) : tab === 'profile' && orderMode ? (
        <View style={styles.orderContent}>
          <Pressable accessibilityRole="button" onPress={() => {setOrderMode(null); setOrderId(null);}}>
            <Text style={[styles.orderBack, {color}]}>‹ Профиль</Text>
          </Pressable>
          <StageFiveOrders api={api} config={config} branches={knownBranches} orderId={orderId}
            visible mode={orderMode} onOpenOrder={setOrderId} onCloseOrder={() => setOrderId(null)}
            returnedOrderId={returnedOrderId} initialPaymentUrl={initialPayment?.id === orderId ? initialPayment.url : null}
            onOrderRead={(id) => void basket.acknowledgeReceipt(id)}
            onShowHistory={() => showOrders('history')} color={color} dark={theme.dark} />
        </View>
      ) : (
        <View style={styles.center}>
          <Text accessibilityRole="header" style={styles.emptyTitle}>
            {tabs.find((item) => item.id === tab)?.label}
          </Text>
          {tab === 'profile' ? (
            <>
              <Pressable accessibilityRole="button" onPress={() => showOrders('active')} style={styles.profileAction}>
                <Text style={[styles.profileActionText, {color}]}>Активные заказы</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => showOrders('history')} style={styles.profileAction}>
                <Text style={[styles.profileActionText, {color}]}>История заказов</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => showOrders('methods')} style={styles.profileAction}>
                <Text style={[styles.profileActionText, {color}]}>Способы оплаты</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setNotificationSettings(true)} style={styles.profileAction}>
                <Text style={[styles.profileActionText, {color}]}>Уведомления</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={onLogout} style={styles.profileAction}>
                <Text style={[styles.profileActionText, {color}]}>Выйти на этом устройстве</Text>
              </Pressable>
            </>
          ) : (
            <Text style={styles.muted}>
              Бонусы пока недоступны
            </Text>
          )}
        </View>
      )}
      <View accessibilityRole="tablist" style={styles.navigation}>
        {tabs.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="tab"
            accessibilityState={{selected: tab === item.id}}
            onPress={() => {setOrderMode(null); setOrderId(null); setNotificationSettings(false); setTab(item.id);}}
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
      {branchOpen ? (
        <FulfillmentPanel
          branch={branch}
          branches={knownBranches}
          fulfillment={fulfillment}
          color={color}
          dark={theme.dark}
          onClose={() => setBranchOpen(false)}
        />
      ) : null}
      <Modal
        visible={!!selectedStory}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedStory(null)}
      >
        <View style={styles.modalScrim}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSelectedStory(null)}
            accessibilityLabel="Закрыть баннер"
          />
          {selectedStory && (
            <SafeAreaView style={styles.branchSheet} edges={['bottom']}>
              <View style={styles.grab} />
              <Text accessibilityRole="header" style={styles.sheetTitle}>
                {selectedStory.text}
              </Text>
              <Photo
                url={selectedStory.photo_url}
                apiUrl={config.apiUrl}
                style={styles.bannerPhoto}
                styles={styles}
                contain
              />
            </SafeAreaView>
          )}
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
              <View style={styles.grab} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Закрыть"
                onPress={() => setProductId(null)}
                style={styles.close}
              >
                <Text style={styles.closeText}>×</Text>
              </Pressable>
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
}: {
  category: Category;
  apiUrl: string;
  color: string;
  styles: StorefrontStyles;
  onOpen: (item: Product) => void;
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
          const image =
            product.photo_variants?.find((variant) => variant.width >= 384)?.url ?? product.photo_url;
          return (
            <Pressable
              key={product.id}
              accessibilityRole="button"
              accessibilityState={{disabled: stopped}}
              disabled={stopped}
              onPress={() => onOpen(product)}
              style={[styles.card, stopped && styles.disabled]}
            >
              <Photo url={image} apiUrl={apiUrl} style={styles.cardPhoto} styles={styles} />
              <Text style={styles.cardTitle} numberOfLines={2}>
                {product.name}
              </Text>
              <Text style={[styles.cardPrice, {color}]}>
                {stopped ? 'Нет в наличии' : money(product.price)}
              </Text>
            </Pressable>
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
    top: {paddingHorizontal: 17, paddingTop: 8, paddingBottom: 6},
    topRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start'},
    logo: {width: 135, height: 34},
    brand: {fontSize: 24, fontWeight: '600', letterSpacing: -0.5},
    branchButton: {paddingTop: 4, paddingBottom: 6, maxWidth: 280},
    branchName: {fontSize: 14, fontWeight: '600'},
    profileButton: {alignItems: 'center', padding: 8},
    navigation: {flexDirection: 'row', borderTopWidth: 1, borderTopColor: border},
    tab: {flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 54, gap: 3},
    tabIcon: {width: 23, height: 23},
    tabLabel: {fontSize: 12, fontWeight: '600'},
    content: {paddingTop: 18},
    stories: {paddingHorizontal: 20, gap: 12},
    story: {width: 235, height: 118, borderRadius: 18, overflow: 'hidden', justifyContent: 'flex-end'},
    bannerPhoto: {width: '100%', aspectRatio: 2},
    storyPhoto: {position: 'absolute', width: '100%', height: '100%'},
    storyShade: {position: 'absolute', width: '100%', height: '100%', backgroundColor: 'rgba(0,0,0,.28)'},
    storyText: {color: '#FFFFFF', fontSize: 20, fontWeight: '800', padding: 16},
    categories: {paddingHorizontal: 20, paddingTop: 24, paddingBottom: 6, gap: 8},
    chip: {paddingHorizontal: 16, paddingVertical: 11, backgroundColor: raised, borderRadius: 22},
    chipText: {fontSize: 14, fontWeight: '700', color: text},
    chipTextActive: {color: '#FFFFFF'},
    categoryBlock: {paddingHorizontal: 20, paddingTop: 26},
    categoryTitle: {fontSize: 24, fontWeight: '800', color: text, marginBottom: 16},
    grid: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 22},
    card: {width: '48%'},
    cardPhoto: {width: '100%', aspectRatio: 0.86, borderRadius: 16, overflow: 'hidden'},
    cardTitle: {fontSize: 16, fontWeight: '700', color: text, marginTop: 10, minHeight: 42},
    cardPrice: {fontSize: 16, fontWeight: '800', marginTop: 5},
    disabled: {opacity: 0.45},
    fullImage: {width: '100%', height: '100%'},
    photoFallback: {backgroundColor: raised, alignItems: 'center', justifyContent: 'center'},
    footerSpace: {height: 40},
    center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14},
    orderContent: {flex: 1},
    orderBack: {paddingHorizontal: 20, paddingVertical: 12, fontWeight: '700'},
    profileAction: {width: '100%', padding: 14, borderRadius: 14, backgroundColor: raised},
    profileActionText: {fontWeight: '700', textAlign: 'center'},
    muted: {color: muted, fontSize: 14, lineHeight: 21},
    empty: {padding: 25, alignItems: 'center', gap: 9},
    emptyTitle: {fontSize: 19, fontWeight: '700', color: text, textAlign: 'center'},
    retry: {paddingHorizontal: 22, paddingVertical: 13, borderRadius: 14},
    retryText: {color: 'white', fontWeight: '700'},
    inlineError: {margin: 20, padding: 12},
    inlineErrorText: {textAlign: 'center'},
    modalScrim: {flex: 1, backgroundColor: 'rgba(25,10,14,.45)', justifyContent: 'flex-end'},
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
    close: {
      position: 'absolute',
      right: 20,
      top: 16,
      zIndex: 1,
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: raised,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeText: {fontSize: 26, lineHeight: 30, color: text},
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
