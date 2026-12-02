import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AppState,
  Keyboard,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {
  ApiError,
  device,
  diagnosticsApi,
  diagnosticStorage,
  targetFromLink,
  type DiagnosticsConfig,
  type Session,
} from './diagnosticsApi';
import {Brand, formatPhone, PrimaryButton, styles} from './loginUi';
import {mobileSession, writeChallenge, type Challenge, type Confirmation} from './mobileSession';
import {BasketLoader} from './BasketLoader';
import {Storefront} from './Storefront';
import {useMobilePush} from './useMobilePush';
import {clearStageFiveDrafts} from './useStageFiveCart';

type Target = NonNullable<ReturnType<typeof targetFromLink>>;
type Destination = {title: string; promo?: string};
type Capabilities = {android?: {app_id: string; contract_version: number; device_sessions: boolean; rustore_push: boolean}};

function authError(error: unknown) {
  if (!(error instanceof ApiError)) {
    return 'Не удалось связаться с сервером. Проверьте подключение и повторите.';
  }
  switch (error.code) {
    case 'auth_disabled':
      return 'Вход временно отключён.';
    case 'client_blocked':
      return 'Доступ к профилю ограничен.';
    case 'invalid_phone':
      return 'Проверьте номер телефона.';
    case 'invalid_code':
      return 'Проверьте последние четыре цифры номера.';
    case 'call_failed':
      return 'Не удалось запросить звонок. Попробуйте ещё раз.';
    default:
      return error.status === 429
        ? 'Слишком много запросов. Попробуйте позже.'
        : 'Сервис временно недоступен. Попробуйте ещё раз.';
  }
}

export function MobileApp({config}: {config: DiagnosticsConfig}) {
  const api = useMemo(() => diagnosticsApi(config), [config]);
  const storage = useMemo(() => {
    const keys = diagnosticStorage(config);
    return {...keys, challenge: keys.session + '/confirmation', target: keys.session + '/target'};
  }, [config]);

  const [offlineOwner, setOfflineOwner] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [ready, setReady] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [orderTarget, setOrderTarget] = useState<{id: string; version: number} | null>(null);
  const [storefrontTarget, setStorefrontTarget] = useState<{link: Extract<Target, {type: 'product' | 'cart'}>; version: number} | null>(null);
  const [promoTarget, setPromoTarget] = useState<{code: string} | null>(null);
  const [destination, setDestination] = useState<Destination | null>(null);
  const [bonusTargetVersion, setBonusTargetVersion] = useState(0);
  const [errorText, setErrorText] = useState('');
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(true);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const operating = useRef(false);
  const nextConfirmationCheck = useRef(0);
  const targetVersion = useRef(0);
  const processingTarget = useRef<Target | null>(null);
  const currentTarget = useRef<Target | null>(null);
  const currentSession = useRef<string | null>(null);
  const targetWrites = useRef(Promise.resolve());
  const initialLinkLoaded = useRef(false);
  const queuedLink = useRef<string | null>(null);
  const readyForLink = useRef(false);

  const persistTarget = useCallback((value: Target | null) => {
    const next = targetWrites.current.catch(() => undefined)
      .then(() => device.write(storage.target, value && JSON.stringify(value)));
    targetWrites.current = next;
    return next;
  }, [storage.target]);

  const clearPrivate = useCallback(
    async (clientId?: string) => {
      currentSession.current = null;
      currentTarget.current = null;
      setSession(null);
      setOfflineOwner(null);
      setChallenge(null);
      setTarget(null);
      setOrderTarget(null);
      setStorefrontTarget(null);
      setPromoTarget(null);
      setDestination(null);
      setBonusTargetVersion(0);
      setPhone('');
      setCode('');
      targetVersion.current++;
      const cleanup = [
        device.clearPushSession(),
        device.clearCookies(),
        writeChallenge(storage.challenge, null),
        persistTarget(null),
      ];
      if (clientId) {
        cleanup.push(clearStageFiveDrafts(config, clientId));
      }
      await Promise.all(cleanup);
    },
    [config, persistTarget, storage],
  );
  const auth = useMemo(() => mobileSession(api, storage.session, clearPrivate), [api, storage, clearPrivate]);

  const owner = session?.client.id ?? offlineOwner;
  const pushSessionId = session?.refresh_token.split('.')[0] ?? null;
  currentSession.current = pushSessionId;
  const push = useMobilePush(auth.request, pushSessionId, pushEnabled);
  const showUnavailable = useCallback(() => setDestination({title: 'Ссылка недоступна'}), []);

  const run = useCallback(async (action: () => Promise<void>, quiet = false) => {
    if (operating.current) {
      return;
    }
    operating.current = true;
    if (!quiet) {
      setBusy(true);
      setErrorText('');
    }
    try {
      await action();
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) {
        const delay = error.details?.retry_after ?? 5;
        const time = Date.now();
        setNow(time);
        setRetryAt(time + delay * 1000);
        nextConfirmationCheck.current = time + delay * 1000;
      }
      setErrorText(authError(error));
    } finally {
      operating.current = false;
      if (!quiet) {
        setBusy(false);
      }
    }
  }, []);

  const resetChallenge = useCallback(
    async (message = '') => {
      await writeChallenge(storage.challenge, null);
      setChallenge(null);
      setCode('');
      setErrorText(message);
    },
    [storage],
  );

  const complete = useCallback(
    async (draft: Challenge) => {
      try {
        const {data} = await api<{data: Session | {status: 'pending'}}>({
          path: `/client/mobile/auth/call/${draft.confirmation_id}/complete`,
          method: 'POST',
          body: {installation_id: await device.installationId()},
        });
        if ('access_token' in data) {
          await auth.signIn(data);
          setSession(data);
          setOfflineOwner(data.client.id);
          await resetChallenge();
          setPhone('');
        } else {
          setErrorText('');
        }
      } catch (error) {
        if (error instanceof ApiError && error.code === 'confirmation_not_found') {
          await resetChallenge('Время подтверждения истекло. Запросите новый звонок.');
        } else {
          throw error;
        }
      }
    },
    [api, auth, resetChallenge],
  );

  const connect = useCallback(
    () =>
      run(async () => {
        const storedOwner = await auth.storedOwner().catch(() => null);
        if (storedOwner) setOfflineOwner(storedOwner);
        const capabilities = await api<Capabilities>({path: '/client/capabilities'}).catch(error => {
          if (error instanceof ApiError && [401, 403, 404].includes(error.status)) setOfflineOwner(null);
          throw error;
        });
        if (
          capabilities.android?.app_id !== config.registryAppId ||
          capabilities.android?.contract_version !== 1 ||
          !capabilities.android.device_sessions
        ) {
          setOfflineOwner(null);
          setErrorText('Android-приложение не зарегистрировано на этом сервере.');
          return;
        }
        setPushEnabled(capabilities.android.rustore_push);
        const restored = await auth.restore();
        if (!restored && storedOwner) await clearPrivate(storedOwner);
        setOfflineOwner(restored?.client.id ?? null);
        setSession(restored);
        setReady(true);
        if (restored) {
          await resetChallenge();
          return;
        }
        const saved = await device.read(storage.challenge);
        if (saved) {
          const draft: Challenge = JSON.parse(saved);
          setPhone(draft.phone);
          if (draft.expiresAt > Date.now()) {
            setChallenge(draft);
            await complete(draft);
          } else {
            await resetChallenge('Время подтверждения истекло. Запросите новый звонок.');
          }
        }
      }),
    [api, auth, clearPrivate, complete, config.registryAppId, resetChallenge, run, storage],
  );

  useEffect(() => {
    void connect();
  }, [connect]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setActive(state === 'active');
      if (state === 'active') {
        setNow(Date.now());
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!owner || session || !active) return;
    const timer = setInterval(() => void connect(), 15_000);
    return () => clearInterval(timer);
  }, [active, connect, owner, session]);

  const acceptLink = useCallback(
    async (url: string | null | undefined) => {
      const next = url && targetFromLink(url, config.linkHost);
      if (!next || JSON.stringify(currentTarget.current) === JSON.stringify(next)) return;
      const version = ++targetVersion.current;
      currentTarget.current = next;
      await persistTarget(next);
      if (version === targetVersion.current) {
        setDestination(null);
        setStorefrontTarget(null);
        setPromoTarget(null);
        setTarget(next);
      }
    },
    [config.linkHost, persistTarget],
  );

  useEffect(() => {
    const subscription = Linking.addEventListener('url', ({url}) => {
      if (readyForLink.current) {
        void acceptLink(url).catch(() => undefined);
      } else {
        queuedLink.current = url;
      }
    });
    return () => subscription.remove();
  }, [acceptLink]);

  useEffect(() => {
    readyForLink.current = ready;
    if (!ready) {
      return;
    }
    if (initialLinkLoaded.current) {
      const queued = queuedLink.current;
      queuedLink.current = null;
      void acceptLink(queued).catch(() => undefined);
      return;
    }
    initialLinkLoaded.current = true;
    const version = targetVersion.current;
    void Promise.all([Linking.getInitialURL(), device.read(storage.target)])
      .then(async ([url, saved]) => {
        if (version === targetVersion.current) {
          if (saved) {
            targetVersion.current++;
            currentTarget.current = JSON.parse(saved);
            setTarget(currentTarget.current);
          }
          const queued = queuedLink.current;
          queuedLink.current = null;
          await acceptLink(queued ?? url);
        }
      })
      .catch(() => undefined);
  }, [acceptLink, ready, storage]);

  useEffect(() => {
    if (!active || !pushSessionId || !target || processingTarget.current === target ||
      currentTarget.current !== target) return;
    processingTarget.current = target;
    const version = targetVersion.current;
    const isCurrent = () => version === targetVersion.current && currentSession.current === pushSessionId;
    async function follow(link: Target) {
      try {
        if (link.type === 'campaign') {
          const {data} = await auth.request<{data: {type: string; value: string} | null}>({
            path: `/client/mobile/campaigns/${link.id}/open`,
            method: 'POST',
          });
          if (!isCurrent()) return;
          if (data?.type === 'show_bonus') {
            setBonusTargetVersion(version || 1);
          } else if (data?.type === 'apply_promo' && typeof data.value === 'string') {
            setDestination({title: 'Предложение', promo: data.value});
          } else {
            showUnavailable();
          }
        } else if (link.type === 'order') {
          setOrderTarget({id: link.id, version});
        } else {
          setStorefrontTarget({link, version});
        }
      } catch (error) {
        if (!isCurrent()) return;
        if (!(error instanceof ApiError) || ![403, 404, 410].includes(error.status)) return;
        showUnavailable();
      }
      if (isCurrent()) {
        await persistTarget(null);
        if (!isCurrent()) return;
        currentTarget.current = null;
        setTarget(null);
      }
    }

    void follow(target).catch(() => undefined).finally(() => {
      if (processingTarget.current === target) processingTarget.current = null;
    });
  }, [active, auth, persistTarget, pushSessionId, showUnavailable, target]);

  const expiresAt = challenge?.expiresAt ?? 0;
  useEffect(() => {
    if (!expiresAt && retryAt <= Date.now()) {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAt, retryAt]);

  useEffect(() => {
    if (!challenge || !active) {
      return;
    }
    const draft = challenge;
    const check = () => {
      if (Date.now() >= draft.expiresAt) {
        void run(() => resetChallenge('Время подтверждения истекло. Запросите новый звонок.'), true);
      } else if (
        (draft.mode === 'inbound' || draft.codeConfirmed) &&
        Date.now() >= nextConfirmationCheck.current
      ) {
        nextConfirmationCheck.current = Date.now() + 3000;
        void run(() => complete(draft), true);
      }
    };
    check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [active, challenge, complete, resetChallenge, run]);

  function start() {
    Keyboard.dismiss();
    void run(async () => {
      const {data} = await api<{data: Confirmation}>({
        path: '/client/auth/call',
        method: 'POST',
        body: {phone: '+7' + phone},
      });
      const draft = {...data, phone, expiresAt: Date.now() + data.expires_in * 1000};
      await writeChallenge(storage.challenge, draft);
      setChallenge(draft);
      setNow(Date.now());
      nextConfirmationCheck.current = 0;
    });
  }

  function submitCode() {
    Keyboard.dismiss();
    void run(async () => {
      if (!challenge) {
        return;
      }
      try {
        await api({
          path: `/client/auth/call/${challenge.confirmation_id}/confirm`,
          method: 'POST',
          body: {code},
        });
        const draft = {...challenge, codeConfirmed: true};
        await writeChallenge(storage.challenge, draft);
        setChallenge(draft);
        await complete(draft);
      } catch (error) {
        if (error instanceof ApiError) {
          const attempts = error.details?.attempts_left;
          if (error.code === 'attempts_exhausted' || attempts === 0) {
            await resetChallenge('Попытки закончились. Запросите новый звонок.');
            return;
          }
          if (error.code === 'confirmation_not_found') {
            await resetChallenge('Время подтверждения истекло. Запросите новый звонок.');
            return;
          }
          if (typeof attempts === 'number') {
            const draft = {...challenge, attempts};
            await writeChallenge(storage.challenge, draft);
            setChallenge(draft);
          }
        }
        throw error;
      }
    });
  }

  function changePhone() {
    void run(async () => {
      queuedLink.current = null;
      await clearPrivate();
      setErrorText('');
    });
  }

  function openDocument(kind: 'offer' | 'consent') {
    void run(async () => {
      const {data} = await api<{data: {slug: string; is_active?: boolean}[]}>({path: '/client/branches'});
      const branch = data.find((item) => item.is_active !== false);
      if (!branch?.slug) {
        throw new Error('Витрина недоступна');
      }
      await Linking.openURL(`https://${config.linkHost}/${encodeURIComponent(branch.slug)}/legal/${kind}`);
    });
  }

  function logout() {
    void run(async () => {
      setReady(false);
      await auth.signOut(owner ?? undefined);
      setReady(true);
    });
  }

  const remaining = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const retryDelay = Math.max(0, Math.ceil((retryAt - now) / 1000));
  const waiting = challenge && (challenge.mode === 'inbound' || challenge.codeConfirmed);
  const heading = challenge ? 'Подтверждение телефона' : 'Вход в профиль';

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      {owner ? (
        <Storefront
          key={owner}
          config={config}
          api={auth.request}
          owner={owner}
          online={!!session}
          onReconnect={connect}
          onLogout={logout}
          bonusTargetVersion={bonusTargetVersion}
          orderTarget={orderTarget}
          storefrontTarget={storefrontTarget}
          promoTarget={promoTarget}
          onTargetUnavailable={showUnavailable}
          push={push}
        />
      ) : (
        <SafeAreaView style={[styles.screen, {backgroundColor: config.background}]}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.loginContent}>
            <View style={styles.brandBackground}>
              <Brand name={config.displayName} />
            </View>
            <View style={[styles.sheet, {backgroundColor: '#FFF'}]}>
              <View style={styles.handle} />
              {ready ? <Text accessibilityRole="header" style={[styles.title, {color: config.textColor}]}>
                {heading}
              </Text> : null}
              {ready && !challenge && (
                <>
                  <Text style={styles.hint}>Укажите телефон ниже, чтобы войти в профиль</Text>
                  <View style={[styles.phoneField, {borderColor: config.primary}]}>
                    <Text style={styles.phonePrefix}>+7</Text>
                    <TextInput
                      accessibilityLabel="Номер телефона"
                      style={styles.phoneInput}
                      inputMode="tel"
                      autoComplete="tel-national"
                      placeholder="(999) 000-00-00"
                      value={formatPhone(phone)}
                      onChangeText={(value) =>
                        setPhone(formatPhone(value.replace(/\D/g, '')).replace(/\D/g, ''))
                      }
                      onSubmitEditing={() => phone.length === 10 && !busy && retryDelay === 0 && start()}
                    />
                  </View>
                  <PrimaryButton
                    label={retryDelay ? `Повтор через ${retryDelay} с` : 'Продолжить'}
                    color={config.primary}
                    disabled={busy || phone.length !== 10 || retryDelay > 0}
                    onPress={start}
                  />
                  <Text style={styles.note}>
                    Продолжая, вы соглашаетесь с{' '}
                    <Text
                      accessibilityRole="link"
                      style={{color: config.primary}}
                      onPress={() => openDocument('offer')}
                    >
                      публичной офертой
                    </Text>{' '}
                    и даёте{' '}
                    <Text
                      accessibilityRole="link"
                      style={{color: config.primary}}
                      onPress={() => openDocument('consent')}
                    >
                      согласие на обработку персональных данных
                    </Text>
                    .
                  </Text>
                </>
              )}
              {ready && challenge && (
                <>
                  <Text style={styles.hint}>
                    {challenge.mode === 'flash'
                      ? 'Введите последние четыре цифры входящего звонка.'
                      : 'Позвоните с указанного номера. Когда звонок будет подтверждён, откроется меню.'}
                  </Text>
                  {challenge.mode === 'inbound' && challenge.call_number && (
                    <PrimaryButton
                      label={`Позвонить ${challenge.call_number}`}
                      color={config.primary}
                      onPress={() =>
                        void Linking.openURL(`tel:${challenge.call_number}`).catch(() =>
                          setErrorText('Не удалось открыть приложение телефона.'),
                        )
                      }
                    />
                  )}
                  {!waiting && (
                    <View style={[styles.phoneField, {borderColor: config.primary}]}>
                      <TextInput
                        accessibilityLabel="Код из четырёх цифр"
                        style={styles.phoneInput}
                        inputMode="numeric"
                        maxLength={4}
                        value={code}
                        onChangeText={(value) => setCode(value.replace(/\D/g, ''))}
                      />
                    </View>
                  )}
                  <Text style={styles.hint}>
                    Осталось {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}
                    {typeof challenge.attempts === 'number' && ` · Попыток: ${challenge.attempts}`}
                  </Text>
                  <PrimaryButton
                    label={waiting ? 'Проверить звонок' : 'Подтвердить'}
                    color={config.primary}
                    disabled={busy || remaining === 0 || retryDelay > 0 || (!waiting && code.length !== 4)}
                    onPress={waiting ? () => void run(() => complete(challenge)) : submitCode}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    style={styles.action}
                    onPress={changePhone}
                  >
                    <Text style={[styles.actionText, {color: config.primary}]}>Изменить номер</Text>
                  </Pressable>
                </>
              )}
              {!ready && busy ? <BasketLoader label="Подключаемся…" color={config.primary} /> : null}
              {!ready && !busy && (
                <PrimaryButton
                  label="Повторить подключение"
                  color={config.primary}
                  disabled={busy || retryDelay > 0}
                  onPress={() => void connect()}
                />
              )}
              {!!errorText && (
                <Text accessibilityLiveRegion="polite" style={styles.fieldError}>
                  {errorText}
                </Text>
              )}
            </View>
          </ScrollView>
        </SafeAreaView>
      )}
      <Modal
        visible={!!destination}
        transparent
        animationType="slide"
        onRequestClose={() => setDestination(null)}
      >
        <SafeAreaView style={{flex: 1, justifyContent: 'flex-end', backgroundColor: '#0007'}}>
          <View style={[styles.sheet, {backgroundColor: '#FFF'}]}>
            <Text accessibilityRole="header" style={styles.title}>
              {destination?.title}
            </Text>
            {destination?.promo && <Text style={styles.hint}>Промокод {destination.promo}</Text>}
            <PrimaryButton
              label={destination?.promo ? 'Открыть корзину' : 'Закрыть'}
              color={config.primary}
              onPress={() => {
                if (destination?.promo) setPromoTarget({code: destination.promo});
                setDestination(null);
              }}
            />
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaProvider>
  );
}
