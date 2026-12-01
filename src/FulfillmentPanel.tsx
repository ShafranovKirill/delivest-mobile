import React, {useEffect, useMemo, useState} from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {DeliveryMap} from './DeliveryMap';
import type {useFulfillment} from './useFulfillment';
import {money, type Branch} from './storefront';
import {branchHoursToday} from './orderTime';
import {fulfillmentMethods, type Mode} from './fulfillment';

type Fulfillment = ReturnType<typeof useFulfillment>;
type Props = {
  branch: Branch | undefined;
  branches: Branch[];
  fulfillment: Fulfillment;
  color: string;
  dark: boolean;
  onClose: () => void;
};
type Details = {entrance: string; intercom: string; floor: string; apartment: string};
const emptyDetails = {entrance: '', intercom: '', floor: '', apartment: ''};

const methodLabels = {
  delivery: 'Доставка',
  pickup: 'Самовывоз',
  dine_in: 'В кафе',
} as const;

export function FulfillmentPanel({branch, branches, fulfillment, color, dark, onClose}: Props) {
  const {
    mode,
    methods,
    query,
    suggestions,
    address,
    savedAddresses,
    quote,
    time,
    schedule,
    busy,
    error,
    changes,
    mapAddress,
    requiresCoordinates,
    showCity,
    suggestionError,
    confirmed,
    confirming,
    setMode,
    setQuery,
    selectAddress,
    selectPoint,
    loadSaved,
    saveAddress,
    setTime,
    refresh,
    confirm,
    changeBranch,
  } = fulfillment;
  const styles = useMemo(() => createStyles(dark), [dark]);
  const [details, setDetails] = useState<Details>(emptyDetails);
  const [city, setCity] = useState('');
  const [house, setHouse] = useState('');
  const [mapOpen, setMapOpen] = useState(true);
  const [savedOpen, setSavedOpen] = useState(false);
  const [branchListOpen, setBranchListOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [day, chooseDay] = useState('');
  const [clock, setClock] = useState('');
  const [review, setReview] = useState(false);
  const delivery = mode === 'delivery';
  const addressPoint =
    address && address.latitude != null && address.longitude != null
      ? {latitude: address.latitude, longitude: address.longitude}
      : null;
  const info = branch?.branch_info;
  const branchPoint =
    info?.latitude != null && info?.longitude != null
      ? {latitude: info.latitude, longitude: info.longitude}
      : null;

  useEffect(() => {
    setDetails({
      entrance: address?.entrance ?? '',
      intercom: address?.intercom ?? '',
      floor: address?.floor ?? '',
      apartment: address?.apartment ?? '',
    });
    setSaved(false);
    if (address?.city) setCity(address.city);
    if (address?.house) setHouse(address.house);
  }, [address]);
  useEffect(() => {
    if (!time) return;
    chooseDay(time.slice(0, 10));
    setClock(time.slice(11, 16));
  }, [time]);

  const selectedDay = schedule.days.find((item) => item.date === day);
  const typedTime = day && /^\d{2}:\d{2}$/.test(clock) ? day + 'T' + clock + ':00' : null;
  const timeInvalid = day !== '' && (!typedTime || !schedule.isAvailable(typedTime));
  const deliveryDetails = {
    ...details,
    ...(showCity && city.trim() ? {city: city.trim()} : {}),
    ...(requiresCoordinates && !address?.house && house.trim() ? {house: house.trim()} : {}),
  };
  const displayClock = (minute: number) => new Date(minute * 60_000).toISOString().slice(11, 16);
  const finishDisabled =
    !methods.includes(mode) ||
    busy ||
    schedule.paused ||
    (!day && !schedule.asap) ||
    timeInvalid ||
    (delivery &&
      (!query.trim() ||
        (requiresCoordinates && (!addressPoint || !(address?.house || house.trim())))));

  function updateDetails(field: keyof Details, value: string) {
    setDetails((previous) => ({...previous, [field]: value}));
    setSaved(false);
  }

  function chooseMethod(value: keyof typeof methodLabels) {
    setReview(false);
    chooseDay('');
    setClock('');
    setMode(value);
  }

  async function submit() {
    if (typedTime && typedTime !== time) {
      setTime(typedTime);
      return;
    }
    const accepted = await confirm(delivery ? deliveryDetails : undefined);
    if (accepted) setReview(true);
  }

  return (
    <Modal
      visible
      animationType="slide"
      onRequestClose={() => {
        if (!confirming) onClose();
      }}
    >
      <SafeAreaView style={styles.screen}>
        <KeyboardAvoidingView style={styles.screen} behavior="height">
          <View style={styles.header}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Закрыть выбор получения"
              style={styles.close}
              disabled={confirming}
              onPress={onClose}
            >
              <Text style={styles.closeText}>×</Text>
            </Pressable>
            <View style={styles.tabs}>
              {methods.map((value: Mode) => {
                const label = methodLabels[value];
                const active = value === mode;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="tab"
                    accessibilityState={{selected: active}}
                    disabled={review || confirming}
                    onPress={() => chooseMethod(value)}
                    style={[styles.tab, active && {backgroundColor: color}]}
                  >
                    <Text style={[styles.actionText, active && styles.onAccent]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <ScrollView
            style={styles.screen}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
          >
            {review ? (
              <View style={styles.summary}>
                <Text accessibilityRole="header" style={styles.sectionTitle}>
                  Условия подтверждены
                </Text>
                <Text style={styles.optionTitle}>
                  {methodLabels[mode]} · {branch?.name}
                </Text>
                {confirmed?.address ? (
                  <Text style={styles.hint}>{confirmed.address.label}</Text>
                ) : null}
                <Text style={styles.hint}>
                  {confirmed?.time ? confirmed.time.slice(11, 16) : 'Как можно скорее'}
                </Text>
              </View>
            ) : (
              <>
                {!methods.length ? (
                  <Text style={styles.warning}>Получение заказов в этом филиале недоступно</Text>
                ) : null}
                {delivery ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{expanded: branchListOpen}}
                      onPress={() => setBranchListOpen((previous) => !previous)}
                      style={styles.option}
                    >
                      <Text style={styles.optionTitle}>Филиал доставки</Text>
                      <Text style={styles.hint}>{branch?.name ?? 'Выберите филиал'} ▾</Text>
                    </Pressable>
                    {branchListOpen
                      ? branches
                          .filter(
                            (item) =>
                              item.is_active !== false &&
                              fulfillmentMethods(item).includes('delivery'),
                          )
                          .map((item) => (
                            <Pressable
                              key={item.id}
                              accessibilityRole="button"
                              accessibilityState={{selected: item.id === branch?.id}}
                              style={[
                                styles.option,
                                item.id === branch?.id && {borderColor: color},
                              ]}
                              onPress={() => {
                                chooseDay('');
                                setClock('');
                                setBranchListOpen(false);
                                void changeBranch(item.id);
                              }}
                            >
                              <Text style={styles.optionTitle}>{item.name}</Text>
                              {item.branch_info?.address ? (
                                <Text style={styles.hint}>{item.branch_info.address}</Text>
                              ) : null}
                            </Pressable>
                          ))
                      : null}
                    {mapAddress ? (
                      <View>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityState={{expanded: mapOpen}}
                          style={styles.action}
                          onPress={() => setMapOpen((previous) => !previous)}
                        >
                          <Text style={[styles.actionText, {color}]}>
                            {mapOpen ? 'Свернуть карту' : 'Выбрать адрес на карте'}
                          </Text>
                        </Pressable>
                        {mapOpen ? (
                          <DeliveryMap
                            point={addressPoint}
                            initialPoint={branchPoint}
                            onSelect={(point) => void selectPoint(point.latitude, point.longitude)}
                            color={color}
                          />
                        ) : null}
                      </View>
                    ) : null}
                    <Text accessibilityRole="header" style={styles.sectionTitle}>
                      Адрес доставки
                    </Text>
                    {showCity ? (
                      <TextInput
                        accessibilityLabel="Город"
                        placeholder="Город"
                        placeholderTextColor={styles.hint.color}
                        style={styles.field}
                        value={city}
                        onChangeText={setCity}
                      />
                    ) : null}
                    <TextInput
                      accessibilityLabel="Улица, дом"
                      placeholder="Улица, дом"
                      placeholderTextColor={styles.hint.color}
                      style={styles.field}
                      value={query}
                      autoCorrect={false}
                      onChangeText={(value) => {
                        setMapOpen(false);
                        setQuery(value);
                      }}
                    />
                    {suggestionError ? <Text style={styles.hint}>{suggestionError}</Text> : null}
                    {requiresCoordinates && addressPoint && !address?.house ? (
                      <TextInput
                        accessibilityLabel="Номер дома"
                        placeholder="Номер дома"
                        placeholderTextColor={styles.hint.color}
                        style={styles.field}
                        value={house}
                        onChangeText={setHouse}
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
                        onPress={() => void selectAddress(item)}
                      >
                        <Text style={styles.optionTitle}>{item.label}</Text>
                      </Pressable>
                    ))}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{expanded: savedOpen}}
                      style={styles.action}
                      onPress={() => {
                        if (!savedOpen) void loadSaved();
                        setSavedOpen(!savedOpen);
                      }}
                    >
                      <Text style={[styles.actionText, {color}]}>Сохранённые адреса</Text>
                    </Pressable>
                    {savedOpen ? (
                      <View style={styles.stack}>
                        {!savedAddresses.length && !busy ? (
                          <Text style={styles.hint}>Сохранённых адресов пока нет</Text>
                        ) : null}
                        {savedAddresses.map((item, index) => (
                          <Pressable
                            key={item.id ?? item.label + index}
                            accessibilityRole="button"
                            style={styles.option}
                            onPress={() => {
                              void selectAddress(item);
                              setSavedOpen(false);
                            }}
                          >
                            <Text style={styles.optionTitle}>{item.label}</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                    <View style={styles.detailGrid}>
                      {(
                        [
                          ['entrance', 'Подъезд'],
                          ['intercom', 'Код двери'],
                          ['floor', 'Этаж'],
                          ['apartment', 'Квартира'],
                        ] as const
                      ).map(([field, label]) => (
                        <TextInput
                          key={field}
                          accessibilityLabel={label}
                          placeholder={label}
                          placeholderTextColor={styles.hint.color}
                          style={[styles.field, styles.detailField]}
                          value={details[field]}
                          onChangeText={(value) => updateDetails(field, value)}
                        />
                      ))}
                    </View>
                    {address && !address.id && !saved ? (
                      <Pressable
                        accessibilityRole="button"
                        style={styles.action}
                        disabled={busy}
                        onPress={async () => {
                          if (await saveAddress(deliveryDetails)) setSaved(true);
                        }}
                      >
                        <Text style={[styles.actionText, {color}]}>Сохранить адрес</Text>
                      </Pressable>
                    ) : null}
                    {saved ? <Text style={styles.hint}>Адрес сохранён</Text> : null}
                    {quote ? (
                      <View style={styles.summary}>
                        <Text style={styles.sectionTitle}>Условия доставки</Text>
                        <Text style={styles.optionTitle}>{branch?.name ?? 'Филиал не выбран'}</Text>
                        {quote.status === 'outside_zones' ? (
                          <Text style={styles.warning}>Этот адрес вне зоны доставки</Text>
                        ) : null}
                        {quote.status === 'below_minimum' ? (
                          <Text style={styles.hint}>Сумма корзины ниже минимальной</Text>
                        ) : null}
                        {quote.zone_name ? (
                          <Text style={styles.hint}>Зона: {quote.zone_name}</Text>
                        ) : null}
                        {quote.price != null ? (
                          <Text style={styles.hint}>
                            Доставка: {quote.price ? money(quote.price) : 'бесплатно'}
                          </Text>
                        ) : null}
                        {quote.min_order != null ? (
                          <Text style={styles.hint}>
                            Минимальная сумма: {money(quote.min_order)}
                          </Text>
                        ) : null}
                        {quote.free_from != null ? (
                          <Text style={styles.hint}>Бесплатно от {money(quote.free_from)}</Text>
                        ) : null}
                        {quote.minutes != null ? (
                          <Text style={styles.hint}>Срок доставки: {quote.minutes} мин</Text>
                        ) : null}
                      </View>
                    ) : null}
                  </>
                ) : (
                  <>
                    <Text accessibilityRole="header" style={styles.sectionTitle}>
                      Выберите филиал
                    </Text>
                    {branches
                      .filter(
                        (item) =>
                          item.is_active !== false && fulfillmentMethods(item).includes(mode),
                      )
                      .map((item) => {
                        const hours = branchHoursToday(item.branch_info);
                        return (
                          <Pressable
                            key={item.id}
                            accessibilityRole="button"
                            accessibilityState={{selected: item.id === branch?.id}}
                            style={[styles.option, item.id === branch?.id && {borderColor: color}]}
                            onPress={() => {
                              chooseDay('');
                              setClock('');
                              void changeBranch(item.id);
                            }}
                          >
                            <Text style={styles.optionTitle}>{item.name}</Text>
                            {item.branch_info?.address ? (
                              <Text style={styles.hint}>{item.branch_info.address}</Text>
                            ) : null}
                            {hours ? (
                              <Text style={styles.hint}>
                                {hours.enabled
                                  ? 'Сегодня ' +
                                    (hours.open ?? '00:00').slice(0, 5) +
                                    '–' +
                                    (hours.close ?? '24:00').slice(0, 5)
                                  : 'Сегодня закрыто'}
                              </Text>
                            ) : null}
                          </Pressable>
                        );
                      })}
                  </>
                )}
                <Text accessibilityRole="header" style={styles.sectionTitle}>
                  Время получения
                </Text>
                {info?.timezone ? <Text style={styles.hint}>Местное время филиала</Text> : null}
                {schedule.paused ? (
                  <Text style={styles.warning}>
                    {schedule.maintenance
                      ? 'Ведутся технические работы'
                      : 'Приём заказов временно приостановлен'}
                  </Text>
                ) : (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{selected: !day, disabled: !schedule.asap}}
                      disabled={!schedule.asap}
                      style={[
                        styles.option,
                        !day && schedule.asap && {borderColor: color},
                        !schedule.asap && styles.disabled,
                      ]}
                      onPress={() => {
                        chooseDay('');
                        setClock('');
                        setTime(null);
                      }}
                    >
                      <Text style={styles.optionTitle}>Как можно скорее</Text>
                      {schedule.estimate && schedule.asap ? (
                        <Text style={styles.hint}>Примерно в {schedule.estimate}</Text>
                      ) : null}
                    </Pressable>
                    <View style={styles.dayRow}>
                      {schedule.days.map((item) => (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityState={{selected: day === item.date}}
                          key={item.date}
                          style={[styles.day, day === item.date && {borderColor: color}]}
                          onPress={() => {
                            chooseDay(item.date);
                            setClock('');
                          }}
                        >
                          <Text style={styles.actionText}>{item.label}</Text>
                        </Pressable>
                      ))}
                    </View>
                    {selectedDay ? (
                      <>
                        <Text style={styles.hint}>
                          {selectedDay.ranges
                            .map(
                              (range) =>
                                displayClock(range.start) + '–' + displayClock(range.end - 1),
                            )
                            .join(' · ') || 'Нет доступного времени'}
                        </Text>
                        <ScrollView
                          horizontal
                          keyboardShouldPersistTaps="handled"
                          contentContainerStyle={styles.timeRow}
                        >
                          {selectedDay.slots.slice(0, 3).map((slot) => (
                            <Pressable
                              key={slot.value}
                              accessibilityRole="button"
                              accessibilityState={{selected: slot.value === time}}
                              onPress={() => {
                                setClock(slot.label);
                                setTime(slot.value);
                              }}
                              style={[styles.day, slot.value === time && {borderColor: color}]}
                            >
                              <Text style={styles.actionText}>{slot.label}</Text>
                            </Pressable>
                          ))}
                        </ScrollView>
                        <TextInput
                          style={styles.field}
                          accessibilityLabel="Время получения"
                          placeholder="ЧЧ:ММ"
                          placeholderTextColor={styles.hint.color}
                          maxLength={5}
                          value={clock}
                          onChangeText={(value) => {
                            setClock(value);
                            const next = day + 'T' + value + ':00';
                            if (/^\d{2}:\d{2}$/.test(value) && schedule.isAvailable(next))
                              setTime(next);
                          }}
                        />
                        {timeInvalid && clock.length >= 5 ? (
                          <Text style={styles.warning}>
                            Выберите время из доступных интервалов.
                          </Text>
                        ) : null}
                      </>
                    ) : null}
                    {!schedule.asap && schedule.days.every((item) => !item.ranges.length) ? (
                      <Text style={styles.hint}>Нет доступного времени</Text>
                    ) : null}
                  </>
                )}
                {error ? (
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
              </>
            )}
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
            <Pressable
              accessibilityRole="button"
              accessibilityState={{disabled: !review && finishDisabled, busy}}
              disabled={!review && finishDisabled}
              style={[
                styles.confirm,
                {backgroundColor: color},
                !review && finishDisabled && styles.disabled,
              ]}
              onPress={() => (review ? onClose() : void submit())}
            >
              <Text style={[styles.actionText, styles.onAccent]}>
                {review
                  ? 'Готово'
                  : busy
                    ? 'Проверяем условия…'
                    : delivery
                      ? 'Подтвердить адрес'
                      : 'Подтвердить получение'}
              </Text>
            </Pressable>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

function createStyles(dark: boolean) {
  const surface = dark ? '#181518' : '#FFFFFF';
  const panel = dark ? '#2B2629' : '#F3F4F6';
  const border = dark ? '#473B40' : '#E0E2E5';
  const text = dark ? '#F4EDF0' : '#192132';
  return StyleSheet.create({
    screen: {flex: 1, backgroundColor: surface},
    header: {flexDirection: 'row', alignItems: 'center', gap: 12, margin: 12},
    tabs: {backgroundColor: panel, borderRadius: 28, padding: 4, flexDirection: 'row', flex: 1},
    tab: {minHeight: 40, flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 24},
    close: {
      width: 44,
      height: 44,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeText: {fontSize: 24, color: text},
    content: {padding: 20, paddingTop: 4, paddingBottom: 28, gap: 11},
    sectionTitle: {fontSize: 17, fontWeight: '700', color: text, marginTop: 5},
    action: {minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start'},
    actionText: {fontSize: 15, fontWeight: '700', color: text},
    onAccent: {color: '#FFFFFF'},
    hint: {fontSize: 14, color: dark ? '#C9BBBF' : '#64748B'},
    field: {
      minHeight: 48,
      borderRadius: 24,
      color: text,
      backgroundColor: panel,
      borderWidth: 1,
      borderColor: border,
      paddingHorizontal: 15,
      fontSize: 16,
    },
    detailGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      rowGap: 10,
    },
    detailField: {width: '48%'},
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
    stack: {gap: 8},
    timeRow: {gap: 6},
    dayRow: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
    day: {
      borderWidth: 1,
      borderColor: border,
      borderRadius: 20,
      minHeight: 44,
      paddingHorizontal: 12,
      justifyContent: 'center',
    },
    summary: {borderRadius: 16, padding: 13, backgroundColor: panel, gap: 5},
    warning: {color: dark ? '#FFBCC4' : '#A82735', fontSize: 15},
    confirm: {
      minHeight: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
      marginTop: 5,
    },
    disabled: {opacity: 0.53},
  });
}
