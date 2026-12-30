import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  Image,
  Modal,
  Pressable,
  requireNativeComponent,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
  type ViewProps,
} from 'react-native';
import {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';
import type {ApiRequest} from './mobileHttp';
import type {DiagnosticsConfig} from './mobileConfig';
import {BranchPicker} from './menu/BranchPicker';
import {MenuScreen} from './menu/MenuScreen';
import {Photo} from './menu/Photo';
import {darkStyles, lightStyles} from './menu/styles';
import {useCatalog} from './menu/useCatalog';
import {FulfillmentPanel} from './fulfillment/FulfillmentPanel';
import {useFulfillment} from './fulfillment/useFulfillment';
import type {MobileTarget} from './mobileLinks';
import type {useMobilePush} from './useMobilePush';
import {CartPanel} from './cart/CartPanel';
import {cartStorageScope, draftTotals, type DraftLine} from './cart/cart';
import {StoryViewer} from './StoryViewer';
import {ProfileHome, ProfileLoyalty, ProfileSectionPanel, type ProfileSection} from './profile/ProfilePanel';
import {OrdersPanel} from './orders/OrdersPanel';
import {ClosedNotice, FulfillmentNotice} from './StorefrontNotices';
import type {Order} from './orders/orders';
import {privateStorageWriter, useCart} from './cart/useCart';
import {
  adjustModifier,
  configuredPrice,
  initialSelection,
  money,
  type Product,
  type Selection,
  selectionCount,
  selectionValid,
  toggleModifier,
} from './storefront';

const storefrontIcons = {
  brand: require('./icons/delivest.png'),
  profile: require('./icons/profile.png'),
};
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

export function Storefront({config, api, owner, online, onReconnect, onLogout, bonusTargetVersion, orderTarget, storefrontTarget, promoTarget, onTargetUnavailable, push}: Props) {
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
  const {branch, branchId, selectBranch, snapshot, knownBranches, cachedAt, loading, error, theme, retry} = useCatalog({
    api, config, online, onReconnect, branchStorageKey: cartStorageScope(config, owner) + '/last-branch', writePrivate,
  });
  const [branchOpen, setBranchOpen] = useState(false);
  const closeBranchPicker = useCallback(() => setBranchOpen(false), []);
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
  const products = useMemo(() => categories.flatMap(item => item.products), [categories]);
  const product = products.find(item => item.id === productId) ?? null;
  const chooseBranchId = useCallback((id: string) => {
    if (!selectBranch(id)) return;
    closeProduct();
    setStoryIndex(null);
  }, [closeProduct, selectBranch]);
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
  const basket = useCart({api, config, owner, online: cartOnline, branch, fulfillment, onOrder, onScheduleChanged: retry});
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
              onPress={() => setBranchOpen(true)}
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
        <MenuScreen apiUrl={config.apiUrl} branchId={branchId} categories={categories}
          hasSnapshot={!!snapshot} cachedAt={cachedAt} loading={loading} error={error} online={online}
          retry={retry} stories={stories} onStory={setStoryIndex} onLoyalty={showLoyalty}
          onOpenProduct={openProduct} onQuickAdd={quickAdd} onQuantity={changeCardQuantity}
          quantities={quantities} cartBusy={addingProduct || basket.busy || !basket.ready || !!basket.pending}
          cartError={basket.error} color={color} dark={theme.dark} styles={styles}
          branchNotice={fulfillment.branchNotice ? <ClosedNotice notice={fulfillment.branchNotice} theme={theme} /> : null}
          fulfillmentNotice={savedChoice && branch
            ? <FulfillmentNotice choice={savedChoice} branch={branch} theme={theme} onPress={() => openFulfillment()} />
            : null}
          activeOrders={online ? <OrdersPanel api={api} config={config} branches={knownBranches} orderId={null} visible storefront
            mode="active" onOpenOrder={onOrder} color={color} dark={theme.dark} /> : null}
        />
      ) : tab === 'basket' ? (
        <CartPanel api={api} promoTarget={promoTarget} basket={basket} branch={branch} fulfillment={fulfillment} color={color}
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
              <OrdersPanel api={api} config={config} branches={knownBranches} orderId={orderId}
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
      <BranchPicker open={branchOpen} branchId={branchId} branches={knownBranches}
        color={color} styles={styles} onSelect={chooseBranchId} onClose={closeBranchPicker} />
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
