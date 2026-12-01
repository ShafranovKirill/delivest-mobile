import React, {useEffect, useMemo, useRef, useState} from 'react';
import {AppState, Keyboard, Linking, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {device, diagnosticsApi, diagnosticStorage, DiagnosticsConfig, targetFromLink, restoreSession, saveSession, Session} from './diagnosticsApi';

type Branch = {id: string; name: string};
type Menu = {products: {id: string; name: string; is_stopped?: boolean}[]}[];
type Cart = {id: string; revision: string; total_amount: number; total_quantity: number};
type Order = {id: string; status: string};
type Confirmation = {confirmation_id: string; mode: string; call_number: string | null};
type Checkout = {
  owner: string;
  key: string;
  body: {
    branch_id: string;
    cart_id: string;
    cart_revision: string;
    expected_total: number;
    fulfillment_type: 'pickup';
    payment_method: 'cash';
  };
};

export function StageDiagnostics({config}: {config: DiagnosticsConfig}) {
  const api = useMemo(() => diagnosticsApi(config), [config]);
  const storage = useMemo(() => diagnosticStorage(config), [config]);
  const [session, setSession] = useState<Session | null>(null);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [branch, setBranch] = useState<Branch | null>(null);
  const [linkTarget, setLinkTarget] = useState<ReturnType<typeof targetFromLink>>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState('Ожидание подключения');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  useEffect(() => {
    let mounted = true;
    const showLink = (url: string) => {
      const target = targetFromLink(url, config.linkHost);
      if (mounted && target) {
        setLinkTarget(target);
      }
    };
    void Linking.getInitialURL().then(url => {
      if (url) {
        showLink(url);
      }
    });
    const subscription = Linking.addEventListener('url', ({url}) => showLink(url));
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [config.linkHost]);

  const syncPush = React.useCallback(async (current: Session, askPermission: boolean) => {
    if (askPermission && Platform.OS === 'android' && Number(Platform.Version) >= 33) {
      await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    }
    const token = await device.pushToken();
    if (!token) {
      return false;
    }
    await api({
      path: `/client/mobile/devices/${await device.installationId()}`,
      method: 'PUT',
      access: current.access_token,
      body: {push_token: token, allowed: await device.notificationsAllowed()},
    });
    return true;
  }, [api]);

  useEffect(() => {
    if (!session) {
      return;
    }
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        void syncPush(session, false).catch(() => undefined);
      }
    });
    return () => subscription.remove();
  }, [session, syncPush]);

  async function run(action: () => Promise<void>) {
    if (running.current) {
      return;
    }
    running.current = true;
    setBusy(true);
    Keyboard.dismiss();
    try {
      await action();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Операция недоступна');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function connect() {
    const data = await api<{android?: {app_id: string; device_sessions: boolean}}>({path: '/client/capabilities'});
    if (data.android?.app_id !== config.registryAppId || !data.android.device_sessions) {
      setStatus('Проверьте Android-регистрацию на сервере');
      return;
    }
    const restored = await restoreSession(api, storage.session);
    setSession(restored);
    setReady(true);
    setStatus(restored ? 'Сессия восстановлена' : 'Сервер подтвердил регистрацию Android');
  }

  async function startCall() {
    const {data} = await api<{data: Confirmation}>({
      path: '/client/auth/call', method: 'POST', body: {phone: '+7' + phone},
    });
    setConfirmation(data);
    setStatus(data.mode === 'flash' ? 'Введите четыре цифры входящего звонка' : 'Подтвердите звонок');
  }

  async function completeCall() {
    if (!confirmation) {
      return;
    }
    const id = confirmation.confirmation_id;
    if (confirmation.mode === 'flash' && code.length === 4) {
      await api({path: `/client/auth/call/${id}/confirm`, method: 'POST', body: {code}});
    }
    const {data} = await api<{data: Session | {status: 'pending'}}>({
      path: `/client/mobile/auth/call/${id}/complete`,
      method: 'POST',
      body: {installation_id: await device.installationId()},
    });
    if ('access_token' in data) {
      await saveSession(storage.session, data);
      setSession(data);
      setConfirmation(null);
      setCode('');
      setPhone('');
      setStatus('Вход подтверждён сервером');
    } else {
      setStatus('Сервер ожидает подтверждение звонка');
    }
  }

  async function selectBranch() {
    const {data} = await api<{data: Branch[]}>({path: '/client/branches', access: session?.access_token});
    const selected = data[0];
    setBranch(selected ?? null);
    setStatus(selected ? `Филиал: ${selected.name}` : 'Сервер не вернул филиалы');
  }

  async function checkout(discardResponse: boolean) {
    if (!session) {
      return;
    }
    const checkoutStorage = storage.checkout + '/' + session.client.id;
    const raw = await device.read(checkoutStorage);
    let operation: Checkout;
    if (raw) {
      operation = JSON.parse(raw);
      if (operation.owner !== session?.client.id) {
        throw new Error('Войдите под владельцем незавершённой операции');
      }
    } else {
      if (!session || !branch || !discardResponse) {
        throw new Error('Сначала выберите тестовый филиал и отправьте заказ');
      }
      const access = session.access_token;
      const {data: menu} = await api<{data: Menu}>({path: `/client/branches/${branch.id}/menu`, access});
      const product = menu.flatMap(category => category.products).find(item => !item.is_stopped);
      if (!product) {
        throw new Error('В филиале нет доступных товаров');
      }
      const {data: cart} = await api<{data: Cart}>({path: `/client/cart?branch_id=${branch.id}&fulfillment_type=pickup`, access});
      await api({
        path: `/client/cart/${cart.id}/context`, method: 'PUT',
        body: {fulfillment_type: 'pickup'}, access,
      });
      const {data: filled} = await api<{data: Cart}>({
        path: `/client/cart/${cart.id}/items/${product.id}`, method: 'POST', body: {quantity: 1}, access,
      });
      operation = {
        owner: session.client.id,
        key: await device.uuid(),
        body: {
          branch_id: branch.id, cart_id: filled.id, cart_revision: filled.revision,
          expected_total: filled.total_amount, fulfillment_type: 'pickup', payment_method: 'cash',
        },
      };
      await device.write(checkoutStorage, JSON.stringify(operation));
    }

    const result = await api<{data: Order}>({
      path: '/client/orders', method: 'POST', body: operation.body, key: operation.key, access: session?.access_token,
    });
    if (discardResponse) {
      setStatus('Ответ отброшен. Повторите сохранённую операцию.');
      return;
    }
    await device.write(checkoutStorage, null);
    setOrder(result.data);
    setStatus('Сервер вернул сохранённый заказ');
  }

  async function openOrder(id: string) {
    const {data} = await api<{data: Order}>({path: `/client/orders/${id}`, access: session?.access_token});
    setOrder(data);
    setStatus('Заказ получен через API');
  }

  async function logout() {
    if (!session) {
      return;
    }
    await saveSession(storage.session, session, true);
    setSession(null);
    setOrder(null);
    setBranch(null);
    await device.clearCookies();
    await restoreSession(api, storage.session);
    setStatus('Сессия устройства отозвана');
  }

  function button(label: string, action: () => Promise<void>, disabled = false) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{disabled: busy || disabled}}
        disabled={busy || disabled}
        onPress={() => void run(action)}
        style={[styles.button, {backgroundColor: config.primary, opacity: disabled || busy ? 0.55 : 1}]}>
        <Text style={styles.buttonText}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={[styles.screen, {backgroundColor: config.background}]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <View style={styles.header}>
            <Text style={[styles.brand, {color: config.primary}]}>{config.displayName}</Text>
            <Text accessibilityRole="header" style={[styles.heading, {color: config.textColor}]}>
              Проверка подключения
            </Text>
            <Text accessibilityLiveRegion="polite" style={[styles.status, {color: config.textColor}]}>
              {busy ? 'Выполняется запрос…' : status}
            </Text>
          </View>
          {button('Проверить API и восстановить вход', connect)}
          {ready && !session && !confirmation && (
            <>
              <Text style={styles.heading}>Вход в профиль</Text>
              <Text style={styles.status}>Укажите телефон ниже, чтобы войти в профиль</Text>
              <TextInput accessibilityLabel="Номер телефона" placeholder="999 000-00-00" keyboardType="phone-pad"
                autoComplete="tel-national" style={styles.input} value={phone}
                onChangeText={value => setPhone(value.replace(/\D/g, '').slice(0, 10))} />
              {button('Продолжить', startCall, phone.length !== 10)}
            </>
          )}
          {confirmation && !session && (
            <>
              {confirmation.call_number && button('Позвонить для подтверждения', async () => {
                await Linking.openURL(`tel:${confirmation.call_number}`);
              })}
              {confirmation.mode === 'flash' && (
                <TextInput accessibilityLabel="Код звонка" keyboardType="number-pad" maxLength={4}
                  style={styles.input} value={code} onChangeText={setCode} />
              )}
              {button('Проверить подтверждение', completeCall)}
            </>
          )}
          {session && (
            <>
              {button('Загрузить филиал', selectBranch)}
              {button('Отправить заказ и отбросить ответ', () => checkout(true), !branch)}
              {button('Повторить сохранённое оформление', () => checkout(false))}
              {button('Зарегистрировать RuStore Push', async () => {
                const available = await syncPush(session, true);
                setStatus(available ? 'Сервер принял адресат RuStore' : 'SDK не вернул токен RuStore');
              })}
              {linkTarget?.type === 'order' && button('Открыть заказ по ссылке', () => openOrder(linkTarget.id))}
              {linkTarget?.type === 'campaign' && button('Открыть предложение', async () => {
                await api({path: `/client/mobile/campaigns/${linkTarget.id}/open`, method: 'POST', access: session.access_token});
                setLinkTarget(null);
                setStatus('Переход по предложению зарегистрирован');
              })}
              {order && (
                <Text testID="diagnostic-order" selectable style={styles.status}>
                  Заказ {order.id} · {order.status}
                </Text>
              )}
              {button('Выйти', logout)}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1},
  content: {padding: 24, gap: 12},
  header: {gap: 8, marginBottom: 8},
  brand: {fontSize: 24, fontWeight: '700'},
  heading: {fontSize: 20, fontWeight: '700'},
  status: {fontSize: 15, lineHeight: 22},
  button: {justifyContent: 'center', alignItems: 'center', minHeight: 52, borderRadius: 16, padding: 12},
  buttonText: {color: 'white', fontSize: 16, fontWeight: '600', textAlign: 'center'},
  input: {color: '#1F2027', borderWidth: 1, borderColor: '#B7B0B1', borderRadius: 14, padding: 14, minHeight: 54},
});
