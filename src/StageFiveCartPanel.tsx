import React, {useEffect, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import type {Branch} from './storefront';
import {money} from './storefront';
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

export function StageFiveCartPanel({basket, branch, fulfillment, color, dark, onChooseFulfillment, promoTarget}: Props) {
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
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.screen} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={[styles.title, {color: theme.text}]}>Корзина</Text>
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
          {button('Вернуться в корзину', basket.clearPreview, {disabled: busy || !!pending})}
        </View>
      ) : pending ? null : (
        <>
          {draft.lines.length ? draft.lines.map(line => (
            <View key={line.id} style={[styles.card, {backgroundColor: theme.surface, borderColor: theme.border}]}>
              <Text style={[styles.heading, {color: theme.text}]}>{line.name}</Text>
              {line.modifierNames.length ? <Text style={{color: theme.muted}}>{line.modifierNames.join(', ')}</Text> : null}
              <View style={styles.between}>
                <Text style={{color: theme.text}}>{line.stars ? 'За бонусы' : money(line.price * line.quantity)}</Text>
                <View style={styles.row}>
                  {button('−', () => void basket.setQuantity(line, line.quantity - 1), {disabled: busy})}
                  <Text style={{color: theme.text}}>{line.quantity}</Text>
                  {button('+', () => void basket.setQuantity(line, line.quantity + 1), {disabled: busy || line.quantity >= 99})}
                  {button('Убрать', () => void basket.setQuantity(line, 0), {disabled: busy})}
                </View>
              </View>
            </View>
          )) : (
            <Text style={[styles.heading, {color: theme.text}]}>{basket.ready ? 'Корзина пока пуста' : 'Загружаем корзину…'}</Text>
          )}
          {(draft.cart?.items ?? []).filter(item => item.gift).map(item => (
            <View key={item.key} style={styles.between}>
              <Text style={{color: theme.text}}>{item.name} · подарок × {item.quantity}</Text>
              <Text style={{color: theme.muted}}>0 ₽</Text>
            </View>
          ))}
          {notices.length ? (
            <View style={[styles.card, {backgroundColor: theme.surface, borderColor: theme.border}]}>
              <Text style={[styles.heading, {color: theme.text}]}>Изменения в корзине</Text>
              {notices.map((notice, index) => <Text key={index} style={{color: theme.text}}>{notice}</Text>)}
            </View>
          ) : null}
          {button('Обновить корзину', () => void basket.refresh(), {disabled: busy || !basket.ready})}
          {draft.lines.length ? (
            <>
              <View style={[styles.card, {backgroundColor: theme.surface, borderColor: theme.border}]}>
                <Text style={[styles.heading, {color: theme.text}]}>Акции и бонусы</Text>
                <TextInput
                  accessibilityLabel="Промокод" placeholder="Промокод" placeholderTextColor={theme.muted}
                  value={promo} onChangeText={setPromo} autoCapitalize="characters" maxLength={32}
                  editable={!busy} style={[styles.field, {color: theme.text, borderColor: theme.border}]}
                />
                {button('Применить промокод', () => void basket.applyPromo(promo), {disabled: busy || !promo.trim()})}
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
                {basket.maxStars > 0 ? button(
                  (spendStars ? '✓ ' : '') + 'Списать бонусы · ' + money(basket.maxStars * 100),
                  () => updateOptions(() => setSpendStars(value => !value)), {selected: spendStars, disabled: busy},
                ) : null}
              </View>

              <View style={[styles.card, {backgroundColor: theme.surface, borderColor: theme.border}]}>
                <Text style={[styles.heading, {color: theme.text}]}>Получение</Text>
                {selected ? <Text style={{color: theme.text}}>{receiving[selected.mode]} · {selected.address?.label ?? branch?.name}</Text> : null}
                {button(selected ? 'Изменить получение и время' : 'Выбрать получение и время', onChooseFulfillment, {disabled: busy})}
              </View>

              <View style={[styles.card, {backgroundColor: theme.surface, borderColor: theme.border}]}>
                <Text style={[styles.heading, {color: theme.text}]}>Оплата</Text>
                {paymentConfig.methods.length ? paymentConfig.methods.map(method => (
                  <React.Fragment key={method}>
                    {button(names[method], () => updateOptions(() => setPayment(method)),
                      {selected: pickedPayment === method, disabled: busy})}
                  </React.Fragment>
                )) : button('Обновить способы оплаты', () => { void basket.refreshPayment().catch(() => undefined); }, {disabled: busy})}
                {pickedPayment === 'cash' ? <TextInput
                  keyboardType="decimal-pad" maxLength={10} value={cash} onChangeText={value => updateOptions(() => setCash(value))}
                  placeholder="Подготовить сдачу с суммы" placeholderTextColor={theme.muted}
                  accessibilityLabel="Сумма для сдачи" editable={!busy}
                  style={[styles.field, {color: theme.text, borderColor: theme.border}]}
                /> : null}
                {invalidCash ? <Text accessibilityRole="alert" style={{color: theme.text}}>Укажите сумму в рублях.</Text> : null}
                {pickedPayment === 'online' && paymentConfig.allowSaved ? (
                  <>
                    {button('Новый способ оплаты', () => updateOptions(() => setSavedMethod(null)), {selected: savedMethod == null, disabled: busy})}
                    {paymentConfig.saved.map(method => <View key={method.id} style={styles.row}>
                      {button(method.title, () => updateOptions(() => { setSavedMethod(method.id); setSaveMethod(false); }),
                        {selected: savedMethod === method.id, disabled: busy})}
                      {button('Удалить', () => {
                        updateOptions(() => { if (savedMethod === method.id) setSavedMethod(null); });
                        void basket.removeSaved(method.id);
                      }, {disabled: busy})}
                    </View>)}
                    {!savedMethod ? button('Сохранить новый способ оплаты', () => updateOptions(() => setSaveMethod(value => !value)),
                      {selected: saveMethod, disabled: busy}) : null}
                  </>
                ) : null}
              </View>
              {draft.cart ? totalLine('Товары со скидками', money(draft.cart.total_amount), true) : null}
              {button('Проверить заказ', () => { if (options) void basket.prepare(options); },
                {primary: true, disabled: !selected || busy || invalidCash || !options})}
            </>
          ) : null}
        </>
      )}
    </ScrollView>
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
});
