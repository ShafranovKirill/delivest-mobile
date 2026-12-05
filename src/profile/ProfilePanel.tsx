import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, Image, Linking, Pressable, ScrollView, Switch, Text, View, type ImageSourcePropType} from 'react-native';
import type {ApiRequest} from '../diagnosticsApi';
import type {useMobilePush} from '../useMobilePush';
import type {Branch} from '../storefront';
import {
  documentTitles, emailLink, getDocument, getFranchiseProfile, getLoyalty, getProfile, getProfileAddresses, getRunningPromotions,
  phoneDisplay, telephoneLink, type DocumentKind,
} from './profile';
import {activeOrders, savedMethods} from '../orders/orders';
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

function countLabel(count: number, one: string, few: string, many: string) {
  const lastDigit = Math.abs(count) % 10;
  const lastTwoDigits = Math.abs(count) % 100;
  const ending = lastTwoDigits >= 11 && lastTwoDigits <= 14 ? many
    : lastDigit === 1 ? one : lastDigit >= 2 && lastDigit <= 4 ? few : many;
  return `${count.toLocaleString('ru-RU')} ${ending}`;
}

export function ProfileHome({
  api, theme, branchId, branchInfo, onNavigate, onOrders, onLoyalty,
}: Props & {
  branchId: string | null;
  branchInfo?: Branch['branch_info'];
  onNavigate: (section: ProfileSection) => void;
  onOrders: (mode: 'active' | 'methods') => void;
  onLoyalty: () => void;
}) {
  const styles = useProfileStyles(theme);
  const orders = useProfileResource(useCallback(async () => (await activeOrders(api)).length, [api]));
  const cards = useProfileResource(useCallback(async () => {
    const [methods, capabilities] = await Promise.all([
      savedMethods(api),
      api<{saved_payment_methods_enabled?: boolean}>({path: '/client/capabilities'}).catch(() => undefined),
    ]);
    return {count: methods.length, canSave: capabilities?.saved_payment_methods_enabled};
  }, [api]));
  const refreshCards = cards.refresh;
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active') void refreshCards();
    });
    return () => subscription.remove();
  }, [refreshCards]);
  const addresses = useProfileResource(useCallback(async () => (await getProfileAddresses(api)).length, [api]));

  return (
    <ProfileScroll styles={styles}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.shortcuts}
        contentContainerStyle={styles.shortcutsContent}>
        <ProfileBalance key={branchId} api={api} styles={styles} branchId={branchId} onLoyalty={onLoyalty} />
        <ProfileShortcut styles={styles} tone="shortcutOrders" label="Мои заказы"
          detail={orders.data == null ? 'История заказов' : orders.data ? `Активных · ${orders.data}` : 'Нет активных'}
          icon={require('../icons/checkout/basket-filled.png')} onPress={() => onOrders('active')} />
        {cards.data?.canSave !== false || cards.data.count > 0 ? (
          <ProfileShortcut styles={styles} tone="shortcutMethods" label="Способы оплаты"
            detail={cards.data?.count ? countLabel(cards.data.count, 'карта', 'карты', 'карт') : cards.data ? 'Нет карт' : 'Карты'}
            icon={require('../icons/checkout/credit-card-filled.png')} onPress={() => onOrders('methods')} />
        ) : null}
        <ProfileShortcut styles={styles} tone="shortcutAddresses" label="Адреса доставки"
          detail={addresses.data == null ? 'Мои адреса' : countLabel(addresses.data, 'адрес', 'адреса', 'адресов')}
          icon={require('../icons/storefront/address-home.png')} onPress={() => onNavigate('addresses')} />
      </ScrollView>
      <ProfileContacts api={api} info={branchInfo} styles={styles} />
      {branchId ? <ProfilePromotions key={branchId} api={api} branchId={branchId} dark={theme.dark} styles={styles} /> : null}
    </ProfileScroll>
  );
}

type ProfileStyles = ReturnType<typeof useProfileStyles>;

function ProfileContacts({api, info, styles}: {
  api: ApiRequest; info?: Branch['branch_info']; styles: ProfileStyles;
}) {
  const branchPhone = telephoneLink(info?.phone_number);
  const load = useCallback(() => branchPhone ? Promise.resolve(null) : getFranchiseProfile(api), [api, branchPhone]);
  const result = useProfileResource(load);
  const [error, setError] = useState('');
  const phone = branchPhone ? info?.phone_number : result.data?.legal?.phone;
  const call = telephoneLink(phone);
  const socials = [
    {label: 'ВКонтакте', url: info?.vk_url?.trim()},
    {label: 'WhatsApp', url: info?.whatsapp_url?.trim()},
    {label: 'Instagram', url: info?.instagram_url?.trim()},
  ].filter(({url}) => url && /^https?:\/\/[^\s/@#?]+(?:[/?#][^\s]*)?$/i.test(url));

  if (!call && !socials.length) return null;

  function open(url: string) {
    setError('');
    void Linking.openURL(url).catch(() => setError('Не удалось открыть контакт.'));
  }

  return (
    <View style={styles.homeSection}>
      <Text accessibilityRole="header" style={[styles.groupTitle, styles.contactTitle]}>Контакты</Text>
      <View style={styles.contactCard}>
        {call && (
          <Pressable accessibilityRole="link" accessibilityLabel={`Позвонить ${phoneDisplay(phone)}`}
            onPress={() => open(call)} style={styles.contactButton}>
            <Image source={require('../icons/storefront/phone.png')} style={styles.contactIcon} />
            <Text style={styles.contactLabel}>{phoneDisplay(phone)}</Text>
          </Pressable>
        )}
        {socials.map(({label, url}) => url && (
          <Pressable key={label} accessibilityRole="link" onPress={() => open(url)} style={styles.contactButton}>
            <Text style={styles.contactLabel}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

function ProfileShortcut({styles, tone, label, icon, onPress, detail}: {
  styles: ProfileStyles;
  tone: 'shortcutBonus' | 'shortcutOrders' | 'shortcutMethods' | 'shortcutAddresses';
  label: string;
  icon: ImageSourcePropType;
  onPress: () => void;
  detail: string;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${detail}`}
      onPress={onPress} style={({pressed}) => [styles.shortcut, styles[tone], pressed && styles.shortcutPressed]}>
      <View pointerEvents="none" style={styles.shortcutArt}>
        <Image source={icon} style={[styles.shortcutIcon, tone !== 'shortcutBonus' && styles.shortcutSymbol]} />
      </View>
      <Text style={styles.shortcutTitle}>{label}</Text>
      <View style={styles.shortcutBadge}>
        <Text style={styles.shortcutBadgeText}>{detail}</Text>
      </View>
    </Pressable>
  );
}

function ProfileBalance({api, styles, branchId, onLoyalty}: {
  api: ApiRequest; styles: ProfileStyles; branchId: string | null; onLoyalty: () => void;
}) {
  const load = useCallback(() => branchId ? getLoyalty(api, branchId) : Promise.resolve(null), [api, branchId]);
  const result = useProfileResource(load);
  const detail = result.data?.enabled ? countLabel(result.data.balance, 'бонус', 'бонуса', 'бонусов')
    : !branchId ? 'Выберите филиал' : result.loading ? 'Загрузка…'
      : result.error ? 'Посмотреть баланс' : 'Недоступны';
  return (
    <ProfileShortcut styles={styles} tone="shortcutBonus" label="Бонусы"
      icon={require('../icons/storefront/bonus_star.png')} onPress={onLoyalty}
      detail={detail} />
  );
}

function ProfilePromotions({api, branchId, dark, styles}: {
  api: ApiRequest; branchId: string; dark: boolean; styles: ProfileStyles;
}) {
  const load = useCallback(() => getRunningPromotions(api, branchId), [api, branchId]);
  const result = useProfileResource(load);
  return (
    <View style={styles.homeSection}>
      <Text accessibilityRole="header" style={styles.groupTitle}>Акции</Text>
      <ProfileLoadState {...result} styles={styles} label="Загружаем акции…" />
      {result.data?.length === 0 && !result.loading && !result.error ? (
        <View style={[styles.promotion, styles.promotionsEmpty]}>
          <Image
            accessible={false}
            style={styles.promotionsEmptyArt}
            source={dark ? require('../icons/storefront/promotions-empty-dark.png') : require('../icons/storefront/promotions-empty.png')}
          />
          <Text style={styles.promotionTitle}>Сейчас акций нет</Text>
          <Text style={styles.body}>Заглядывайте сюда, чтобы не пропустить новые предложения.</Text>
        </View>
      ) : null}
      {result.data?.map(promotion => {
        const endsAt = dateLabel(promotion.ends_at);
        return (
          <View key={promotion.id} style={styles.promotion}>
            <Text style={styles.promotionTitle}>{promotion.name}</Text>
            {promotion.description ? <Text style={styles.body}>{promotion.description}</Text> : null}
            {endsAt ? <Text style={styles.promotionEnd}>До {endsAt}</Text> : null}
          </View>
        );
      })}
    </View>
  );
}

export function ProfileLoyalty({api, theme, branchId, onRedeem, rewardAvailable, rewardBusy, rewardReserved = 0}: Props & {
  branchId: string;
  onRedeem?: (reward: {id: string; name: string}) => Promise<boolean>;
  rewardAvailable?: (productId: string) => boolean;
  rewardBusy?: boolean;
  rewardReserved?: number;
}) {
  const styles = useProfileStyles(theme);
  const load = useCallback(() => getLoyalty(api, branchId), [api, branchId]);
  const result = useProfileResource(load);

  const redeeming = useRef(false);
  const [rewardId, setRewardId] = useState<string | null>(null);
  const [rewardFeedback, setRewardFeedback] = useState('');
  async function redeem(reward: {id: string; name: string}) {
    if (!onRedeem || redeeming.current) return;
    redeeming.current = true;
    setRewardId(reward.id);
    setRewardFeedback('');
    try {
      const added = await onRedeem(reward);
      setRewardFeedback(added ? `${reward.name} · добавлено в корзину` : 'Не удалось добавить награду. Проверьте корзину.');
    } catch {
      setRewardFeedback('Не удалось добавить награду. Повторите ещё раз.');
    } finally {
      redeeming.current = false;
      setRewardId(null);
    }
  }

  return (
    <ProfileScroll styles={styles} title="Бонусы">
      <ProfileLoadState {...result} styles={styles} label="Загружаем бонусы…" />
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
              {rewardFeedback ? <Text style={styles.body} accessibilityLiveRegion="polite">{rewardFeedback}</Text> : null}
              {result.data.products.length ? result.data.products.map(reward => {
                const available = rewardAvailable?.(reward.id);
                const affordable = (result.data?.balance ?? 0) - rewardReserved >= reward.stars_price;
                const reason = !available ? 'Сейчас недоступна' : !affordable ? 'Недостаточно бонусов' : null;
                return (
                  <View key={reward.id} style={styles.card}>
                    <View style={styles.entryRow}>
                      <Text style={styles.entryLabel}>{reward.name}</Text>
                      <Text style={[styles.body, styles.accent]}>{reward.stars_price} ★</Text>
                    </View>
                    {reason ? <Text style={styles.muted}>{reason}</Text> : onRedeem ? (
                      <ProfileLink label={rewardId === reward.id ? 'Добавляем…' : `Добавить за ${reward.stars_price} бонусов`}
                        onPress={() => void redeem(reward)} styles={styles} disabled={rewardBusy || !!rewardId} />
                    ) : null}
                  </View>
                );
              }) : <Text style={styles.muted}>Наград за бонусы пока нет.</Text>}
            </>
          ) : <Text style={styles.muted}>В этом филиале бонусная программа недоступна.</Text>}
        </>
      )}
    </ProfileScroll>
  );
}

export function ProfileSectionPanel({
  api, theme, section, push, onNavigate, onLogout, supportPhone,
}: Props & {
  section: ProfileSection;
  push: ReturnType<typeof useMobilePush>;
  onNavigate: (section: ProfileSection) => void;
  onLogout: () => void;
  supportPhone?: string | null;
}) {
  if (section === 'addresses') return <ProfileAddresses api={api} theme={theme} />;
  if (section === 'settings') {
    return <ProfileSettings api={api} theme={theme} push={push} onNavigate={onNavigate} onLogout={onLogout} />;
  }
  if (section === 'deletion') return <ProfileDeletion api={api} theme={theme} />;
  if (section === 'documents' || section === 'support') {
    return <FranchiseSection key={section} api={api} theme={theme} page={section} onNavigate={onNavigate} supportPhone={supportPhone} />;
  }
  return <LegalDocument key={section} api={api} theme={theme} kind={section} />;
}

function ProfileSettings({api, theme, push, onNavigate, onLogout}: Props & {
  push: ReturnType<typeof useMobilePush>;
  onNavigate: (section: ProfileSection) => void;
  onLogout: () => void;
}) {
  const styles = useProfileStyles(theme);
  const loadProfile = useCallback(() => getProfile(api), [api]);
  const profile = useProfileResource(loadProfile);
  const name = profile.data?.name?.trim();
  const phone = phoneDisplay(profile.data?.phone);
  const [error, setError] = useState(false);
  return (
    <ProfileScroll styles={styles}>
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.groupTitle}>Аккаунт</Text>
        {name ? <Text style={styles.body}>{name}</Text> : null}
        {phone ? <View>
          <Text style={styles.muted}>Номер телефона</Text>
          <Text style={styles.body}>{phone}</Text>
        </View> : null}
        <ProfileLoadState {...profile} styles={styles} />
      </View>
      <View style={styles.card}>
        <View style={styles.settingsRow}>
          <View style={styles.settingsLabel}>
            <Text style={styles.groupTitle}>Уведомления</Text>
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {push.allowed === null ? 'Проверяем разрешение…' : 'Статусы заказов на этом устройстве'}
            </Text>
          </View>
          <Switch accessibilityLabel="Уведомления" value={push.allowed === true} disabled={push.allowed === null}
            trackColor={{true: theme.color + '80'}} onValueChange={() => {
              setError(false);
              void push.openSettings().catch(() => setError(true));
            }} />
        </View>
        {push.allowed && push.registered === false && (
          <Text style={styles.muted}>Уведомления временно недоступны. Статус заказа можно посмотреть в профиле.</Text>
        )}
        {error && <Text accessibilityLiveRegion="polite" style={styles.error}>Не удалось открыть настройки Android.</Text>}
      </View>
      <View style={styles.nav}>
        <ProfileLink label="Документы" onPress={() => onNavigate('documents')} styles={styles} openSection />
        <ProfileLink label="Поддержка" onPress={() => onNavigate('support')} styles={styles} openSection />
      </View>
      <View style={styles.nav}>
        <ProfileLink label="Удаление аккаунта" onPress={() => onNavigate('deletion')} styles={styles} openSection />
        <ProfileLink label="Выйти из аккаунта" onPress={onLogout} styles={styles} destructive />
      </View>
    </ProfileScroll>
  );
}

function FranchiseSection({api, theme, page, onNavigate, supportPhone}: Props & {
  page: 'documents' | 'support'; onNavigate: (section: ProfileSection) => void;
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
    <ProfileScroll styles={styles} title={page === 'documents' ? 'Документы' : 'Поддержка'}>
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

function LegalDocument({api, theme, kind}: Props & {kind: DocumentKind}) {
  const styles = useProfileStyles(theme);
  const load = useCallback(() => getDocument(api, kind), [api, kind]);
  const result = useProfileResource(load);
  const updated = dateLabel(result.data?.updated_at);
  return (
    <ProfileScroll styles={styles} title={documentTitles[kind]}>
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
