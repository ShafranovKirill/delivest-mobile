import React from 'react';
import {Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import type {BranchNotice} from './orderTime';
import {formatDeliveryAddress} from './fulfillment';
import type {FulfillmentChoice} from './useFulfillment';
import type {Order} from './stageFiveOrders';
import {money, type Branch} from './storefront';

type Theme = {color: string; dark: boolean};
const noticeTitles = {
  closed: 'Кафе закрыто',
  paused: 'Временно не принимаем заказы',
  cutoff: 'Приём заказов завершён',
};
const orderArtwork: Record<string, number> = {
  'awaiting-payment': require('./icons/storefront/awaiting-payment.png'),
  created: require('./icons/storefront/created.png'),
  accepted: require('./icons/storefront/accepted.png'),
  preparing: require('./icons/storefront/preparing.png'),
  ready: require('./icons/storefront/ready.png'),
  delivering: require('./icons/storefront/delivering.png'),
  completed: require('./icons/storefront/completed.png'),
  cancelled: require('./icons/storefront/cancelled.png'),
};
const orderLabels: Record<string, string> = {
  created: 'На проверке',
  accepted: 'Принят',
  preparing: 'Готовится',
  ready: 'Готов',
  delivering: 'В пути',
  completed: 'Завершён',
  cancelled: 'Отменён',
};
const orderRank: Record<string, number> = {
  created: 0, accepted: 1, preparing: 2, ready: 3, delivering: 4, completed: 5, cancelled: 5,
};
const fulfillmentLabels: Record<string, string> = {delivery: 'Доставка', pickup: 'Самовывоз', dine_in: 'В кафе'};

function colors({color, dark}: Theme) {
  return {
    text: dark ? '#F4EDF0' : '#17151B',
    muted: dark ? '#C9BBBF' : '#5F5966',
    accent: dark ? '#F2BEC9' : color,
    surface: dark ? '#292127' : '#FFFFFF',
  };
}

export function ClosedNotice({notice, theme}: {notice: BranchNotice; theme: Theme}) {
  const palette = colors(theme);
  return (
    <View style={[styles.block, styles.closedBlock]}>
      <View style={[styles.notice, styles.closed, {backgroundColor: palette.surface}]}>
        <View style={[StyleSheet.absoluteFill, {backgroundColor: palette.accent + '2E'}]} />
        <View pointerEvents="none" style={styles.closedArtwork}>
          <Image
            source={notice.state === 'paused' ? require('./icons/storefront/maintenance-cafe.png') : require('./icons/storefront/closed-cafe.png')}
            resizeMode="contain" style={[styles.fullArtwork, {tintColor: palette.accent}]} />
        </View>
        <View style={styles.closedText}>
          <Text accessibilityRole="header" style={[styles.closedTitle, {color: palette.accent}]}>{noticeTitles[notice.state]}</Text>
          {notice.description ? <Text style={[styles.noticeText, {color: palette.muted}]}>{notice.description}</Text> : null}
          {notice.reason ? <Text style={[styles.orderMeta, {color: palette.muted}]}>{notice.reason}</Text> : null}
        </View>
      </View>
    </View>
  );
}

export function FulfillmentNotice({choice, branch, theme, onPress}: {
  choice: FulfillmentChoice; branch: Branch; theme: Theme; onPress: () => void;
}) {
  const palette = colors(theme);
  const delivery = choice.mode === 'delivery';
  const selectedAddress = choice.address;
  const formattedAddress = formatDeliveryAddress(selectedAddress);
  const address = delivery
    ? [formattedAddress, selectedAddress?.comment].filter(Boolean).join(' · ')
    : branch.branch_info?.address || branch.name;
  return (
    <View style={styles.block}>
      <Pressable accessibilityRole="button" onPress={onPress}
        style={[styles.notice, styles.fulfillment, {backgroundColor: palette.surface}]}>
        <View style={[StyleSheet.absoluteFill, {backgroundColor: palette.accent + '33'}]} />
        <Image
          source={delivery ? require('./icons/storefront/fulfillment-delivery.png') : require('./icons/storefront/fulfillment-pickup.png')}
          resizeMode="contain" style={[styles.fulfillmentArtwork, {tintColor: palette.accent}]} />
        <Text style={[styles.change, {color: palette.accent}]}>Изменить</Text>
        <View style={styles.fulfillmentText}>
          <Text style={[styles.orderMeta, {color: palette.accent}]}>{fulfillmentLabels[choice.mode]}</Text>
          <Text style={[styles.address, {color: palette.text}]}>{address}</Text>
        </View>
      </Pressable>
    </View>
  );
}

function clock(value: string) {
  return new Date(value).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'});
}

export function ActiveOrderCards({orders, theme, onOpen}: {orders: Order[]; theme: Theme; onOpen: (id: string) => void}) {
  const {width} = useWindowDimensions();
  const palette = colors(theme);
  const multiple = orders.length > 1;
  const cardWidth = multiple ? Math.min(width * 0.82, 320) : width - 32;
  if (!orders.length) return null;
  return (
    <View style={styles.block}>
      <Text accessibilityRole="header" style={[styles.ordersTitle, {color: palette.text}]}>Активные заказы</Text>
      <ScrollView horizontal scrollEnabled={multiple} showsHorizontalScrollIndicator={false}
        snapToInterval={multiple ? cardWidth + 12 : undefined} contentContainerStyle={styles.orderRow}>
        {orders.map(order => {
          const status = order.awaiting_payment ? 'Ожидает оплаты' : orderLabels[order.status] ?? order.status;
          const artwork = orderArtwork[order.awaiting_payment ? 'awaiting-payment' : order.status] ?? orderArtwork.created;
          const steps = [0, 1, 2, order.fulfillment_type === 'delivery' ? 4 : 3];
          return (
            <Pressable key={order.id} accessibilityRole="button" onPress={() => onOpen(order.id)}
              style={[styles.notice, styles.orderCard, {width: cardWidth, backgroundColor: palette.surface}]}>
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <Image source={require('./icons/storefront/order-waves.png')} resizeMode="stretch"
                  style={[styles.fullArtwork, {tintColor: palette.accent}]} />
              </View>
              <Image source={artwork} resizeMode="contain" style={[styles.orderArtwork, {tintColor: palette.accent}]} />
              <Text style={[styles.orderNext, {color: palette.muted}]}>›</Text>
              <View style={styles.orderText}>
                <Text style={[styles.orderMeta, {color: palette.muted}]}>
                  Заказ №{order.short_number ?? order.number ?? order.id} · {fulfillmentLabels[order.fulfillment_type]}
                </Text>
                <Text style={[styles.orderTitle, {color: palette.text}]}>{status}</Text>
                <View style={styles.steps}>
                  {steps.map(step => <View key={step} style={[styles.step, {
                    backgroundColor: step <= (orderRank[order.status] ?? 0) ? palette.accent : palette.muted + '33',
                  }]} />)}
                </View>
                {order.cook_by ? <Text style={[styles.orderMeta, {color: palette.muted}]}>К {clock(order.cook_by)}</Text> : null}
                {order.fulfillment_type === 'delivery' && order.promised_delivery_at ?
                  <Text style={[styles.orderMeta, {color: palette.accent}]}>Вручение до {clock(order.promised_delivery_at)}</Text> : null}
                <Text style={[styles.address, {color: palette.text}]}>{money(order.total_amount)}</Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {paddingHorizontal: 16, paddingBottom: 16},
  closedBlock: {paddingTop: 4},
  notice: {borderRadius: 24, overflow: 'hidden'},
  closed: {minHeight: 128, padding: 16, justifyContent: 'center'},
  closedArtwork: {position: 'absolute', top: 0, bottom: 0, right: 12, width: '31%', justifyContent: 'center'},
  fullArtwork: {width: '100%', height: '100%'},
  closedText: {width: '70%', gap: 5},
  closedTitle: {fontSize: 20, fontWeight: '700'},
  noticeText: {fontSize: 15, lineHeight: 20},
  fulfillment: {minHeight: 112, padding: 16},
  fulfillmentText: {width: '65%', gap: 3},
  fulfillmentArtwork: {position: 'absolute', right: 8, bottom: 4, width: '34%', height: 66},
  change: {position: 'absolute', right: 16, top: 16, fontWeight: '700', fontSize: 13},
  address: {fontSize: 16, fontWeight: '600', lineHeight: 21},
  ordersTitle: {fontSize: 18, fontWeight: '800', marginBottom: 8},
  orderRow: {gap: 12, paddingBottom: 4},
  orderCard: {minHeight: 176, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 36},
  orderText: {width: '65%', gap: 7},
  orderMeta: {fontSize: 13, lineHeight: 17},
  orderTitle: {fontSize: 19, fontWeight: '800'},
  orderArtwork: {position: 'absolute', right: 9, bottom: 6, width: '31%', height: 96},
  orderNext: {position: 'absolute', top: 12, right: 16, fontSize: 24},
  steps: {flexDirection: 'row', gap: 4, marginVertical: 5},
  step: {height: 5, borderRadius: 3, flex: 1},
});
