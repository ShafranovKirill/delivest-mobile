import {BasketLoader} from './BasketLoader';
import {draftTotals} from './stageFiveCart';
import React, {useCallback, useEffect, useState} from 'react';
import {Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import type {Branch, Category, Product} from './storefront';
import {mediaUrl, money} from './storefront';
import {getQuote} from './fulfillment';
import type {useFulfillment} from './useFulfillment';
import type {useStageFiveCart} from './useStageFiveCart';
import {cartQuantityLabel, promoErrorMessage, type Cart, type DraftLine} from './stageFiveCart';
import type {ApiRequest} from './diagnosticsApi';
import {CheckoutForm, CheckoutSheet} from './CheckoutForm';
import {getRunningPromotions} from './profile';
import {useProfileResource} from './ProfileLayout';

type Props = {
  basket: ReturnType<typeof useStageFiveCart>;
  branch: Branch | null | undefined;
  fulfillment: ReturnType<typeof useFulfillment>;
  color: string;
  dark: boolean;
  api: ApiRequest;
  checkoutOpen: boolean;
  onCheckout: () => void;
  canEditLine: (line: DraftLine) => boolean;
  onEditLine: (line: DraftLine) => void;
  onChooseFulfillment: (mode?: 'pickup' | 'delivery') => void;
  onOrderInteraction: () => void;
  promoTarget: {code: string} | null;
  apiUrl: string;
  onContinueShopping: () => void;
  categories: Category[];
  onOpenRecommendation: (product: Product) => void;
  onAddRecommendation: (product: Product) => void;
};

export function StageFiveCartPanel({api, basket, branch, fulfillment, color, dark, onChooseFulfillment,
  onOrderInteraction, checkoutOpen, onCheckout, canEditLine, onEditLine, promoTarget, apiUrl, onContinueShopping,
  categories, onOpenRecommendation, onAddRecommendation}: Props) {
  const [checkoutStarted, setCheckoutStarted] = useState(false);
  const [promo, setPromo] = useState(promoTarget?.code ?? '');
  const [promoOpen, setPromoOpen] = useState(false);
  const [promoError, setPromoError] = useState('');
  useEffect(() => {
    if (promoTarget) setPromo(promoTarget.code);
  }, [promoTarget]);
  const [gifts, setGifts] = useState<Record<string, string[]>>({});
  const {draft, pending, busy, error} = basket;
  const showingCheckout = checkoutOpen && !pending;
  const notices = [...new Set([...(draft.repeatNotices ?? []), ...(draft.notices ?? [])])];
  const theme = dark
    ? {text: '#FAF6F5', muted: '#C6B9B8', surface: '#292224', border: '#6A585B'}
    : {text: '#262022', muted: '#6D6061', surface: '#FBF5F5', border: '#DED0D1'};
  const divider = dark ? '#4B4B50' : '#E5E7EB';
  const neutralSurface = dark ? '#303036' : '#F3F4F6';
  const sheetBackground = dark ? '#211B1D' : '#FFFFFF';
  const quantityBackground = dark ? '#3A3032' : '#F3F4F6';
  const stopped = draft.cart?.items.some(item => !item.gift && (item.stopped || item.unavailable)) ?? false;
  const {cart: pricedCart, total: cartTotal, preliminary} = draftTotals(draft);
  const giftItems = (pricedCart?.items ?? []).filter(item => item.gift);
  const inCart = new Set(draft.lines.map(line => line.productId));
  const availableByCategory = categories.map(category => (
    category.products.filter(product => !product.stopped && product.is_active !== false && !inCart.has(product.id))
  ));
  const recommendationCandidates = [...availableByCategory.flatMap(products => products.slice(0, 1)), ...availableByCategory.flat()];
  const recommendations = [...new Map(recommendationCandidates.map(product => [product.id, product])).values()].slice(0, 4);
  const serverItems = new Map((draft.cart?.items ?? []).filter(item => !item.gift).map(item => [
    `${item.product_id}|${item.stars ? 'stars' : 'regular'}|${(item.modifiers ?? []).filter(modifier => modifier.id).map(modifier => `${modifier.id}:${modifier.quantity}`).sort().join(',')}`, item,
  ]));
  const choice = fulfillment.confirmed;
  const quoteAddress = basket.online && !preliminary && !pending && !showingCheckout && draft.lines.length > 0 && choice?.mode === 'delivery' ? choice.address : null;
  const quoteBranch = choice?.branchId;
  const {requiresCoordinates} = fulfillment;
  const loadDelivery = useCallback(async () => {
    if (!quoteAddress || !quoteBranch) return null;
    const quote = await getQuote(api, quoteBranch, quoteAddress, cartTotal, requiresCoordinates);
    return {address: quoteAddress, branchId: quoteBranch, subtotal: cartTotal, quote};
  }, [api, quoteBranch, quoteAddress, cartTotal, requiresCoordinates]);
  const {data: delivery} = useProfileResource(loadDelivery);
  const quote = delivery && delivery.address === quoteAddress && delivery.branchId === quoteBranch && delivery.subtotal === cartTotal
    ? delivery.quote : null;
  const deliveryFee = quote?.status === 'ok' || quote?.status === 'below_minimum' ? quote.price : null;
  const checkoutTotal = money(cartTotal + (preliminary ? 0 : deliveryFee ?? 0));
  const deliveryLabel = preliminary ? 'Уточним при пересчёте' : choice?.mode === 'pickup' ? 'Бесплатно' : deliveryFee != null ? money(deliveryFee)
    : quoteAddress ? 'Уточним при оформлении' : 'После выбора адреса';

  useEffect(() => {
    void basket.refresh();
  // Refresh once when the panel opens or the selected branch changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branch?.id, basket.ready]);

  function orderInteraction(action: () => void) {
    action();
    onOrderInteraction();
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

  function detailLine(label: string, value: string) {
    return (
      <View style={styles.between}>
        <Text style={[styles.text, {color: theme.text}]}>{label}</Text>
        <Text style={[styles.detailValue, {color: theme.text}]}>{value}</Text>
      </View>
    );
  }

  function promotionLabel(promotion: NonNullable<Cart['promotions']>[number]) {
    const name = promotion.name ?? promotion.title ?? 'Акция';
    return promotion.discount && promotion.discount > 0 ? `${name} · −${money(promotion.discount)}` : name;
  }

  async function submitPromo(remove = false) {
    if (busy || (!remove && !promo.trim())) return;
    setPromoError('');
    let failureCode: string | undefined;
    const success = await basket.changePromo(remove ? null : promo, code => {failureCode = code;});
    if (success) {
      if (remove) setPromo('');
      setPromoOpen(false);
      onOrderInteraction();
    } else {
      setPromoError(promoErrorMessage(remove, failureCode));
    }
  }

  const activePromo = draft.cart?.promo_code?.code;
  const promoControls = (
    <Pressable accessibilityRole="button" disabled={busy} onPress={() => {
      setPromoError('');
      setPromo(activePromo ?? promoTarget?.code ?? '');
      setPromoOpen(true);
    }} style={[styles.promoTrigger, {backgroundColor: neutralSurface}, busy && styles.disabled]}>
      <Text style={[styles.promoLabel, {color: theme.text}]}>{activePromo ? `Промокод · ${activePromo}` : 'Ввести промокод'}</Text>
    </Pressable>
  );

  return (
    <View style={[styles.screen, {backgroundColor: dark ? '#181518' : '#E5E7EB'}]}>
    <View style={[styles.cartSheet, {backgroundColor: sheetBackground}, showingCheckout && styles.hidden]}>
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.screen} contentContainerStyle={styles.content}>
      {pending ? (
        <>
          <Text accessibilityRole="header" style={[styles.title, {color: theme.text}]}>Оформление заказа</Text>
          <View style={[styles.card, {backgroundColor: theme.surface, borderColor: theme.border}]}>
            <Text style={[styles.heading, {color: theme.text}]}>Восстановление заказа</Text>
            <Text style={{color: theme.muted}}>Вернёмся к сохранённому оформлению с теми же данными.</Text>
            {button('Восстановить заказ', () => void basket.retry(), {primary: true, disabled: busy || !basket.online})}
            {!basket.online ? <Text style={{color: theme.muted}}>Подключитесь к сети, чтобы восстановить заказ.</Text> : null}
          </View>
        </>
      ) : null}
      {busy ? <BasketLoader label={pending ? 'Восстанавливаем заказ…' : 'Обновляем корзину…'} color={color} dark={dark} compact /> : null}
      {error ? <Text accessibilityRole="alert" style={{color: theme.text}}>{error}</Text> : null}
      {!pending ? (
        <>
          {draft.lines.length ? draft.lines.map((line, index) => {
            const serverItem = serverItems.get(line.id);
            const unavailable = serverItem?.stopped || serverItem?.unavailable;
            const imageUrl = mediaUrl(serverItem?.image_url ?? line.image_url, apiUrl);
            const matchingItem = pricedCart && serverItem?.quantity === line.quantity ? serverItem : undefined;
            const total = matchingItem?.total_price ?? line.price * line.quantity;
            const previousTotal = matchingItem?.base_total;
            const cannotIncrease = busy || unavailable || line.quantity >= 99;
            const editable = !unavailable && canEditLine(line);
            return (
              <React.Fragment key={line.id}>
                {index > 0 && <View style={[styles.itemDivider, {backgroundColor: divider}]} />}
                <View style={styles.itemRow}>
                  <View style={styles.photo}>
                    {imageUrl && <Image source={{uri: imageUrl}} style={styles.photoImage} resizeMode="contain" />}
                  </View>
                  <View style={styles.itemDetails}>
                    <Text style={[styles.itemName, {color: theme.text}]}>{line.name}</Text>
                    {line.modifierNames.length ? <Text style={{color: theme.muted, fontSize: 12}}>{line.modifierNames.map(name => `+ ${name}`).join(', ')}</Text> : null}
                    {unavailable ? <Text style={styles.unavailable}>{serverItem?.unavailable ? 'Недоступно' : 'Закончилось'}</Text> : null}
                    {editable ? (
                      <Pressable accessibilityRole="button" accessibilityLabel={`Изменить ${line.name}`}
                        disabled={busy} onPress={() => onEditLine(line)} hitSlop={4} style={styles.editItem}>
                        <Text style={[styles.editLabel, {color}]}>Изменить</Text>
                      </Pressable>
                    ) : null}
                    <View style={[styles.itemBottom, !editable && styles.itemBottomAtEnd]}>
                      <View style={[styles.quantity, {backgroundColor: quantityBackground}]}>
                        <Pressable accessibilityRole="button" accessibilityLabel={`${unavailable || line.quantity === 1 ? 'Убрать' : 'Уменьшить'} ${line.name}`}
                          disabled={busy} onPress={() => orderInteraction(() => void basket.setQuantity(line, unavailable ? 0 : line.quantity - 1))}
                          style={styles.quantityButton}>
                          <View style={[styles.quantityStroke, {backgroundColor: theme.text}]} />
                        </Pressable>
                        <Text style={[styles.quantityValue, {color: theme.text}]}>{line.quantity}</Text>
                        <Pressable accessibilityRole="button" accessibilityLabel={`Увеличить ${line.name}`} disabled={cannotIncrease}
                          onPress={() => orderInteraction(() => void basket.setQuantity(line, line.quantity + 1))}
                          style={[styles.quantityButton, cannotIncrease && styles.disabled]}>
                          <View style={[styles.quantityStroke, {backgroundColor: theme.text}]} />
                          <View style={[styles.quantityStroke, styles.quantityPlus, {backgroundColor: theme.text}]} />
                        </Pressable>
                      </View>
                      <View style={styles.prices}>
                        {previousTotal != null && previousTotal > total ?
                          <Text style={[styles.previousPrice, {color: theme.muted}]}>{money(previousTotal)}</Text> : null}
                        <Text style={[styles.itemPrice, {color: theme.text}]}>{line.stars ? `★ ${(serverItem?.stars_price ?? 0) * line.quantity}` : money(total)}</Text>
                      </View>
                    </View>
                  </View>
                </View>
              </React.Fragment>
            );
          }) : (
            <View style={styles.empty}><Text style={{fontSize: 32, color: theme.muted}}>◯</Text>
              <Text style={[styles.heading, {color: theme.text}]}>{basket.ready ? 'Корзина пока пуста' : 'Загружаем корзину…'}</Text>
              {basket.ready ? <><Text style={{color: theme.muted}}>Добавьте блюда из меню</Text>{button('Вернуться в меню', onContinueShopping, {primary: true})}</> : null}
            </View>
          )}
          {giftItems.map((item, index) => {
            const imageUrl = mediaUrl(item.image_url, apiUrl);
            return (
              <React.Fragment key={item.key}>
                {(draft.lines.length > 0 || index > 0) && <View style={[styles.itemDivider, {backgroundColor: divider}]} />}
                <View style={styles.itemRow}>
                  <View style={styles.photo}>
                    {imageUrl && <Image source={{uri: imageUrl}} style={styles.photoImage} resizeMode="contain" />}
                  </View>
                  <View style={styles.itemDetails}>
                    <Text style={[styles.itemName, {color: theme.text}]}>{item.name}</Text>
                    <Text style={{color: theme.muted}}>Подарок · {item.quantity}</Text>
                  </View>
                </View>
              </React.Fragment>
            );
          })}
          {notices.length ? (
            <View style={[styles.card, {backgroundColor: theme.surface, borderColor: theme.border}]}>
              <Text style={[styles.heading, {color: theme.text}]}>Изменения в корзине</Text>
              {notices.map((notice, index) => <Text key={index} style={{color: theme.text}}>{notice}</Text>)}
            </View>
          ) : null}
          {error ? button('Обновить корзину', () => void basket.refresh(), {disabled: busy || !basket.ready}) : null}
          {draft.lines.length ? (
            <>
              {recommendations.length > 0 && (
                <View style={styles.suggestions}>
                  <Text accessibilityRole="header" style={[styles.heading, {color: theme.text}]}>Всегда кстати</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.carousel}>
                    {recommendations.map(product => {
                      const image = mediaUrl(product.photo_variants?.find(variant => variant.width >= 256)?.url ?? product.photo_url, apiUrl);
                      return (
                        <View key={product.id} style={[styles.recommendation, {backgroundColor: neutralSurface, borderColor: divider}]}>
                          <Pressable accessibilityRole="button" onPress={() => onOpenRecommendation(product)} style={styles.recommendationDetails}>
                            {image && <Image source={{uri: image}} style={styles.recommendationPhoto} resizeMode="contain" />}
                            <Text numberOfLines={2} style={[styles.recommendationName, {color: theme.text}]}>{product.name}</Text>
                          </Pressable>
                          <Pressable accessibilityRole="button" accessibilityLabel={`Добавить ${product.name} за ${money(product.price)}`}
                            disabled={busy || !basket.ready} onPress={() => onAddRecommendation(product)}
                            style={[styles.recommendationPrice, {backgroundColor: color}, (busy || !basket.ready) && styles.disabled]}>
                            <Text style={styles.recommendationPriceText}>{money(product.price)}</Text>
                          </Pressable>
                        </View>
                      );
                    })}
                  </ScrollView>
                </View>
              )}
              {branch?.id && <CartOffers key={branch.id} api={api} branchId={branch.id} apiUrl={apiUrl}
                theme={{text: theme.text, muted: theme.muted, surface: neutralSurface, border: divider}} applied={draft.cart?.promotions} />}
              {draft.cart?.promotions?.length ? <View style={styles.promoSection}>
                <Text accessibilityRole="header" style={[styles.heading, {color: theme.text}]}>Акции в заказе</Text>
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
                          {button('Подтвердить подарки', () => orderInteraction(() => void basket.chooseGifts(promotion.promotion_id, selection)),
                            {disabled: busy || selection.length !== choice.required})}
                        </>
                      ) : null}
                    </View>
                  );
                })}
              </View> : null}
              {promoControls}
              <View style={styles.details}>
                <Text accessibilityRole="header" style={[styles.heading, {color: theme.text}]}>Детали</Text>
                {preliminary ? <Text style={{color: theme.text}}>Предварительная сумма. Скидки, бонусы и доставка уточняются при пересчёте.</Text> : null}
                {detailLine(cartQuantityLabel(basket.quantity), money(pricedCart?.subtotal_amount ?? cartTotal))}
                {pricedCart?.discount_amount ? detailLine('Скидка', `−${money(pricedCart.discount_amount)}`) : null}
                {detailLine(choice?.mode === 'pickup' ? 'Самовывоз' : 'Доставка', deliveryLabel)}
                {detailLine('Бонусы', pricedCart ? `+${pricedCart.points_earned ?? 0}` : 'Уточним при пересчёте')}
                {stopped ? <Text style={styles.checkoutWarning}>Уберите недоступные товары</Text> : null}
              </View>
            </>
          ) : null}
        </>
      ) : null}
    </ScrollView>
    {!pending && draft.lines.length > 0 ? <View style={[styles.footer, {borderTopColor: divider}]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Оформить заказ, ${checkoutTotal}`} disabled={busy || stopped}
        onPress={() => {setCheckoutStarted(true); onCheckout();}} style={[styles.checkoutButton, {backgroundColor: color}, (busy || stopped) && styles.disabled]}>
        <Text style={styles.checkoutLabel}>Оформить заказ</Text>
        <Text style={styles.checkoutTotal}>{checkoutTotal}</Text>
      </Pressable>
    </View> : null}
    </View>
    {checkoutStarted && !pending ? (
      <View style={[styles.cartSheet, !showingCheckout && styles.hidden]}>
        <CheckoutForm api={api} branch={branch} basket={basket} fulfillment={fulfillment} dark={dark} color={color}
          onChooseFulfillment={onChooseFulfillment} promoControls={promoControls} visible={showingCheckout} apiUrl={apiUrl} />
      </View>
    ) : null}
    {promoOpen && !pending && draft.lines.length > 0 ? (
      <CheckoutSheet title="Промокод" onClose={() => {if (!busy) setPromoOpen(false);}}
        theme={{white: sheetBackground, ink: theme.text}}>
        <TextInput accessibilityLabel="Промокод" placeholder="Введите промокод" placeholderTextColor={theme.muted}
          value={promo} onChangeText={value => {setPromo(value); setPromoError('');}} autoCapitalize="characters"
          autoCorrect={false} maxLength={32} editable={!busy} returnKeyType="done" onSubmitEditing={() => void submitPromo()}
          style={[styles.field, {color: theme.text, borderColor: divider, backgroundColor: neutralSurface}]} />
        {promoError ? <Text accessibilityLiveRegion="polite" style={styles.checkoutWarning}>{promoError}</Text> : null}
        {button('Применить', () => void submitPromo(), {primary: true, disabled: busy || !promo.trim()})}
        {activePromo ? button('Убрать промокод', () => void submitPromo(true), {disabled: busy}) : null}
      </CheckoutSheet>
    ) : null}
    </View>
  );
}

const demoOffers = [
  {id: 'pickup', name: 'Скидка на самовывоз', description: 'Скидка при выборе самовывоза.'},
  {id: 'gift', name: 'Подарок к заказу', description: 'Подарок при заказе от указанной суммы.'},
];

function CartOffers({api, branchId, apiUrl, theme, applied}: {
  api: ApiRequest; branchId: string; apiUrl: string; theme: {text: string; muted: string; surface: string; border: string};
  applied: Cart['promotions'];
}) {
  const load = useCallback(() => getRunningPromotions(api, branchId), [api, branchId]);
  const {data} = useProfileResource(load);
  const showExamples = data?.length === 0 && /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/?$/.test(apiUrl);
  const offers = showExamples ? demoOffers : data?.filter(offer => !applied?.some(item => item.promotion_id === offer.id));
  if (!offers?.length) return null;

  return (
    <View style={styles.suggestions}>
      <Text accessibilityRole="header" style={[styles.heading, {color: theme.text}]}>Акции</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.carousel}>
        {offers.map(offer => (
          <View key={offer.id} style={[styles.offer, {backgroundColor: theme.surface, borderColor: theme.border}]}>
            <Text style={[styles.offerTitle, {color: theme.text}]}>{offer.name}</Text>
            {offer.description ? <Text style={{color: theme.muted}}>{offer.description}</Text> : null}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1},
  hidden: {display: 'none'},
  cartSheet: {flex: 1, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden'},
  content: {padding: 20, gap: 12, paddingBottom: 28},
  title: {fontSize: 26, fontWeight: '700'},
  heading: {fontSize: 17, fontWeight: '700'},
  text: {fontSize: 15},
  detailValue: {fontSize: 15, fontWeight: '600', flexShrink: 1, textAlign: 'right', marginStart: 'auto'},
  card: {borderWidth: 1, borderRadius: 16, padding: 14, gap: 10},
  control: {minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: 1},
  disabled: {opacity: 0.46},
  field: {minHeight: 47, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12},
  stack: {gap: 8},
  between: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8},
  itemRow: {flexDirection: 'row', gap: 14},
  itemDivider: {height: StyleSheet.hairlineWidth, marginHorizontal: 8},
  itemDetails: {flex: 1, gap: 6},
  itemName: {fontSize: 16, fontWeight: '700', includeFontPadding: false},
  photo: {width: 88, height: 88, borderRadius: 16, overflow: 'hidden'},
  photoImage: {width: '100%', height: '100%'},
  itemBottom: {minHeight: 32, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8},
  itemBottomAtEnd: {marginTop: 'auto'},
  prices: {flexShrink: 1, alignItems: 'flex-end'},
  itemPrice: {fontSize: 19, fontWeight: '800'},
  previousPrice: {fontSize: 12, textDecorationLine: 'line-through'},
  unavailable: {alignSelf: 'flex-start', color: '#DC2626', backgroundColor: '#FEF2F2', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 16, fontSize: 12, fontWeight: '600'},
  editItem: {alignSelf: 'flex-start', marginBottom: 4},
  editLabel: {fontSize: 14, fontWeight: '700', includeFontPadding: false},
  quantity: {flexDirection: 'row', alignItems: 'center', borderRadius: 16},
  quantityButton: {width: 32, height: 32, alignItems: 'center', justifyContent: 'center'},
  quantityStroke: {width: 12, height: 2, borderRadius: 1},
  quantityPlus: {position: 'absolute', transform: [{rotate: '90deg'}]},
  quantityValue: {fontSize: 15, fontWeight: '700', minWidth: 32, textAlign: 'center'},
  suggestions: {gap: 8, marginTop: 16},
  carousel: {gap: 10},
  recommendation: {width: 126, padding: 8, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, gap: 6},
  recommendationDetails: {flex: 1, gap: 4},
  recommendationPhoto: {width: '100%', height: 82},
  recommendationName: {fontSize: 14, fontWeight: '700'},
  recommendationPrice: {minHeight: 36, borderRadius: 18, paddingHorizontal: 10,
    alignItems: 'center', justifyContent: 'center'},
  recommendationPriceText: {color: '#FFFFFF', fontSize: 14, fontWeight: '700', textAlign: 'center'},
  offer: {width: 236, minHeight: 94, borderRadius: 18, padding: 14, borderWidth: StyleSheet.hairlineWidth, gap: 6},
  offerTitle: {fontSize: 16, fontWeight: '700'},
  empty: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 56},
  details: {gap: 6},
  promoSection: {gap: 8},
  promoTrigger: {minHeight: 48, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 6,
    alignItems: 'center', justifyContent: 'center'},
  promoLabel: {fontSize: 18, fontWeight: '700', textAlign: 'center'},
  checkoutWarning: {color: '#DC2626', fontSize: 14},
  footer: {paddingHorizontal: 20, paddingTop: 10, paddingBottom: 16, borderTopWidth: StyleSheet.hairlineWidth},
  checkoutButton: {minHeight: 48, borderRadius: 16, paddingHorizontal: 20, paddingVertical: 8,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10},
  checkoutLabel: {color: '#FFFFFF', fontSize: 16, fontWeight: '600', flexShrink: 1},
  checkoutTotal: {color: '#FFFFFF', fontSize: 18, fontWeight: '700'},
});
