import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, Keyboard, Linking, Text, TextInput, View} from 'react-native';
import {ApiError, type ApiRequest} from './diagnosticsApi';
import type {Confirmation} from './mobileSession';
import {telephoneLink} from './profile';
import {ProfileLink, ProfileLoadState, ProfileScroll, useProfileResource, useProfileStyles, type AccountTheme} from './ProfileLayout';

type Receipt = {id: string; status: 'submitted'; submitted_at: string};
type Challenge = Confirmation & {expiresAt: number; codeConfirmed?: boolean; attempts?: number};
type Envelope<T> = {data: T};

const deletionPath = '/client/mobile/account-deletion';

function deletionError(error: unknown) {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'invalid_code': return 'Проверьте последние четыре цифры номера звонка.';
      case 'attempts_exhausted': return 'Попытки закончились. Запросите новый звонок.';
      case 'confirmation_not_found': return 'Подтверждение истекло. Запросите новый звонок.';
      case 'too_many_requests': return 'Слишком много запросов. Попробуйте позже.';
      case 'auth_disabled': return 'Подтверждение по телефону временно недоступно.';
      case 'call_failed': return 'Не удалось запросить звонок. Попробуйте ещё раз.';
    }
  }
  return 'Не удалось связаться с сервером. Проверьте подключение и повторите.';
}

export function ProfileDeletion({api, theme, onBack}: {api: ApiRequest; theme: AccountTheme; onBack: () => void}) {
  const styles = useProfileStyles(theme);
  const read = useCallback(() => api<Envelope<Receipt | null>>({path: deletionPath}).then(response => response.data), [api]);
  const lookup = useProfileResource(read);
  const [submitted, setSubmitted] = useState<Receipt | null>(null);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const pending = useRef(false);
  const mounted = useRef(false);
  const receipt = submitted ?? lookup.data;

  useEffect(() => {
    mounted.current = true;
    const subscription = AppState.addEventListener('change', state => setActive(state === 'active'));
    setActive(AppState.currentState === 'active');
    return () => {mounted.current = false; subscription.remove();};
  }, []);

  const complete = useCallback(async (current: Challenge) => {
    const {data} = await api<Envelope<Receipt | {status: 'pending'}>>({
      path: deletionPath + '/call/' + encodeURIComponent(current.confirmation_id) + '/complete',
      method: 'POST',
    });
    if (mounted.current && data.status === 'submitted') {
      setSubmitted(data);
      setChallenge(null);
      setCode('');
    }
  }, [api]);

  const run = useCallback(async (work: () => Promise<void>, quiet = false) => {
    if (pending.current) return;
    pending.current = true;
    if (!quiet) {
      setBusy(true);
      setError('');
    }
    try {
      await work();
    } catch (reason) {
      if (!mounted.current) return;
      if (reason instanceof ApiError) {
        const attempts = reason.details?.attempts_left;
        if (reason.code === 'confirmation_not_found' || reason.code === 'attempts_exhausted' || attempts === 0) {
          setChallenge(null);
          setCode('');
          setError(deletionError(reason));
          // A lost submission response can leave the receipt on the server.
          void lookup.refresh();
          return;
        }
        if (typeof attempts === 'number') {
          setChallenge(current => current ? {...current, attempts} : current);
        }
      }
      if (!quiet) setError(deletionError(reason));
    } finally {
      pending.current = false;
      if (mounted.current && !quiet) setBusy(false);
    }
  }, [lookup.refresh]);

  useEffect(() => {
    if (!challenge || receipt || !active) return;
    let lastCheck = 0;
    function tick() {
      if (!challenge) return;
      const timestamp = Date.now();
      setNow(timestamp);
      if (timestamp >= challenge.expiresAt && !pending.current) {
        setChallenge(null);
        setCode('');
        setError('Время подтверждения истекло. Запросите новый звонок.');
        void lookup.refresh();
        return;
      }
      if ((challenge.mode === 'inbound' || challenge.codeConfirmed) && timestamp - lastCheck >= 3000) {
        lastCheck = timestamp;
        void run(() => complete(challenge), true);
      }
    }
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [active, challenge, complete, lookup.refresh, receipt, run]);

  function start() {
    void run(async () => {
      const {data} = await api<Envelope<Receipt | Confirmation>>({path: deletionPath + '/call', method: 'POST'});
      if (!mounted.current) return;
      if ('status' in data) {
        setSubmitted(data);
        return;
      }
      const started = Date.now();
      const current = {...data, expiresAt: started + data.expires_in * 1000};
      setNow(started);
      setChallenge(current);
      setCode('');
      if (current.mode === 'flash') await complete(current);
    });
  }

  function submitCode() {
    if (!challenge || !/^\d{4}$/.test(code)) return;
    Keyboard.dismiss();
    void run(async () => {
      await api({
        path: deletionPath + '/call/' + encodeURIComponent(challenge.confirmation_id) + '/confirm',
        method: 'POST',
        body: {code},
      });
      if (!mounted.current) return;
      const current = {...challenge, codeConfirmed: true};
      setChallenge(current);
      setCode('');
      await complete(current);
    });
  }

  const call = telephoneLink(challenge?.call_number);
  const remaining = challenge ? Math.max(0, Math.ceil((challenge.expiresAt - now) / 1000)) : 0;
  const seconds = '0' + remaining % 60;
  const waiting = challenge?.mode === 'inbound' || challenge?.codeConfirmed;
  return (
    <ProfileScroll styles={styles} title="Удаление аккаунта" onBack={onBack}>
      <ProfileLoadState {...lookup} styles={styles} />
      {receipt ? (
        <View style={styles.card}>
          <Text style={styles.groupTitle}>Запрос принят</Text>
          <Text style={styles.body}>Номер запроса {receipt.id}</Text>
          <Text style={styles.muted}>{new Date(receipt.submitted_at).toLocaleString('ru-RU')}</Text>
        </View>
      ) : (
        <>
          <Text style={styles.body}>Чтобы подать запрос на удаление аккаунта, подтвердите номер телефона, с которым вы вошли.</Text>
          {!challenge && !lookup.loading && !lookup.error && (
            <ProfileLink label={busy ? 'Запрашиваем звонок…' : 'Подтвердить номер'} onPress={start} styles={styles} disabled={busy} />
          )}
          {challenge && (
            <View style={styles.card}>
              <Text style={styles.groupTitle}>{waiting ? 'Подтверждение телефона' : 'Код из звонка'}</Text>
              {challenge.mode === 'inbound' ? (
                <>
                  <Text style={styles.body}>Позвоните с номера вашего аккаунта. После подтверждения запрос будет отправлен автоматически.</Text>
                  {call && (
                    <ProfileLink label={challenge.call_number ?? 'Позвонить'} onPress={() => {
                      void Linking.openURL(call).catch(() => setError('Не удалось открыть приложение для звонков.'));
                    }} styles={styles} />
                  )}
                </>
              ) : challenge.codeConfirmed ? (
                <Text style={styles.body}>Номер подтверждён. Ожидаем ответ сервера.</Text>
              ) : (
                <>
                  <Text style={styles.body}>Введите последние четыре цифры номера входящего звонка.</Text>
                  <TextInput accessibilityLabel="Четыре цифры кода" style={styles.input} autoComplete="one-time-code"
                    value={code} onChangeText={value => setCode(value.replace(/\D/g, '').slice(0, 4))}
                    maxLength={4} keyboardType="number-pad" editable={!busy && remaining > 0} />
                  {challenge.attempts != null && <Text style={styles.muted}>Осталось попыток: {challenge.attempts}</Text>}
                  <ProfileLink label="Отправить запрос" onPress={submitCode} styles={styles} disabled={busy || code.length !== 4 || !remaining} />
                </>
              )}
              {waiting && (
                <ProfileLink label="Проверить подтверждение" onPress={() => void run(() => complete(challenge))}
                  styles={styles} disabled={busy || !remaining} />
              )}
              <Text style={styles.muted}>Осталось {Math.floor(remaining / 60)}:{seconds.slice(-2)}</Text>
            </View>
          )}
          {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
        </>
      )}
    </ProfileScroll>
  );
}
