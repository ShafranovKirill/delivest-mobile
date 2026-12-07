import {BasketLoader} from '../BasketLoader';
import {draftTotals} from './cart';
import React, {useEffect, useMemo, useState} from 'react';
import {Image, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {CheckIcon} from '../CheckIcon';
import type {ApiRequest} from '../diagnosticsApi';
import {formatDeliveryAddress, getQuote, type Address, type DeliveryQuote} from '../fulfillment/fulfillment';
import {getDocument, type DocumentKind} from '../profile/profile';
import {orderTimes} from '../orderTime';
import {cartQuantityLabel, type Payment} from './cart';
import {mediaUrl, money, type Branch} from '../storefront';
import type {useFulfillment} from '../fulfillment/useFulfillment';
import type {CheckoutOptions, useCart} from './useCart';

const artwork = {
  delivery: require('../icons/checkout/courier.webp'),
  pickup: require('../icons/checkout/restaurant.webp'),
  clock: require('../icons/checkout/clock.webp'),
  cart: require('../icons/checkout/basket-filled.png'),
  cash: require('../icons/checkout/cash-banknote-filled.png'),
  card: require('../icons/checkout/credit-card-filled.png'),
  comment: require('../icons/checkout/message-filled.png'),
};
const payments: Record<Payment, string> = {cash: 'Наличными', card_offline: 'Картой при получении', online: 'Онлайн'};
type Theme = ReturnType<typeof palette>;
type Mode = 'delivery' | 'pickup';
type Fulfillment = ReturnType<typeof useFulfillment>;
type Basket = ReturnType<typeof useCart>;
type Picker = 'time' | 'payment' | 'offer' | 'consent';

function palette(dark: boolean) {
  return dark
    ? {page: '#181518', white: '#252127', field: '#332D35', panel: '#3D3740', border: '#48404A', ink: '#F6EDF1', secondary: '#BEB2BB'}
    : {page: '#F3F4F6', white: '#FFFFFF', field: '#F3F4F6', panel: '#E5E7EB', border: '#E5E7EB', ink: '#111827', secondary: '#6B7280'};
}

function Row({icon, title, caption, arrow = 'right', onPress, theme, expanded, disabled}: {
  icon: number; title: string; caption?: string | null; arrow?: 'right' | 'up' | 'down' | 'none'; onPress: () => void;
  theme: Theme; expanded?: boolean; disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{expanded, disabled}} disabled={disabled}
      onPress={onPress} style={[styles.row, {backgroundColor: theme.field}]}>
      <Image source={icon} style={[styles.icon, {tintColor: theme.ink}]} />
      <View style={styles.rowCopy}>
        <Text style={[styles.rowTitle, {color: theme.ink}]}>{title}</Text>
        {caption ? <Text style={[styles.caption, {color: theme.secondary}]}>{caption}</Text> : null}
      </View>
      {arrow !== 'none' ? (
        <View style={[styles.chevron, {borderColor: theme.secondary, transform: [{rotate: arrow === 'right' ? '45deg' : arrow === 'down' ? '135deg' : '-45deg'}]}]} />
      ) : null}
    </Pressable>
  );
}

export function CheckoutSheet({title, onClose, theme, children}: React.PropsWithChildren<{
  title: string; onClose: () => void; theme: Pick<Theme, 'white' | 'ink'>;
}>) {
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="height" style={styles.scrim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Закрыть" />
        <SafeAreaView edges={['bottom']} style={[styles.sheet, {backgroundColor: theme.white}]}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
            <View style={styles.sheetHeader}>
              <Text accessibilityRole="header" style={[styles.headline, {color: theme.ink}]}>{title}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Закрыть окно" onPress={onClose} style={styles.close}>
                <Text style={[styles.closeText, {color: theme.ink}]}>×</Text>
              </Pressable>
            </View>
            {children}
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Action({label, onPress, color, disabled, showCheck}: {
  label: string; onPress: () => void; color: string; disabled?: boolean; showCheck?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={onPress}
      style={[styles.action, {backgroundColor: color}, disabled && styles.disabled]}>
      <Text style={styles.actionText}>{label}</Text>
      {showCheck ? <CheckIcon color="#FFFFFF" /> : null}
    </Pressable>
  );
}

function Option({label, selected, onPress, disabled, color, theme}: {
  label: string; selected: boolean; onPress: () => void; disabled?: boolean; color: string; theme: Theme;
}) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{checked: selected, disabled}}
      disabled={disabled} onPress={onPress} style={[styles.option, {
        borderColor: selected ? color : theme.field, backgroundColor: selected ? theme.white : theme.field,
      }, disabled && styles.disabled]}>
      <Text style={[styles.optionText, {color: theme.ink}]}>{label}</Text>
      {selected ? <CheckIcon color={color} /> : null}
    </Pressable>
  );
}

function Segment({label, selected, onPress, disabled, theme}: {
  label: string; selected: boolean; onPress: () => void; disabled?: boolean; theme: Theme;
}) {
  return (
    <Pressable accessibilityRole="tab" accessibilityState={{selected, disabled}} disabled={disabled}
      onPress={onPress} style={[styles.segment, selected && {backgroundColor: theme.white, elevation: 1}, disabled && styles.disabled]}>
      <Text style={[styles.segmentText, {color: theme.ink}]}>{label}</Text>
    </Pressable>
  );
}

const clock = (minute: number) => new Date(minute * 60_000).toISOString().slice(11, 16);

function TimeSheet({delivery, schedule, value, onConfirm, onClose, theme, color}: {
  delivery: boolean; schedule: Fulfillment['schedule']; value: string | null; theme: Theme; color: string;
  onConfirm: (value: string | null) => void; onClose: () => void;
}) {
  const availableDays = schedule.days.filter(day => day.slots.length > 0);
  const initialDay = availableDays.find(day => day.date === value?.slice(0, 10)) ?? availableDays[0];
  const [asap, setAsap] = useState(!value && schedule.asap);
  const [date, setDate] = useState(initialDay?.date);
  const [time, setTime] = useState(value?.slice(11, 16) || initialDay?.slots[0]?.label || '');
  const day = availableDays.find(item => item.date === date) ?? availableDays[0];
  const request = day ? day.date + 'T' + time + ':00' : null;
  const valid = asap ? schedule.asap : request != null && schedule.isAvailable(request);

  return (
    <CheckoutSheet title={delivery ? 'Когда привезти заказ?' : 'Когда заберёте заказ?'} onClose={onClose} theme={theme}>
      <View accessibilityRole="tablist" style={[styles.segments, {backgroundColor: theme.panel}]}>
        <Segment label="Побыстрее" selected={asap} disabled={!schedule.asap} onPress={() => setAsap(true)} theme={theme} />
        <Segment label="Ко времени" selected={!asap} onPress={() => setAsap(false)} theme={theme} />
      </View>
      {asap ? (
        <View style={[styles.timeCard, {backgroundColor: theme.field}]}>
          <Text style={[styles.caption, {color: theme.secondary}]}>Ориентировочно к</Text>
          <Text style={[styles.timeBig, {color: theme.ink}]}>{schedule.estimate ?? '—'}</Text>
          <Text style={[styles.caption, {color: theme.secondary}]}>{delivery ? 'Доставка' : 'Приготовим'} за {schedule.lead} мин</Text>
        </View>
      ) : day ? (
        <>
          <View style={styles.wrap}>
            {schedule.days.map(item => (
              <Pressable key={item.date} accessibilityRole="button" accessibilityState={{selected: item.date === day.date}}
                disabled={!item.slots.length} onPress={() => {setDate(item.date); setTime(item.slots[0]?.label ?? '');}}
                style={[styles.dayChip, {borderColor: item.date === day.date ? color : theme.border, backgroundColor: theme.field}, !item.slots.length && styles.disabled]}>
                <Text style={[styles.optionText, {color: theme.ink}]}>{item.label}</Text>
              </Pressable>
            ))}
          </View>
          <View style={[styles.timeCard, {backgroundColor: theme.field}]}>
            <Text style={[styles.caption, {color: theme.secondary}]}>{delivery ? 'Время доставки' : 'Время получения'}</Text>
            <TextInput value={time} onChangeText={value => {
              const digits = value.replace(/\D/g, '').slice(0, 4);
              setTime(digits.length > 2 ? digits.slice(0, 2) + ':' + digits.slice(2) : digits);
            }} keyboardType="number-pad" accessibilityLabel="Введите время" placeholder="ЧЧ:ММ"
              placeholderTextColor={theme.secondary} style={[styles.timeBig, {color: theme.ink}]} />
          </View>
          <Text style={[styles.caption, {color: valid ? theme.secondary : '#B91C1C'}]}>
            {valid ? day.ranges.map(range => 'Доступно с ' + clock(range.start) + ' до ' + clock(range.end - 1)).join(' · ')
              : 'Выберите время из доступных интервалов'}
          </Text>
          <View style={styles.wrap}>
            {day.slots.slice(0, 6).map(slot => (
              <Pressable key={slot.value} accessibilityRole="button" onPress={() => setTime(slot.label)}
                style={[styles.dayChip, {borderColor: theme.border, backgroundColor: theme.field}]}>
                <Text style={[styles.optionText, {color: theme.ink}]}>{slot.label}</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : <Text style={[styles.caption, {color: theme.secondary}]}>Нет доступного времени</Text>}
      <Action label={asap ? 'Выбрать ближайшее время' : delivery ? 'Доставить к ' + time : 'Заберу в ' + time}
        onPress={() => onConfirm(asap ? null : request)} disabled={!valid} color={color} />
    </CheckoutSheet>
  );
}

function TermsSheet({api, kind, theme, onClose}: {api: ApiRequest; kind: DocumentKind; theme: Theme; onClose: () => void}) {
  const [detail, setDetail] = useState('');
  useEffect(() => {
    let current = true;
    void getDocument(api, kind).then(document => {
      if (current) setDetail(document.body || 'Документ пока недоступен.');
    }, () => {if (current) setDetail('Не удалось загрузить документ.');});
    return () => {current = false;};
  }, [api, kind]);
  return (
    <CheckoutSheet title={kind === 'offer' ? 'Публичная оферта' : 'Согласие на обработку данных'} onClose={onClose} theme={theme}>
      <Text style={[styles.rowTitle, {color: theme.ink}]}>{detail || 'Загружаем…'}</Text>
    </CheckoutSheet>
  );
}

export function CheckoutForm({api, branch, basket, fulfillment, onChooseFulfillment, promoControls, dark, color, apiUrl, visible}: {
  api: ApiRequest; branch: Branch | null | undefined; basket: Basket; fulfillment: Fulfillment;
  onChooseFulfillment: (mode?: Mode) => void; promoControls: React.ReactNode; dark: boolean; color: string; apiUrl: string; visible: boolean;
}) {
  const theme = palette(dark);
  const {draft, paymentConfig, paymentState, preview, busy, error, clearPreview, refreshPayment, online} = basket;
  const selected = fulfillment.confirmed;
  const mode = selected?.mode ?? fulfillment.mode;
  const delivery = mode === 'delivery';
  const [picker, setPicker] = useState<Picker | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [savedMethod, setSavedMethod] = useState<string | null>(null);
  const [saveMethod, setSaveMethod] = useState(false);
  const [comment, setComment] = useState('');
  const [editComment, setEditComment] = useState(false);
  const [spendStars, setSpendStars] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [quote, setQuote] = useState<{address: Address; branchId: string; subtotal: number; result: DeliveryQuote | null} | null>(null);
  const [quoteRequest, retryQuote] = useState(0);
  const activePayment = payment && paymentConfig.methods.includes(payment) ? payment : paymentConfig.methods[0];
  const paymentLabel = (method: Payment) =>
    method === 'online' && branch?.branch_info?.online_card_prepayment ? 'Тестовая оплата картой онлайн' : payments[method];
  const {cart: pricedCart, total: cartTotal, preliminary} = draftTotals(draft);
  const branchId = branch?.id;
  const address = delivery ? selected?.address ?? null : null;
  const addressReady = !!address?.street?.trim() && (!fulfillment.showCity || !!address.city?.trim());
  const stars = preview?.stars ?? (spendStars ? basket.maxStars : 0);
  const subtotal = (preview?.cart.total_amount ?? cartTotal) - stars * 100;
  const currentQuote = quote?.address === address && quote.branchId === branchId && quote.subtotal === subtotal
    ? quote.result : undefined;
  const schedule = useMemo(() => currentQuote?.minutes != null
    ? orderTimes(branch?.branch_info, mode, currentQuote.minutes, new Date(), draft.cart?.prep_minutes)
    : fulfillment.schedule,
  [branch?.branch_info, mode, currentQuote?.minutes, draft.cart?.prep_minutes, fulfillment.schedule]);
  const firstSlot = schedule.days.find(day => day.slots.length)?.slots[0]?.value;
  const pickedTime = time ?? (!schedule.asap ? firstSlot ?? null : null);
  const timeAvailable = schedule.isAvailable(pickedTime);
  const estimatedFee = currentQuote?.price ?? null;
  const fee = preview?.delivery ?? (preliminary ? null : estimatedFee);
  const total = preview?.total ?? Math.max(0, subtotal + (fee ?? 0));
  const lines = preview?.cart.items ?? pricedCart?.items;
  const options: CheckoutOptions | null = activePayment ? {
    payment: activePayment, time: pickedTime, comment, spendStars,
    savedMethod: activePayment === 'online' && paymentConfig.allowSaved && paymentConfig.saved.some(method => method.id === savedMethod) ? savedMethod : null,
    saveMethod: activePayment === 'online' && paymentConfig.allowSaved && saveMethod,
  } : null;

  useEffect(() => {
    if (visible && online) void refreshPayment().catch(() => undefined);
  }, [online, refreshPayment, visible]);

  useEffect(() => {
    if (paymentState !== 'ready') return;
    if (payment && !paymentConfig.methods.includes(payment)) setPayment(null);
    if (!paymentConfig.allowSaved) setSaveMethod(false);
    if (!paymentConfig.saved.some(method => method.id === savedMethod)) setSavedMethod(null);
  }, [payment, paymentConfig, paymentState, savedMethod]);

  useEffect(() => {
    setTime(null);
    clearPreview();
  }, [selected?.branchId, selected?.mode, selected?.address, clearPreview]);

  useEffect(() => {
    if (!online || !visible || !delivery || !address || !addressReady || !branchId) return;
    let current = true;
    const scope = {address, branchId, subtotal};
    const timer = setTimeout(() => {
      void getQuote(api, branchId, address, subtotal, fulfillment.requiresCoordinates).then(
        result => {if (current) setQuote({...scope, result});},
        () => {if (current) setQuote({...scope, result: null});},
      );
    }, 250);
    return () => {current = false; clearTimeout(timer);};
  }, [address, addressReady, api, branchId, delivery, fulfillment.requiresCoordinates, online, quoteRequest, subtotal, visible]);

  function change(action: () => void) {
    basket.clearPreview();
    action();
  }

  function amount(label: string, value: string, prominent = false) {
    return (
      <View style={[styles.amountLine, prominent && {borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border, paddingTop: 12}]}>
        <Text style={prominent ? [styles.strong, {color: theme.ink}] : [styles.rowTitle, {color: theme.secondary}]}>{label}</Text>
        <Text style={prominent ? [styles.strong, {color: theme.ink}] : [styles.rowTitle, {color: theme.secondary}]}>{value}</Text>
      </View>
    );
  }

  const timeTitle = delivery ? 'Время доставки' : 'Время самовывоза';
  const addressCaption = delivery ? 'Адрес доставки' : 'Адрес кафе';
  const addressLabel = delivery ? formatDeliveryAddress(address) : branch?.branch_info?.address ?? branch?.name;
  const deliveryBlocked = delivery && (!addressReady || currentQuote?.status !== 'ok');
  const stopped = draft.cart?.items.some(item => !item.gift && (item.stopped || item.unavailable));
  const cannotSubmit = !online || paymentState !== 'ready' || busy || !options || !selected || !timeAvailable || deliveryBlocked || !!stopped;
  const goods = cartQuantityLabel(basket.quantity);

  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={[styles.page, {backgroundColor: theme.white}]} contentContainerStyle={styles.body}>
      <Text accessibilityRole="header" style={[styles.headline, {color: theme.ink}]}>
        {delivery ? 'Заказ на доставку' : 'Заказ на самовывоз'}
      </Text>
      {!online ? <Text accessibilityRole="alert" style={styles.error}>Подключитесь к сети, чтобы оформить заказ.</Text> : null}
      {online && paymentState === 'loading' ? <BasketLoader label="Обновляем способы оплаты…" color={color} dark={dark} compact /> : null}
      {online && (paymentState === 'error' || (paymentState === 'ready' && !paymentConfig.methods.length)) ? <>
        <Text accessibilityRole="alert" style={styles.error}>{paymentState === 'error'
          ? 'Не удалось обновить способы оплаты.' : 'Филиал временно не принимает оплату.'}</Text>
        <Action label="Повторить" color={color} disabled={busy} onPress={() => void refreshPayment().catch(() => undefined)} />
      </> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {preview?.changes.length ? <View style={[styles.timeCard, {backgroundColor: theme.field}]}>
        {preview.changes.map((notice, index) => <Text key={index} style={[styles.caption, {color: theme.ink}]}>{notice}</Text>)}
      </View> : null}
      <View style={[styles.addressCard, {backgroundColor: theme.field}]}>
        <View accessibilityRole="tablist" style={[styles.segments, {backgroundColor: theme.panel}]}>
          {fulfillment.methods.map(value => (
            <Segment key={value} label={value === 'delivery' ? 'Доставка' : 'Самовывоз'} selected={mode === value} disabled={busy}
              onPress={() => {if (mode !== value || !selected) onChooseFulfillment(value);}} theme={theme} />
          ))}
        </View>
        <Row icon={artwork[mode]} title={addressLabel || addressCaption} theme={theme} disabled={busy}
          onPress={() => onChooseFulfillment(mode)} />
      </View>
      {online && delivery && addressReady && currentQuote === undefined && !busy ? (
        <BasketLoader label="Рассчитываем доставку…" color={color} dark={dark} compact />
      ) : null}
      {delivery && selected && currentQuote === null ? (
        <Pressable accessibilityRole="button" onPress={() => {setQuote(null); retryQuote(value => value + 1);}}>
          <Text style={styles.error}>Не удалось рассчитать доставку. Повторить</Text>
        </Pressable>
      ) : null}
      {delivery && currentQuote && currentQuote.status !== 'ok' ? <Text style={styles.error}>
        {currentQuote.status === 'below_minimum' && currentQuote.min_order != null
          ? 'Минимальная сумма — ' + money(currentQuote.min_order) : 'Доставка по этому адресу недоступна'}
      </Text> : null}
      <View style={styles.section}>
        <Text style={[styles.sectionLabel, {color: theme.secondary}]}>{timeTitle}</Text>
        {schedule.asap || firstSlot ? <Row icon={artwork.clock}
          title={pickedTime ? `${schedule.days.find(day => day.date === pickedTime.slice(0, 10))?.label ?? ''}, ${pickedTime.slice(11, 16)}`
            : `Побыстрее ≈ ${schedule.estimate ?? '—'}`}
          caption={pickedTime ? (delivery ? 'Изменить время доставки' : 'Изменить время получения')
            : (delivery ? 'Доставка' : 'Приготовим') + ' за ' + schedule.lead + ' мин'}
          onPress={() => setPicker('time')} disabled={busy} theme={theme} />
          : <Text style={[styles.rowTitle, {color: theme.secondary}]}>Нет доступного времени</Text>}
      </View>
      <View style={styles.section}>
        <Text style={[styles.sectionLabel, {color: theme.secondary}]}>Способ оплаты</Text>
        <Row icon={activePayment === 'cash' ? artwork.cash : artwork.card}
          title={activePayment ? paymentLabel(activePayment) : 'Выбрать способ оплаты'} caption="Изменить способ оплаты"
          onPress={() => setPicker('payment')} disabled={busy} theme={theme} />
      </View>
      <View style={styles.section}>
        <Text style={[styles.sectionLabel, {color: theme.secondary}]}>Комментарий к заказу</Text>
        {editComment ? (
          <TextInput accessibilityLabel="Комментарий к заказу" placeholder="Например: без лука" maxLength={500}
            placeholderTextColor={theme.secondary} style={[styles.comment, {color: theme.ink, backgroundColor: theme.field}]}
            autoFocus multiline value={comment} onChangeText={value => change(() => setComment(value))} onBlur={() => setEditComment(false)} />
        ) : <Row icon={artwork.comment} title={comment || 'Добавить комментарий'} caption={comment ? undefined : 'Например: без лука'}
          arrow="none" onPress={() => setEditComment(true)} disabled={busy} theme={theme} />}
      </View>
      {basket.maxStars > 0 ? <View style={[styles.row, {backgroundColor: theme.field}]}>
        <Text style={[styles.rowTitle, styles.rowCopy, {color: theme.ink}]}>★ Списать {basket.maxStars} бонусов</Text>
        <Switch value={spendStars} disabled={busy} onValueChange={value => change(() => setSpendStars(value))}
          accessibilityLabel="Списать бонусы" trackColor={{true: color}} />
      </View> : null}
      <View style={[styles.composition, expanded && {backgroundColor: theme.field}]}>
        <Row icon={artwork.cart} title="Состав заказа" caption={goods} arrow={expanded ? 'up' : 'down'}
          onPress={() => setExpanded(value => !value)} expanded={expanded} theme={theme} />
        {expanded ? (
          <View style={styles.compositionBody}>
            {lines ? lines.map(item => {
              const uri = mediaUrl(item.image_url, apiUrl);
              return <View style={styles.line} key={item.key}>
                <View style={[styles.photo, {backgroundColor: theme.white}]}>
                  {uri ? <Image source={{uri}} style={styles.photo} resizeMode="contain" /> : null}
                </View>
                <View style={styles.rowCopy}>
                  <Text style={[styles.optionText, {color: theme.ink}]}>{item.name}</Text>
                  {item.modifiers?.map((modifier, index) => <Text key={modifier.id ?? index} style={[styles.caption, {color: theme.secondary}]}>
                    + {modifier.name}{modifier.quantity > 1 ? ' × ' + modifier.quantity : ''}
                  </Text>)}
                </View>
                <View>
                  {item.quantity > 1 ? <Text style={[styles.caption, {color: theme.secondary, textAlign: 'right'}]}>{item.quantity} ×</Text> : null}
                  <Text style={[styles.optionText, {color: theme.ink}]}>{item.gift ? 'Бесплатно' : item.stars
                    ? '★ ' + (item.stars_price ?? 0) * item.quantity : money(item.total_price)}</Text>
                </View>
              </View>;
            }) : draft.lines.map(line => (
              <View style={styles.amountLine} key={line.id}>
                <Text style={[styles.rowTitle, {color: theme.ink}]}>{line.name} × {line.quantity}</Text>
                <Text style={[styles.rowTitle, {color: theme.ink}]}>{money(line.quantity * line.price)}</Text>
              </View>
            ))}
            <View style={[styles.promo, {borderTopColor: theme.border}]}>{promoControls}</View>
          </View>
        ) : null}
      </View>
      <View style={styles.amounts}>
        {amount('Товары', money((preview?.cart ?? pricedCart)?.subtotal_amount ?? cartTotal))}
        {(preview?.cart ?? pricedCart)?.discount_amount ? amount('Скидка', '−' + money((preview?.cart ?? pricedCart)!.discount_amount)) : null}
        {stars > 0 ? amount('Списано бонусов', '−' + money(stars * 100)) : null}
        {delivery && fee != null ? <Pressable accessibilityRole="button" onPress={() => onChooseFulfillment('delivery')} disabled={busy}>
          {amount('Доставка', fee === 0 ? 'Бесплатно' : money(fee))}
        </Pressable> : null}
        {amount(preliminary && !preview ? 'Предварительная сумма' : 'К оплате', money(total), true)}
      </View>
      {busy ? <BasketLoader label="Проверяем и оформляем заказ…" color={color} dark={dark} compact /> : null}
      <Action label={busy ? 'Оформляем…' : 'Оформить заказ'} color={color} disabled={cannotSubmit} showCheck={!busy}
        onPress={() => {if (options) void basket.submit(options, total);}} />
      <Text style={[styles.consent, {color: theme.secondary}]}>
        Оформляя заказ, вы принимаете условия{' '}
        <Text accessibilityRole="link" style={styles.link} onPress={() => setPicker('offer')}>публичной оферты</Text>
        {' '}и подтверждаете{' '}
        <Text accessibilityRole="link" style={styles.link} onPress={() => setPicker('consent')}>согласие на обработку персональных данных</Text>
      </Text>
      {picker === 'time' ? <TimeSheet delivery={delivery} schedule={schedule} value={pickedTime} theme={theme} color={color}
        onConfirm={value => {change(() => setTime(value)); setPicker(null);}} onClose={() => setPicker(null)} /> : null}
      {picker === 'payment' ? (
        <CheckoutSheet title="Способ оплаты" theme={theme} onClose={() => setPicker(null)}>
          {paymentConfig.methods.length ? paymentConfig.methods.map(method => (
            <Option key={method} label={paymentLabel(method)} selected={activePayment === method} color={color} theme={theme} onPress={() => {
              change(() => {setPayment(method); setSavedMethod(null); setSaveMethod(false);});
              if (method !== 'online' || !paymentConfig.allowSaved) setPicker(null);
            }} />
          )) : <Action label="Обновить список" color={color} onPress={() => void basket.refreshPayment().catch(() => undefined)} />}
          {activePayment === 'online' && paymentConfig.allowSaved ? (
            <>
              {paymentConfig.saved.map(method => <Option key={method.id} label={method.title} selected={savedMethod === method.id}
                color={color} theme={theme} onPress={() => {change(() => {setSavedMethod(method.id); setSaveMethod(false);}); setPicker(null);}} />)}
              <View style={styles.amountLine}>
                <Text style={[styles.rowTitle, styles.rowCopy, {color: theme.ink}]}>Сохранить новый способ оплаты</Text>
                <Switch value={saveMethod} onValueChange={value => change(() => {setSaveMethod(value); setSavedMethod(null);})} />
              </View>
              <Action label="Готово" color={color} onPress={() => setPicker(null)} />
            </>
          ) : null}
        </CheckoutSheet>
      ) : null}
      {picker === 'offer' || picker === 'consent'
        ? <TermsSheet api={api} kind={picker} theme={theme} onClose={() => setPicker(null)} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: {flex: 1},
  body: {padding: 16, paddingTop: 22, paddingBottom: 28, gap: 20},
  headline: {fontSize: 20, fontWeight: '800', flexShrink: 1},
  section: {gap: 6},
  sectionLabel: {fontSize: 12, fontWeight: '600'},
  row: {minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 11, borderRadius: 16},
  rowCopy: {flex: 1, minWidth: 0, gap: 2},
  rowTitle: {fontSize: 14, lineHeight: 20, fontWeight: '500'},
  caption: {fontSize: 12, lineHeight: 16},
  icon: {width: 22, height: 22, marginHorizontal: 5, resizeMode: 'contain'},
  chevron: {width: 9, height: 9, borderTopWidth: 2, borderRightWidth: 2, marginHorizontal: 8},
  addressCard: {padding: 6, borderRadius: 16, gap: 6},
  segments: {flexDirection: 'row', gap: 4, padding: 4, borderRadius: 13},
  segment: {flex: 1, minHeight: 36, paddingHorizontal: 4, paddingVertical: 4, justifyContent: 'center', alignItems: 'center', borderRadius: 10},
  segmentText: {fontSize: 13, fontWeight: '600', textAlign: 'center'},
  comment: {minHeight: 72, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12, textAlignVertical: 'top', fontSize: 16},
  composition: {borderRadius: 16, overflow: 'hidden'},
  compositionBody: {paddingHorizontal: 16, paddingVertical: 14, gap: 12},
  line: {flexDirection: 'row', alignItems: 'center', gap: 10},
  photo: {width: 48, height: 48, borderRadius: 12, overflow: 'hidden'},
  promo: {paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth},
  amountLine: {flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'space-between'},
  amounts: {gap: 8},
  strong: {fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums']},
  action: {minHeight: 48, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8,
    borderRadius: 24, paddingHorizontal: 14, paddingVertical: 10},
  actionText: {color: '#FFFFFF', fontSize: 15, fontWeight: '700'},
  disabled: {opacity: 0.46},
  consent: {fontSize: 12, lineHeight: 17, textAlign: 'center'},
  link: {textDecorationLine: 'underline'},
  error: {color: '#B91C1C', fontSize: 14, lineHeight: 19},
  scrim: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.42)'},
  sheet: {maxHeight: '90%', borderTopLeftRadius: 24, borderTopRightRadius: 24},
  sheetBody: {padding: 16, gap: 12},
  sheetHeader: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8},
  close: {width: 40, height: 38, alignItems: 'center', justifyContent: 'center'},
  closeText: {fontSize: 26},
  option: {borderWidth: 2, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 13, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'space-between', gap: 8},
  optionText: {fontSize: 14, fontWeight: '600'},
  wrap: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  dayChip: {borderWidth: 1, borderRadius: 11, paddingHorizontal: 10, minHeight: 40, justifyContent: 'center'},
  timeCard: {borderRadius: 16, paddingHorizontal: 18, paddingVertical: 12, gap: 3},
  timeBig: {fontSize: 42, fontWeight: '600', fontVariant: ['tabular-nums'], padding: 0},
});
