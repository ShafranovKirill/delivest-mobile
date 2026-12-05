import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {DeliveryMap} from './DeliveryMap';
import {BasketLoader} from '../BasketLoader';
import {AddressDetails, AddressField, type AddressDetailsValues} from './DeliveryAddressFields';
import type {useFulfillment} from './useFulfillment';
import {money, type Branch} from '../storefront';
import {branchHoursToday} from '../orderTime';
import {formatDeliveryAddress, fulfillmentMethods, splitStreetLine, type Address, type DeliveryQuote} from './fulfillment';
import {phoneDisplay, telephoneLink} from '../profile/profile';

type Fulfillment = ReturnType<typeof useFulfillment>;
type CustomerMode = Fulfillment['mode'];
type Props = {
  branch: Branch | undefined;
  branches: Branch[];
  fulfillment: Fulfillment;
  color: string;
  dark: boolean;
  onClose: () => void;
  initialMode?: CustomerMode;
};
const emptyDetails = {entrance: '', intercom: '', floor: '', apartment: ''};

function coordinates(branch?: Branch) {
  const {latitude, longitude} = branch?.branch_info ?? {};
  return latitude != null && longitude != null ? {latitude, longitude} : null;
}

function hoursLabel(branch: Branch) {
  const hours = branchHoursToday(branch.branch_info);
  if (!hours) return null;
  if (!hours.enabled) return 'Сегодня закрыто';
  return `Сегодня ${(hours.open ?? '00:00').slice(0, 5)}–${(hours.close ?? '24:00').slice(0, 5)}`;
}

const methodLabels = {
  delivery: 'Доставка',
  pickup: 'Самовывоз',
} as const;

function DeliveryQuoteCaption({quote, hint, suggestionError, color, calculating, onRetry, styles}: {
  quote: DeliveryQuote | null;
  hint: string | null;
  suggestionError?: string;
  calculating: boolean;
  color: string;
  onRetry?: () => void;
  styles: ReturnType<typeof createStyles>;
}) {
  const pricedQuote = !hint && quote?.price != null && (quote.status === 'ok' || quote.status === 'below_minimum') ? quote : null;
  if (!hint && !pricedQuote && !suggestionError && !calculating) return null;
  return (
    <View accessibilityLiveRegion="polite" style={styles.quoteCaption}>
      {pricedQuote ? <>
        <Text style={styles.captionText}>Стоимость доставки</Text>
        <Text style={[styles.captionAmount, {color}]}>{pricedQuote.price ? money(pricedQuote.price) : 'Бесплатно'}</Text>
        {pricedQuote.status === 'below_minimum' && pricedQuote.min_order != null ?
          <Text style={styles.captionText}>Минимальная сумма — {money(pricedQuote.min_order)}</Text> : null}
      </> : null}
      {calculating ? <BasketLoader label="Проверяем условия доставки…" color={color} labelColor={styles.captionText.color}
        compact /> : hint ? <Text style={styles.captionText}>{hint}</Text> : null}
      {suggestionError && !hint ? <Text style={styles.captionText}>{suggestionError}</Text> : null}
      {onRetry ? <Pressable accessibilityRole="button" onPress={onRetry} style={styles.captionRetry}>
        <Text style={[styles.captionText, {color, textDecorationLine: 'underline'}]}>Повторить</Text>
      </Pressable> : null}
    </View>
  );
}

export function FulfillmentPanel({branch, branches, fulfillment, color, dark, onClose, initialMode}: Props) {
  const [headerHeight, setHeaderHeight] = useState(0);
  const {
    mode,
    methods,
    query,
    suggestions,
    address,
    savedAddresses,
    quote,
    busy,
    error,
    changes,
    requiresCoordinates,
    showCity,
    suggestionError,
    confirming,
    locating,
    setMode,
    setQuery,
    selectAddress,
    selectPoint,
    loadSaved,
    saveDeliveryAddress,
    addressBookError,
    clearAddressBookError,
    savingAddress,
    refresh,
    confirm,
  } = fulfillment;
  const styles = useMemo(() => createStyles(dark), [dark]);
  const [details, setDetails] = useState<AddressDetailsValues>(emptyDetails);
  const [city, setCity] = useState('');
  const [house, setHouse] = useState('');
  const [editor, setEditor] = useState<{id: string | null; previous: Address | null} | null>(null);
  const editorOpen = useRef(!!editor);
  editorOpen.current = !!editor;
  const [loadingAddresses, setLoadingAddresses] = useState(true);
  const [addressReload, setAddressReload] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [mapZoom, setMapZoom] = useState(12);
  const initialModeApplied = useRef(false);
  const delivery = mode === 'delivery';
  const addressPoint =
    address && address.latitude != null && address.longitude != null
      ? {latitude: address.latitude, longitude: address.longitude}
      : null;
  const {height: screenHeight} = useWindowDimensions();
  const [previewBranchId, setPreviewBranchId] = useState<string | null>(null);
  const pickupBranches = useMemo(() => branches.filter(item => item.is_active !== false &&
    fulfillmentMethods(item).includes('pickup')), [branches]);
  const previewBranch = pickupBranches.find(item => item.id === previewBranchId);
  const pickupBranch = previewBranch ?? pickupBranches.find(item => item.id === branch?.id) ?? pickupBranches[0];
  const pickupMarkers = useMemo(() => pickupBranches.flatMap(item => {
    const point = coordinates(item);
    return point ? [{...point, id: item.id}] : [];
  }), [pickupBranches]);
  const compactHeight = Math.round(screenHeight * (delivery && editor ? 0.61 : 0.46));

  useEffect(() => {
    if (initialModeApplied.current || !initialMode || !methods.length) return;
    initialModeApplied.current = true;
    if (methods.includes(initialMode)) setMode(initialMode);
  }, [initialMode, methods, setMode]);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => {show.remove(); hide.remove();};
  }, []);
  useEffect(() => {
    if (!delivery) return;
    let current = true;
    setLoadingAddresses(true);
    void loadSaved().then(preferred => {
      if (!current) return;
      if (!editorOpen.current && preferred) selectAddress(preferred);
      else if (!editorOpen.current && preferred === null) setQuery('');
      setLoadingAddresses(false);
    });
    return () => {current = false;};
  }, [delivery, addressReload, loadSaved, selectAddress, setQuery, branch?.id]);

  useEffect(() => {
    if (address?.city) setCity(address.city);
    if (address?.house) setHouse(address.house);
  }, [address]);
  const deliveryHint = error || (requiresCoordinates
    ? locating || busy ? 'Проверяем адрес…'
      : quote?.status === 'outside_zones' ? 'Сюда не доставляем. Выберите другой адрес.'
      : quote?.status === 'no_coordinates' ? 'Не удалось определить зону доставки. Проверьте адрес.'
      : !addressPoint ? (editor && mapZoom < 15 ? 'Приблизьте карту, чтобы выбрать точку' : 'Выберите адрес на карте')
      : !(address?.house || house.trim()) ? 'Укажите номер дома'
      : !quote ? 'Проверяем адрес…' : null
    : null);
  const mapCaption = delivery && (editor || (!loadingAddresses && address?.id)) ? (
    <DeliveryQuoteCaption
      quote={quote}
      hint={!editor && requiresCoordinates && !addressPoint
        ? 'У этого адреса нет точки на карте. Уточните адрес.'
        : deliveryHint}
      suggestionError={editor ? suggestionError : undefined}
      calculating={(locating || busy) && !error}
      color={color}
      onRetry={error && !busy ? () => void refresh() : undefined}
      styles={styles}
    />
  ) : null;
  const previewHours = previewBranch ? hoursLabel(previewBranch) : null;
  const previewPhone = previewBranch?.branch_info?.phone_number;
  const branchPoint = delivery ? coordinates(branch) :
    coordinates(pickupBranch) ?? pickupMarkers[0] ?? null;

  const manual = !requiresCoordinates ? splitStreetLine(query) : null;
  const deliveryDetails = {
    ...details,
    ...(showCity && city.trim() ? {city: city.trim()} : {}),
    ...(!address?.house && house.trim() ? {house: house.trim()} : {}),
  };
  const editorComplete = !!query.trim() && !!(address?.house || house.trim() || manual?.house) &&
    (!showCity || !!city.trim()) && (!requiresCoordinates || !!addressPoint);
  const finishDisabled = confirming || savingAddress ||
    (delivery ? editor
      ? !editorComplete || locating
      : !branch || !methods.includes(mode) || loadingAddresses || !address?.id ||
        (requiresCoordinates && (!addressPoint || !address.house || busy ||
          quote?.status === 'outside_zones' || quote?.status === 'no_coordinates'))
      : !previewBranch);

  function editAddress(item: Address | null) {
    clearAddressBookError();
    setEditor({id: item?.id ?? null, previous: address});
    setDetails(item ? {
      entrance: item.entrance ?? '', intercom: item.intercom ?? '',
      floor: item.floor ?? '', apartment: item.apartment ?? '',
    } : emptyDetails);
    setCity(item?.city ?? '');
    setHouse(item?.house ?? '');
    if (item) selectAddress(item);
    else setQuery('');
  }

  function cancelEditor() {
    Keyboard.dismiss();
    if (editor?.previous) selectAddress(editor.previous);
    else setQuery('');
    clearAddressBookError();
    setEditor(null);
  }

  function closePicker() {
    if (confirming || savingAddress) return;
    if (delivery && editor) cancelEditor();
    else onClose();
  }

  function updateDetails(field: keyof AddressDetailsValues, value: string) {
    setDetails((previous) => ({...previous, [field]: value}));
  }

  async function submit() {
    Keyboard.dismiss();
    if (delivery && editor) {
      if (await saveDeliveryAddress(editor.id, deliveryDetails)) setEditor(null);
      return;
    }
    if (await confirm(undefined, previewBranch?.id)) onClose();
  }

  return (
    <Modal visible animationType="slide" onRequestClose={closePicker} statusBarTranslucent>
      <SafeAreaProvider>
        <KeyboardAvoidingView style={styles.screen} behavior="height">
          <StatusBar barStyle="dark-content" />
          <SafeAreaView style={styles.screen} edges={['bottom']}>
            <DeliveryMap
              key={mode}
              point={delivery ? addressPoint : previewBranch ? coordinates(previewBranch) : null}
              initialPoint={branchPoint}
              onSelect={delivery && editor ? (point) => void selectPoint(point.latitude, point.longitude) : undefined}
              color={color}
              dark={dark}
              compact={keyboardOpen && delivery}
              caption={mapCaption}
              onZoomChange={delivery && editor ? setMapZoom : undefined}
              savedAddress={delivery && !editor}
              locked={delivery && !editor && !!address?.id}
              pickupMarkers={delivery ? undefined : pickupMarkers}
              selectedBranchId={delivery ? undefined : previewBranchId}
              onSelectBranch={delivery ? undefined : setPreviewBranchId}
              attributionTopInset={headerHeight}
            />
            <SafeAreaView edges={['top', 'left', 'right']} pointerEvents="box-none"
              onLayout={event => setHeaderHeight(event.nativeEvent.layout.height)}
              style={[styles.headerOverlay, styles.header]}>
              <Pressable accessibilityRole="button" accessibilityLabel={editor ? 'Назад к адресам' : 'Закрыть выбор получения'}
                style={styles.close} disabled={confirming || savingAddress} onPress={closePicker}>
                <Text style={styles.closeText}>×</Text>
              </Pressable>
              {methods.length > 0 && <View style={styles.tabs}>
                {methods.map((value) => {
                  const label = methodLabels[value];
                  const active = value === mode;
                  return (
                    <Pressable
                      key={value}
                      accessibilityRole="tab"
                      accessibilityState={{selected: active}}
                      disabled={confirming || savingAddress}
                      onPress={() => {
                        if (value === mode) return;
                        if (editor) cancelEditor();
                        Keyboard.dismiss();
                        setPreviewBranchId(null);
                        setMode(value);
                      }}
                      style={[styles.tab, active && {backgroundColor: color}]}
                    >
                      <Text style={[styles.mapTabText, active && styles.onAccent]}>{label}</Text>
                    </Pressable>
                  );
                })}
              </View>}
            </SafeAreaView>
            <View style={[styles.form, keyboardOpen && delivery ? styles.keyboardForm : [styles.floatingForm, {maxHeight: compactHeight}]]}>
              <ScrollView
                key={mode + (editor ? '-edit' : previewBranch ? '-detail' : '')}
                style={styles.compactScroll}
                contentContainerStyle={styles.content}
                keyboardShouldPersistTaps="handled"
              >
                {!methods.length ? (
                  <Text style={styles.warning}>Получение заказов в этом филиале недоступно</Text>
                ) : null}
                {delivery ? editor ? (
                  <>
                    <Text accessibilityRole="header" style={styles.sectionTitle}>{editor.id ? 'Изменить адрес' : 'Новый адрес'}</Text>
                    {showCity ? (
                      <AddressField label="Город" value={city} onChangeText={setCity} dark={dark} />
                    ) : null}
                    <AddressField label={requiresCoordinates ? "Адрес доставки" : "Улица, дом"} value={query} onChangeText={setQuery} dark={dark} />
                    {requiresCoordinates && addressPoint && !address?.house ? (
                      <AddressField
                        label="Номер дома"
                        value={house}
                        onChangeText={setHouse}
                        dark={dark}
                        onBlur={() => {
                          if (address && house.trim())
                            void selectAddress({...address, house: house.trim()});
                        }}
                      />
                    ) : null}
                    {suggestions.map((item, index) => (
                      <Pressable
                        accessibilityRole="button"
                        key={item.label + index}
                        style={styles.option}
                        onPress={() => {
                          selectAddress(item);
                          Keyboard.dismiss();
                        }}
                      >
                        <Text style={styles.optionTitle}>{item.label}</Text>
                      </Pressable>
                    ))}
                    <AddressDetails value={details} onChange={updateDetails} dark={dark} />
                    {addressBookError ? <Text accessibilityRole="alert" style={styles.warning}>{addressBookError}</Text> : null}
                  </>
                ) : (
                  <>
                    <View style={styles.bookHeading}>
                      <Text accessibilityRole="header" style={styles.sectionTitle}>Мои адреса</Text>
                      <Pressable accessibilityRole="button" accessibilityLabel="Новый адрес" disabled={confirming || savingAddress}
                        onPress={() => editAddress(null)} style={[styles.newAddress, (confirming || savingAddress) && styles.disabled]}>
                        <Image source={require('../icons/storefront/address-plus.png')} style={[styles.bookIcon, {tintColor: color}]} />
                        <Text style={[styles.actionText, {color}]}>Новый адрес</Text>
                      </Pressable>
                    </View>
                    {loadingAddresses ? <BasketLoader label="Загружаем адреса…" color={color} dark={dark}
                      compact={savedAddresses.length > 0} /> : null}
                    {savedAddresses.length ? (
                      <View accessibilityRole="radiogroup">
                        {savedAddresses.map(item => {
                          const checked = item.id === address?.id;
                          const label = formatDeliveryAddress(item) || item.label;
                          return (
                            <View key={item.id ?? item.label} style={styles.savedRow}>
                              <Pressable accessibilityRole="radio" accessibilityState={{checked}} accessibilityLabel={label}
                                style={styles.savedChoice} disabled={confirming} onPress={() => selectAddress(item)}>
                                <View style={[styles.radio, {borderColor: checked ? color : styles.hint.color}]}>
                                  {checked ? <View style={[styles.radioDot, {backgroundColor: color}]} /> : null}
                                </View>
                                <Text style={styles.savedLabel}>{label}</Text>
                              </Pressable>
                              <Pressable accessibilityRole="button" accessibilityLabel={`Изменить адрес: ${label}`}
                                onPress={() => editAddress(item)} disabled={confirming} style={styles.editAddress}>
                                <Image source={require('../icons/storefront/address-edit.png')} style={[styles.bookIcon, {tintColor: color}]} />
                              </Pressable>
                            </View>
                          );
                        })}
                      </View>
                    ) : !loadingAddresses && !addressBookError ? <Text style={styles.hint}>У вас пока нет сохранённых адресов.</Text> : null}
                    {addressBookError ? (
                      <Pressable accessibilityRole="button" onPress={() => setAddressReload(value => value + 1)} style={styles.action}>
                        <Text style={styles.warning}>{addressBookError}</Text>
                        <Text style={[styles.captionText, {color}]}>Повторить</Text>
                      </Pressable>
                    ) : null}
                  </>
                ) : previewBranch ? (
                  <>
                    <Pressable accessibilityRole="button" disabled={confirming} style={styles.branchBack}
                      onPress={() => setPreviewBranchId(null)}>
                      <Text style={[styles.actionText, {color}]}>‹ Назад к филиалам</Text>
                    </Pressable>
                    <View style={styles.branchDetails}>
                      <Text accessibilityRole="header" style={styles.branchTitle}>{previewBranch.name}</Text>
                      {previewBranch.branch_info?.address ? <Text style={styles.hint}>{previewBranch.branch_info.address}</Text> : null}
                      {!coordinates(previewBranch) ? <Text style={styles.captionText}>Точка филиала не указана на карте.</Text> : null}
                      {previewHours || previewPhone ? (
                        <View style={styles.branchContact}>
                          {previewHours ? <Text style={styles.captionText}>{previewHours}</Text> : null}
                          {previewPhone ? (
                            <Pressable accessibilityRole="link" style={styles.branchPhone} onPress={() => {
                              const link = telephoneLink(previewPhone);
                              if (link) void Linking.openURL(link).catch(() => undefined);
                            }}>
                              <Image source={require('../icons/storefront/phone.png')} style={[styles.phoneIcon, {tintColor: color}]} />
                              <Text style={[styles.phoneLabel, {color}]}>{phoneDisplay(previewPhone)}</Text>
                            </Pressable>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  </>
                ) : (
                  <>
                    <Text accessibilityRole="header" style={styles.sectionTitle}>Выберите филиал</Text>
                    {pickupBranches.map(item => (
                      <Pressable key={item.id} accessibilityRole="button" style={[styles.option, styles.branchRow]}
                        onPress={() => setPreviewBranchId(item.id)}>
                        <View style={styles.branchRowText}>
                          <Text style={styles.optionTitle}>{item.name}</Text>
                          {item.branch_info?.address ? <Text style={styles.hint}>{item.branch_info.address}</Text> : null}
                        </View>
                        <Text style={styles.hint}>›</Text>
                      </Pressable>
                    ))}
                  </>
                )}
                {!delivery && error ? (
                  <View accessibilityLiveRegion="polite">
                    <Text style={styles.warning}>{error}</Text>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      style={styles.action}
                      onPress={() => void refresh()}
                    >
                      <Text style={[styles.actionText, {color}]}>Повторить расчёт</Text>
                    </Pressable>
                  </View>
                ) : null}
                {changes.length ? (
                  <View style={styles.summary} accessibilityLiveRegion="polite">
                    <Text style={styles.sectionTitle}>Изменения в корзине</Text>
                    {changes.map((change, index) => (
                      <Text style={styles.hint} key={index}>
                        {change}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </ScrollView>
              {delivery || previewBranch ? <View style={styles.footer}>
                {confirming || savingAddress ? <BasketLoader label={savingAddress ? 'Сохраняем адрес…' : 'Проверяем условия…'}
                  color={color} dark={dark} compact /> : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{disabled: finishDisabled, busy: confirming || savingAddress}}
                  disabled={finishDisabled}
                  style={[styles.confirm, {backgroundColor: color}, finishDisabled && styles.disabled]}
                  onPress={() => void submit()}
                >
                  <Text style={[styles.actionText, styles.onAccent]}>
                    {delivery ? editor ? 'Сохранить адрес' : 'Доставить сюда' : 'Подтвердить'}
                  </Text>
                </Pressable>
              </View> : null}
            </View>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </SafeAreaProvider>
    </Modal>
  );
}

function createStyles(dark: boolean) {
  const surface = dark ? '#181518' : '#FFFFFF';
  const panel = dark ? '#26262C' : '#F9FAFB';
  const border = dark ? '#473B40' : '#E0E2E5';
  const text = dark ? '#F4EDF0' : '#192132';
  return StyleSheet.create({
    screen: {flex: 1, backgroundColor: surface},
    headerOverlay: {position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1},
    header: {flexDirection: 'row', gap: 10, paddingHorizontal: 12, paddingVertical: 4},
    form: {flexShrink: 1, minHeight: 0, backgroundColor: surface},
    floatingForm: {marginTop: -20, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden'},
    keyboardForm: {marginTop: -12, borderTopLeftRadius: 20, borderTopRightRadius: 20, overflow: 'hidden'},
    compactScroll: {flexGrow: 0, flexShrink: 1},
    quoteCaption: {maxWidth: '100%', alignSelf: 'flex-start', borderRadius: 14, paddingHorizontal: 11,
      paddingVertical: 6, backgroundColor: surface, elevation: 3},
    captionText: {fontSize: 13, lineHeight: 17, color: dark ? '#C9BBBF' : '#64748B'},
    captionAmount: {fontSize: 15, fontWeight: '700'},
    captionRetry: {minHeight: 36, justifyContent: 'center', alignSelf: 'flex-start'},
    branchBack: {minHeight: 32, alignSelf: 'flex-start', justifyContent: 'center'},
    branchDetails: {gap: 4},
    branchContact: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginTop: 4},
    branchPhone: {minHeight: 36, borderRadius: 18, paddingHorizontal: 11, backgroundColor: panel, flexDirection: 'row', alignItems: 'center', gap: 6},
    phoneIcon: {width: 14, height: 14},
    phoneLabel: {fontSize: 13, fontWeight: '600'},
    branchTitle: {fontSize: 22, fontWeight: '800', color: text},
    branchRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12},
    branchRowText: {flex: 1, gap: 4},
    footer: {paddingHorizontal: 20, paddingBottom: 10, gap: 8},
    tabs: {flexDirection: 'row', flex: 1, padding: 4, minHeight: 44, borderRadius: 22, backgroundColor: surface, elevation: 3},
    tab: {flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 18, paddingHorizontal: 8, paddingVertical: 4},
    mapTabText: {fontSize: 15, fontWeight: '700', color: text, textAlign: 'center'},
    close: {
      width: 44,
      minHeight: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: surface,
      elevation: 3,
    },
    closeText: {fontSize: 28, lineHeight: 31, color: text},
    content: {paddingHorizontal: 20, paddingTop: 12, paddingBottom: 10, gap: 8},
    sectionTitle: {fontSize: 17, fontWeight: '700', color: text, marginTop: 5},
    action: {minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start'},
    actionText: {fontSize: 15, fontWeight: '700', color: text},
    onAccent: {color: '#FFFFFF'},
    hint: {fontSize: 14, color: dark ? '#C9BBBF' : '#64748B'},
    option: {
      borderWidth: 1,
      borderColor: border,
      borderRadius: 16,
      minHeight: 48,
      paddingVertical: 11,
      paddingHorizontal: 13,
      justifyContent: 'center',
      gap: 4,
    },
    optionTitle: {fontSize: 16, fontWeight: '700', color: text},
    bookHeading: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8},
    newAddress: {minHeight: 44, flexDirection: 'row', gap: 6, alignItems: 'center'},
    bookIcon: {width: 17, height: 17, resizeMode: 'contain'},
    savedRow: {flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48},
    savedChoice: {flex: 1, minWidth: 0, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7},
    radio: {width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
    radioDot: {width: 9, height: 9, borderRadius: 5},
    savedLabel: {flex: 1, minWidth: 0, fontSize: 17, lineHeight: 23, fontWeight: '600', color: text},
    editAddress: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center'},

    summary: {borderRadius: 16, padding: 13, backgroundColor: panel, gap: 5},
    warning: {color: dark ? '#FFBCC4' : '#A82735', fontSize: 15},
    confirm: {
      minHeight: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
    },
    disabled: {opacity: 0.53},
  });
}
