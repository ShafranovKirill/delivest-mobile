import React, {useEffect, useState} from 'react';
import {Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import type {Branch} from './storefront';
import {mediaUrl, money} from './storefront';
import type {useFulfillment} from './useFulfillment';
import type {useStageFiveCart} from './useStageFiveCart';
import type {Cart, Payment} from './stageFiveCart';

type Props = {
  basket: ReturnType<typeof useStageFiveCart>;
  branch: Branch | null | undefined;
  fulfillment: ReturnType<typeof useFulfillment>;
  color: string;
  dark: boolean;
  onChooseFulfillment: () => void;
  promoTarget: {code: string} | null;
  apiUrl: string;
  onContinueShopping: () => void;
};

const names: Record<Payment, string> = {
  cash: 'Наличными', card_offline: 'Картой при получении', online: 'Онлайн',
};
const receiving = {delivery: 'Доставка', pickup: 'Самовывоз', dine_in: 'В кафе'};

function cashAmount(raw: string): number | null {
  const clean = raw.trim().replace(',', '.');
  if (!clean || !/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return null;
  const amount = Math.round(Number(clean) * 100);
  return amount > 0 ? amount : null;
}

export function StageFiveCartPanel({basket, branch, fulfillment, color, dark, onChooseFulfillment, promoTarget, apiUrl, onContinueShopping}: Props) {
  const [checkoutStep, setCheckoutStep] = useState(false);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [promo, setPromo] = useState(promoTarget?.code ?? '');
  useEffect(() => {
    if (promoTarget) setPromo(promoTarget.code);
  }, [promoTarget]);
  const [cash, setCash] = useState('');
  const [spendStars, setSpendStars] = useState(false);
  const [savedMethod, setSavedMethod] = useState<string | null>(null);
  const [saveMethod, setSaveMethod] = useState(false);
  const [gifts, setGifts] = useState<Record<string, string[]>>({});
  const {draft, pending, preview, busy, error, paymentConfig} = basket;
  const notices = [...new Set([...(draft.repeatNotices ?? []), ...(preview?.changes ?? draft.notices ?? [])])];
  const theme = dark
    ? {text: '#FAF6F5', muted: '#C6B9B8', surface: '#292224', border: '#6A585B'}
    : {text: '#262022', muted: '#6D6061', surface: '#FBF5F5', border: '#DED0D1'};
  const selected = fulfillment.confirmed?.branchId === branch?.id ? fulfillment.confirmed : null;
  const validPayment = payment != null && paymentConfig.methods.includes(payment);
  const pickedPayment = validPayment ? payment : paymentConfig.methods[0];
  const options = pickedPayment ? {
    payment: pickedPayment, spendStars, cashGiven: pickedPayment === 'cash' ? cashAmount(cash) : null,
    savedMethod: pickedPayment === 'online' && paymentConfig.allowSaved ? savedMethod : null,
    saveMethod: pickedPayment === 'online' && paymentConfig.allowSaved && saveMethod,
  } : null;
  const invalidCash = pickedPayment === 'cash' && cash.trim() !== '' && cashAmount(cash) == null;
  const stopped = draft.cart?.items.some(item => !item.gift && (item.stopped || item.unavailable)) ?? false;
  const serverItems = new Map((draft.cart?.items ?? []).filter(item => !item.gift).map(item => [
    `${item.product_id}|${item.stars ? 'stars' : 'regular'}|${(item.modifiers ?? []).filter(modifier => modifier.id).map(modifier => `${modifier.id}:${modifier.quantity}`).sort().join(',')}`, item,
  ]));

  useEffect(() => {
    void basket.refresh();
  // Refresh once when the panel opens or the selected branch changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branch?.id, basket.ready]);

  function updateOptions(fn: () => void) {
    basket.clearPreview();
    fn();
  }

  function button(label: string, press: () => void, options?: {primary?: boolean; disabled?: boolean; selected?: boolean}) {
    const filled = options?.primary || options?.selected;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{disabled: options?.disabled ?? false, selected: options?.selected}}
        disabled={options?.disabled}
        style={[
          styles.control, {borderColor: filled ? color : theme.border, backgroundColor: filled ? color : theme.surface},
          options?.disabled && styles.disabled,
        ]}
        onPress={press}
      >
        <Text style={{color: filled ? '#fff' : theme.text, fontWeight: '600'}}>{label}</Text>
      </Pressable>
    );
  }

  function totalLine(label: string, value: string, final = false) {
    const font = final ? styles.final : styles.text;
    return (
      <View style={styles.between}>
        <Text style={[font, {color: theme.text}]}>{label}</Text>
        <Text style={[font, {color: theme.text}]}>{value}</Text>
      </View>
    );
  }

  function promotionLabel(promotion: NonNullable<Cart['promotions']>[number]) {
    const name = promotion.name ?? promotion.title ?? 'Акция';
    return promotion.discount && promotion.discount > 0 ? `${name} · −${money(promotion.discount)}` : name;
  }

  return (
    <View style={styles.screen}>
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.screen} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={[styles.title, {color: theme.text}]}>{checkoutStep || preview ? 'Оформление заказа' : 'Корзина'}</Text>
      {!checkoutStep && !preview && draft.lines.length > 0 ? <Text style={{color: theme.text, fontSize: 18, fontWeight: '800'}}>
        {basket.quantity} {basket.quantity % 10 === 1 && basket.quantity % 100 !== 11 ? 'товар' :
          basket.quantity % 10 >= 2 && basket.quantity % 10 <= 4 && (basket.quantity % 100 < 12 || basket.quantity % 100 > 14) ? 'товара' : 'товаров'} на сумму {money(draft.cart?.total_amount ?? draft.lines.reduce((sum, line) => sum + line.price * line.quantity, 0))}
      </Text> : null}
      {pending ? (
        <View style={[styles.card, {backgroundColor: theme.surface, borderColor: theme.border}]}>
          <Text style={[styles.heading, {color: theme.text}]}>Восстановление заказа</Text>
          <Text style={{color: theme.muted}}>Вернёмся к сохранённому оформлению с теми же данными.</Text>
          {button('Восстановить заказ', () => void basket.retry(), {primary: true, disabled: busy})}
        </View>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={{color: theme.text}}>{error}</Text> : null}
      {preview ? (
        <View style={[styles.card, {backgroundColor: theme.surface, borderColor: theme.border}]}>
          <Text accessibilityRole="header" style={[styles.heading, {color: theme.text}]}>Подтвердите заказ</Text>
          <Text style={{color: theme.muted}}>
            {selected ? receiving[selected.mode] : ''}{selected?.address ? ' · ' + selected.address.label : ''}
            {selected?.time ? ' · ' + selected.time.slice(11, 16) : ' · Как можно скорее'}
          </Text>
          {notices.map((notice, index) => (
            <Text key={index} style={{color: theme.text}}>{notice}</Text>
          ))}
          {preview.cart.promotions?.map(promotion => (
            <Text key={promotion.promotion_id} style={{color: theme.text}}>{promotionLabel(promotion)}</Text>
          ))}
          {totalLine('Товары со скидками', money(preview.cart.total_amount))}
          {selected?.mode === 'delivery' ? totalLine('Доставка', money(preview.delivery)) : null}
          {preview.stars > 0 ? totalLine('Списание бонусов', '−' + money(preview.stars * 100)) : null}
          {totalLine('К оплате', money(preview.total), true)}
          <Text style={{color: theme.muted}}>{pickedPayment ? names[pickedPayment] : ''}</Text>
          {button(busy ? 'Оформляем…' : 'Оформить заказ', () => {
            if (options) void basket.submit(options);
          }, {primary: true, disabled: busy || !!pending || !options})}
          {button('Вернуться в корзину', () => { basket.clearPreview(); setCheckoutStep(false); }, {disabled: busy || !!pending})}
        </View>
      ) : pending ? null : checkoutStep ? (
        <>
          {button('← В корзину', () => setCheckoutStep(false))}
          {draft.lines.length ? <>
            <View style={[styles.card, {backgroundColor: theme.surface, borderColor: theme.border}]}>
              <Text style={[styles.heading, {color: theme.text}]}>Получение</Text>
              {selected ? <Text style={{color: theme.text}}>{receiving[selected.mode]} · {selected.address?.label ?? branch?.name}</Text> : null}
              {button(selected ? 'Изменить получение и время' : 'Выбрать получение и время', onChooseFulfillment, {disabled: busy})}
            </View>
            <View style={[styles.card, {backgroundColor: theme.surface, borderColor: theme.border}]}>
              <Text style={[styles.heading, {color: theme.text}]}>Оплата</Text>
              {paymentConfig.methods.length ? paymentConfig.methods.map(method => (
                <React.Fragment key={method}>{button(names[method], () => updateOptions(() => setPayment(method)),
                  {selected: pickedPayment === method, disabled: busy})}</React.Fragment>
              )) : button('Обновить способы оплаты', () => { void basket.refreshPayment().catch(() => undefined); }, {disabled: busy})}
              {pickedPayment === 'cash' ? <TextInput keyboardType="decimal-pad" maxLength={10} value={cash}
                onChangeText={value => updateOptions(() => setCash(value))} placeholder="Подготовить сдачу с суммы"
                placeholderTextColor={theme.muted} accessibilityLabel="Сумма для сдачи" editable={!busy}
                style={[styles.field, {color: theme.text, borderColor: theme.border}]} /> : null}
              {invalidCash ? <Text accessibilityRole="alert" style={{color: theme.text}}>Укажите сумму в рублях.</Text> : null}
              {pickedPayment === 'online' && paymentConfig.allowSaved ? <>
                {button('Новый способ оплаты', () => updateOptions(() => setSavedMethod(null)), {selected: savedMethod == null, disabled: busy})}
                {paymentConfig.saved.map(method => <View key={method.id} style={styles.row}>
                  {button(method.title, () => updateOptions(() => { setSavedMethod(method.id); setSaveMethod(false); }),
                    {selected: savedMethod === method.id, disabled: busy})}
                  {button('Удалить', () => { updateOptions(() => { if (savedMethod === method.id) setSavedMethod(null); });
                    void basket.removeSaved(method.id); }, {disabled: busy})}
                </View>)}
                {!savedMethod ? button('Сохранить новый способ оплаты', () => updateOptions(() => setSaveMethod(value => !value)),
                  {selected: saveMethod, disabled: busy}) : null}
              </> : null}
            </View>
            {basket.maxStars > 0 ? button((spendStars ? '✓ ' : '') + 'Списать бонусы · ' + money(basket.maxStars * 100),
              () => updateOptions(() => setSpendStars(value => !value)), {selected: spendStars, disabled: busy}) : null}
            {draft.cart ? totalLine('Товары со скидками', money(draft.cart.total_amount), true) : null}
            {button('Проверить заказ', () => { if (options) void basket.prepare(options); },
              {primary: true, disabled: !selected || busy || invalidCash || !options || stopped})}
          </> : null}
        </>
      ) : (
        <>
          {draft.lines.length ? draft.lines.map(line => (
            <View key={line.id} style={[styles.itemCard, {backgroundColor: dark ? '#2D2D30' : '#F9FAFB'}]}>
              <View style={styles.itemTop}>
                <View style={styles.photo}>
                  {mediaUrl(serverItems.get(line.id)?.image_url ?? line.image_url, apiUrl) ?
                    <Image source={{uri: mediaUrl(serverItems.get(line.id)?.image_url ?? line.image_url, apiUrl)}} style={styles.photoImage} resizeMode="contain" /> :
                    <Text accessibilityLabel="Изображение товара недоступно" style={{color: theme.muted, fontSize: 28}}>◇</Text>}
                </View>
                <View style={styles.itemDetails}>
                  <View style={styles.between}>
                    <Text style={[styles.itemName, {color: theme.text}]}>{line.name}</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Убрать ${line.name}`} disabled={busy}
                      onPress={() => void basket.setQuantity(line, 0)} style={styles.remove}><Text style={{color: theme.muted, fontSize: 20}}>×</Text></Pressable>
                  </View>
                  {line.modifierNames.length ? <Text style={{color: theme.muted, fontSize: 12}}>{line.modifierNames.map(name => `+ ${name}`).join(', ')}</Text> : null}
                  {serverItems.get(line.id)?.stopped || serverItems.get(line.id)?.unavailable ?
                    <Text style={styles.unavailable}>{serverItems.get(line.id)?.unavailable ? 'Недоступно' : 'Закончилось'}</Text> : null}
                </View>
              </View>
              <View style={[styles.itemBottom, {borderColor: theme.border}]}>
                <View style={styles.row}>
                  <Text style={[styles.itemPrice, {color: theme.text}]}>{line.stars ? `★ ${(serverItems.get(line.id)?.stars_price ?? 0) * line.quantity}` : money(serverItems.get(line.id)?.quantity === line.quantity ? serverItems.get(line.id)!.total_price : line.price * line.quantity)}</Text>
                  {serverItems.get(line.id)?.quantity === line.quantity && (serverItems.get(line.id)?.base_total ?? 0) > (serverItems.get(line.id)?.total_price ?? 0) ?
                    <Text style={{color: theme.muted, textDecorationLine: 'line-through'}}>{money(serverItems.get(line.id)!.base_total!)}</Text> : null}
                </View>
                {!serverItems.get(line.id)?.stopped && !serverItems.get(line.id)?.unavailable ? <View style={[styles.quantity, {backgroundColor: dark ? '#3A3032' : '#FFFFFF'}]}>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Уменьшить ${line.name}`} disabled={busy}
                    onPress={() => void basket.setQuantity(line, line.quantity - 1)} style={styles.quantityButton}><Text style={{color: theme.text}}>−</Text></Pressable>
                  <Text style={{color: theme.text, fontWeight: '700', minWidth: 24, textAlign: 'center'}}>{line.quantity}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Увеличить ${line.name}`} disabled={busy || line.quantity >= 99}
                    onPress={() => void basket.setQuantity(line, line.quantity + 1)} style={styles.quantityButton}><Text style={{color: theme.text}}>+</Text></Pressable>
                </View> : null}
              </View>
            </View>
          )) : (
            <View style={styles.empty}><Text style={{fontSize: 32, color: theme.muted}}>◯</Text>
              <Text style={[styles.heading, {color: theme.text}]}>{basket.ready ? 'Корзина пока пуста' : 'Загружаем корзину…'}</Text>
              {basket.ready ? <><Text style={{color: theme.muted}}>Добавьте блюда из меню</Text>{button('Вернуться в меню', onContinueShopping, {primary: true})}</> : null}
            </View>
          )}
          {(draft.cart?.items ?? []).filter(item => item.gift).map(item => (
            <View key={item.key} style={[styles.itemCard, {backgroundColor: dark ? '#23352C' : '#F0FDF4'}]}>
              <Text style={{color: theme.text, fontWeight: '600'}}>{item.name}</Text>
              <Text style={{color: '#16803D'}}>Подарок · {item.quantity}</Text>
            </View>
          ))}
          {notices.length ? (
            <View style={[styles.card, {backgroundColor: theme.surface, borderColor: theme.border}]}>
              <Text style={[styles.heading, {color: theme.text}]}>Изменения в корзине</Text>
              {notices.map((notice, index) => <Text key={index} style={{color: theme.text}}>{notice}</Text>)}
            </View>
          ) : null}
          {error ? button('Обновить корзину', () => void basket.refresh(), {disabled: busy || !basket.ready}) : null}
          {draft.lines.length ? (
            <>
              <View style={styles.promoSection}>
                <View style={styles.promoRow}><TextInput
                  accessibilityLabel="Промокод" placeholder="Промокод" placeholderTextColor={theme.muted}
                  value={promo} onChangeText={setPromo} autoCapitalize="characters" maxLength={32}
                  editable={!busy} style={[styles.field, styles.promoField, {color: theme.text, borderColor: theme.border}]}
                />
                {button('Применить', () => void basket.applyPromo(promo), {disabled: busy || !promo.trim()})}</View>
                {draft.cart?.promo_code ? (
                  <View style={styles.row}>
                    <Text style={{color: theme.text}}>{draft.cart.promo_code.code}</Text>
                    {button('Убрать промокод', () => void basket.removePromo(), {disabled: busy})}
                  </View>
                ) : null}
                {draft.cart?.promotions?.map(promotion => {
                  const choice = promotion.gift_choice;
                  const selection = gifts[promotion.promotion_id] ?? choice?.selected ?? [];
                  return (
                    <View key={promotion.promotion_id} style={styles.stack}>
                      <Text style={{color: theme.text}}>{promotionLabel(promotion)}</Text>
                      {choice?.available && choice.required > 0 ? (
                        <>
                          <Text style={{color: theme.muted}}>Выберите подарки · {selection.length} из {choice.required}</Text>
                          {choice.options.map(gift => (
                            <React.Fragment key={gift.product_id}>
                              {button(gift.name, () => {
                                const next = selection.includes(gift.product_id)
                                  ? selection.filter(id => id !== gift.product_id)
                                  : selection.length >= choice.required ? selection : [...selection, gift.product_id];
                                setGifts(current => ({...current, [promotion.promotion_id]: next}));
                              }, {selected: selection.includes(gift.product_id), disabled: busy})}
                            </React.Fragment>
                          ))}
                          {button('Подтвердить подарки', () => void basket.chooseGifts(promotion.promotion_id, selection),
                            {disabled: busy || selection.length !== choice.required})}
                        </>
                      ) : null}
                    </View>
                  );
                })}
              </View>
              <View style={[styles.totals, {borderColor: theme.border}]}>
                {totalLine('Товары', `${basket.quantity} шт.`)}
                {draft.cart?.discount_amount ? <>
                  {totalLine('Без скидки', money(draft.cart.subtotal_amount))}
                  {totalLine('Скидка', `−${money(draft.cart.discount_amount)}`)}
                </> : null}
                {totalLine('Итого', money(draft.cart?.total_amount ?? draft.lines.reduce((sum, line) => sum + line.price * line.quantity, 0)), true)}
              </View>
            </>
          ) : null}
        </>
      )}
    </ScrollView>
    {!pending && !preview && !checkoutStep && draft.lines.length > 0 ? <View style={[styles.footer, {backgroundColor: dark ? '#211B1D' : '#FFFFFF'}]}>
      {stopped ? <Text style={{color: '#DC2626', textAlign: 'center'}}>Уберите недоступные товары</Text> : null}
      <Pressable accessibilityRole="button" accessibilityLabel="К оформлению заказа" disabled={busy || stopped}
        onPress={() => setCheckoutStep(true)} style={[styles.checkoutButton, {backgroundColor: color}, (busy || stopped) && styles.disabled]}>
        <Text style={{color: '#FFFFFF', fontSize: 16, fontWeight: '600'}}>К оформлению заказа</Text>
        <Text style={{color: '#FFFFFF', fontSize: 18}}>→</Text>
      </Pressable>
    </View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1},
  content: {padding: 20, gap: 12, paddingBottom: 28},
  title: {fontSize: 26, fontWeight: '700'},
  heading: {fontSize: 17, fontWeight: '700'},
  text: {fontSize: 15},
  final: {fontSize: 19, fontWeight: '700'},
  card: {borderWidth: 1, borderRadius: 16, padding: 14, gap: 10},
  control: {minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: 1},
  disabled: {opacity: 0.46},
  field: {minHeight: 47, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12},
  stack: {gap: 8},
  row: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8},
  between: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8},
  itemCard: {borderRadius: 24, padding: 12, gap: 12},
  itemTop: {flexDirection: 'row', gap: 12},
  itemDetails: {flex: 1, gap: 4},
  itemName: {fontSize: 14, fontWeight: '600', flexShrink: 1},
  photo: {width: 72, height: 72, borderRadius: 16, overflow: 'hidden', backgroundColor: '#F9FAFB', alignItems: 'center', justifyContent: 'center'},
  photoImage: {width: 72, height: 72},
  remove: {width: 32, height: 32, alignItems: 'center', justifyContent: 'center'},
  itemBottom: {borderTopWidth: 1, paddingTop: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8},
  itemPrice: {fontSize: 16, fontWeight: '700'},
  unavailable: {alignSelf: 'flex-start', color: '#DC2626', backgroundColor: '#FEF2F2', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 16, fontSize: 12, fontWeight: '600'},
  quantity: {flexDirection: 'row', alignItems: 'center', borderRadius: 20, padding: 2},
  quantityButton: {width: 28, height: 28, alignItems: 'center', justifyContent: 'center'},
  empty: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 56},
  totals: {borderTopWidth: 1, paddingTop: 16, gap: 8},
  promoSection: {gap: 8},
  promoRow: {flexDirection: 'row', alignItems: 'center', gap: 8},
  promoField: {flex: 1, minWidth: 0},
  footer: {paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16, gap: 8},
  checkoutButton: {minHeight: 48, borderRadius: 16, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
});
