import React, {useCallback, useState} from 'react';
import {Linking, Text, View} from 'react-native';
import type {ApiRequest} from './diagnosticsApi';
import type {useMobilePush} from './useMobilePush';
import {
  documentTitles, emailLink, getDocument, getFranchiseProfile, getLoyalty, getProfile, phoneDisplay,
  telephoneLink, type DocumentKind,
} from './profile';
import {ProfileAddresses} from './ProfileAddresses';
import {ProfileDeletion} from './ProfileDeletion';
import {ProfileLink, ProfileLoadState, ProfileScroll, useProfileResource, useProfileStyles, type AccountTheme} from './ProfileLayout';

export type ProfileSection = 'addresses' | 'settings' | 'documents' | 'support' | 'deletion' | DocumentKind;
type Props = {api: ApiRequest; theme: AccountTheme};
const loyaltyKinds = {
  accrual: 'Начисление за заказ',
  accrual_reversal: 'Отмена начисления',
  expire: 'Истёк срок действия',
  adjust: 'Изменение баланса',
  redeem: 'Списание',
  refund: 'Возврат бонусов',
};

function dateLabel(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString('ru-RU');
}

export function ProfileHome({
  api, theme, branchId, onNavigate, onOrders, onLoyalty, onLogout,
}: Props & {
  branchId: string | null;
  onNavigate: (section: ProfileSection) => void;
  onOrders: (mode: 'history' | 'active' | 'methods') => void;
  onLoyalty: () => void;
  onLogout: () => void;
}) {
  const styles = useProfileStyles(theme);
  const loadProfile = useCallback(() => getProfile(api), [api]);
  const loadCapabilities = useCallback(
    () => api<{saved_payment_methods_enabled?: boolean}>({path: '/client/capabilities'}),
    [api],
  );
  const profile = useProfileResource(loadProfile);
  const capabilities = useProfileResource(loadCapabilities);
  const links: Array<{label: string; press: () => void}> = [
    {label: 'Активные заказы', press: () => onOrders('active')},
    {label: 'История заказов', press: () => onOrders('history')},
    {label: 'Мои адреса', press: () => onNavigate('addresses')},
    ...(capabilities.data?.saved_payment_methods_enabled ? [
      {label: 'Способы оплаты', press: () => onOrders('methods')},
    ] : []),
    {label: 'Уведомления', press: () => onNavigate('settings')},
    {label: 'Документы', press: () => onNavigate('documents')},
    {label: 'Поддержка', press: () => onNavigate('support')},
  ];

  return (
    <ProfileScroll styles={styles} title="Профиль">
      {profile.data && (
        <View style={styles.card}>
          <Text style={styles.groupTitle}>{profile.data.name?.trim() || 'Мой профиль'}</Text>
          <Text style={styles.muted}>{phoneDisplay(profile.data.phone)}</Text>
        </View>
      )}
      <ProfileLoadState {...profile} styles={styles} />
      {branchId && <ProfileBalance key={branchId} api={api} theme={theme} branchId={branchId} onLoyalty={onLoyalty} />}
      <View style={styles.nav}>
        {links.map(({label, press}) => (
          <ProfileLink key={label} label={label} onPress={press} styles={styles} openSection />
        ))}
      </View>
      {capabilities.error != null && (
        <ProfileLink label="Обновить список возможностей" onPress={() => void capabilities.refresh()} styles={styles} />
      )}
      <View style={styles.nav}>
        <ProfileLink label="Удаление аккаунта" onPress={() => onNavigate('deletion')} styles={styles} openSection />
        <ProfileLink label="Выйти на этом устройстве" onPress={onLogout} styles={styles} destructive />
      </View>
    </ProfileScroll>
  );
}

function ProfileBalance({api, theme, branchId, onLoyalty}: Props & {branchId: string; onLoyalty: () => void}) {
  const styles = useProfileStyles(theme);
  const load = useCallback(() => getLoyalty(api, branchId), [api, branchId]);
  const result = useProfileResource(load);
  if (!result.data?.enabled) return null;
  return (
    <View style={[styles.card, styles.soft]}>
      <ProfileLink label={`★  ${result.data.balance} · Мои бонусы`} onPress={onLoyalty} styles={styles} openSection />
    </View>
  );
}

export function ProfileLoyalty({api, theme, branchId}: Props & {branchId: string}) {
  const styles = useProfileStyles(theme);
  const load = useCallback(() => getLoyalty(api, branchId), [api, branchId]);
  const result = useProfileResource(load);

  return (
    <ProfileScroll styles={styles} title="Бонусы">
      <ProfileLoadState {...result} styles={styles} />
      {result.data && (
        <>
          <View style={[styles.card, styles.soft, styles.hero]}>
            <Text style={styles.muted}>Ваш баланс</Text>
            <Text style={styles.balance}>{result.data.balance} <Text style={styles.accent}>★</Text></Text>
          </View>
          {result.data.enabled ? (
            <>
              <Text accessibilityRole="header" style={styles.groupTitle}>История бонусов</Text>
              {result.data.history.length === 0 && <Text style={styles.muted}>Движений бонусов пока нет.</Text>}
              {result.data.history.map(entry => (
                <View key={entry.id} style={styles.entry}>
                  <View style={styles.entryRow}>
                    <Text style={styles.entryLabel}>{loyaltyKinds[entry.kind] ?? 'Операция с бонусами'}</Text>
                    <Text style={[styles.groupTitle, entry.amount > 0 && styles.accent]}>
                      {entry.amount > 0 ? '+' : ''}{entry.amount} ★
                    </Text>
                  </View>
                  <Text style={styles.muted}>{dateLabel(entry.inserted_at)}</Text>
                  {dateLabel(entry.expires_at) && (
                    <Text style={styles.muted}>Действуют до {dateLabel(entry.expires_at)}</Text>
                  )}
                </View>
              ))}
              <Text accessibilityRole="header" style={styles.groupTitle}>Награды филиала</Text>
              {result.data.products.length ? result.data.products.map(reward => (
                <View key={reward.id} style={[styles.card, styles.entryRow]}>
                  <Text style={styles.entryLabel}>{reward.name}</Text>
                  <Text style={[styles.body, styles.accent]}>{reward.stars_price} ★</Text>
                </View>
              )) : <Text style={styles.muted}>Наград за бонусы пока нет.</Text>}
            </>
          ) : <Text style={styles.muted}>В этом филиале бонусная программа недоступна.</Text>}
        </>
      )}
    </ProfileScroll>
  );
}

export function ProfileSectionPanel({
  api, theme, section, push, onNavigate, onBack, onOrders, onLoyalty, supportPhone,
}: Props & {
  section: ProfileSection;
  push: ReturnType<typeof useMobilePush>;
  onNavigate: (section: ProfileSection) => void;
  onBack: () => void;
  onOrders: () => void;
  onLoyalty: () => void;
  supportPhone?: string | null;
}) {
  if (section === 'addresses') return <ProfileAddresses api={api} theme={theme} onBack={onBack} />;
  if (section === 'settings') {
    return <NotificationSettings theme={theme} push={push} onBack={onBack} onOrders={onOrders} onLoyalty={onLoyalty} />;
  }
  if (section === 'deletion') return <ProfileDeletion api={api} theme={theme} onBack={onBack} />;
  if (section === 'documents' || section === 'support') {
    return <FranchiseSection key={section} api={api} theme={theme} page={section} onBack={onBack} onNavigate={onNavigate} supportPhone={supportPhone} />;
  }
  return <LegalDocument key={section} api={api} theme={theme} kind={section} onBack={onBack} />;
}

function NotificationSettings({theme, push, onBack, onOrders, onLoyalty}: {theme: AccountTheme; push: ReturnType<typeof useMobilePush>; onBack: () => void; onOrders: () => void; onLoyalty: () => void}) {
  const styles = useProfileStyles(theme);
  const [error, setError] = useState(false);
  return (
    <ProfileScroll styles={styles} title="Уведомления" onBack={onBack}>
      <View style={[styles.card, styles.outline]}>
        <Text style={styles.groupTitle}>Заказы и аккаунт</Text>
        <Text style={styles.muted}>Статусы заказов и движения бонусов доступны в соответствующих разделах.</Text>
        <View style={styles.inlineActions}>
          <ProfileLink label="Мои заказы" onPress={onOrders} styles={styles} />
          <ProfileLink label="Мои бонусы" onPress={onLoyalty} styles={styles} />
        </View>
      </View>
      <View style={styles.card}>
        <Text style={styles.groupTitle}>Push на этом устройстве</Text>
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          {push.allowed === null ? 'Проверяем разрешение…' : push.allowed ? 'Разрешены в Android' : 'Выключены в Android'}
        </Text>
        {push.allowed && push.registered === false && (
          <Text style={styles.muted}>Доставка временно недоступна. Статус заказа доступен в профиле.</Text>
        )}
        <ProfileLink label="Настройки Android" onPress={() => {
          setError(false);
          void push.openSettings().catch(() => setError(true));
        }} styles={styles} />
        {error && <Text accessibilityLiveRegion="polite" style={styles.error}>Не удалось открыть настройки Android.</Text>}
      </View>
    </ProfileScroll>
  );
}

function FranchiseSection({api, theme, page, onBack, onNavigate, supportPhone}: Props & {
  page: 'documents' | 'support'; onBack: () => void; onNavigate: (section: ProfileSection) => void;
  supportPhone?: string | null;
}) {
  const styles = useProfileStyles(theme);
  const load = useCallback(() => getFranchiseProfile(api), [api]);
  const result = useProfileResource(load);
  const [error, setError] = useState('');
  const legal = result.data?.legal;
  const phone = telephoneLink(supportPhone) ? supportPhone : legal?.phone;
  const call = telephoneLink(phone);
  const email = emailLink(legal?.email);
  const docs = result.data?.documents.filter(item => Object.hasOwn(documentTitles, item.kind));

  function open(url: string) {
    setError('');
    void Linking.openURL(url).catch(() => setError('Не удалось открыть приложение для связи. Используйте указанный контакт.'));
  }

  return (
    <ProfileScroll styles={styles} title={page === 'documents' ? 'Документы' : 'Поддержка'} onBack={onBack}>
      <ProfileLoadState {...result} styles={styles} />
      {page === 'documents' ? (
        docs && (
          <View style={styles.nav}>
            {docs.map(item => (
              <ProfileLink key={item.kind} label={documentTitles[item.kind]} onPress={() => onNavigate(item.kind)} styles={styles} openSection />
            ))}
            {!docs.length && <Text style={styles.muted}>Документы пока не опубликованы.</Text>}
          </View>
        )
      ) : (
        <>
          {(legal || call) && (
            <View style={styles.card}>
              <Text style={styles.groupTitle}>{legal?.name || result.data?.name || 'Контакты поддержки'}</Text>
              {call && (
                <ProfileLink label={phoneDisplay(phone) || 'Позвонить'} onPress={() => open(call)} styles={styles} />
              )}
              {email && (
                <ProfileLink label={legal?.email || 'Написать'} onPress={() => open(email)} styles={styles} />
              )}
              {!call && !email && <Text style={styles.muted}>Контакты поддержки пока не указаны.</Text>}
            </View>
          )}
          {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
        </>
      )}
    </ProfileScroll>
  );
}

function LegalDocument({api, theme, kind, onBack}: Props & {kind: DocumentKind; onBack: () => void}) {
  const styles = useProfileStyles(theme);
  const load = useCallback(() => getDocument(api, kind), [api, kind]);
  const result = useProfileResource(load);
  const updated = dateLabel(result.data?.updated_at);
  return (
    <ProfileScroll styles={styles} title={documentTitles[kind]} onBack={onBack}>
      <ProfileLoadState {...result} styles={styles} />
      {updated && <Text style={styles.muted}>Обновлено {updated}</Text>}
      {result.data?.body.trim().split(/\r?\n\s*\r?\n/).map((block, index) => {
        if (/^##\s+[^\n]+$/.test(block)) {
          return <Text key={index} accessibilityRole="header" style={styles.groupTitle}>{block.replace(/^##\s+/, '')}</Text>;
        }
        return <Text key={index} selectable style={styles.body}>{block.replace(/^-\s+/gm, '• ')}</Text>;
      })}
    </ProfileScroll>
  );
}
