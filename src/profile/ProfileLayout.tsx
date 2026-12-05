import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {BasketLoader} from '../BasketLoader';

export type AccountTheme = {color: string; dark: boolean};
type Styles = ReturnType<typeof profileStyles>;

export function useProfileResource<T>(load: () => Promise<T>) {
  const latest = useRef(0);
  const [state, setState] = useState<{data?: T; loading: boolean; error?: unknown}>({loading: true});
  const refresh = useCallback(async () => {
    const attempt = ++latest.current;
    setState(current => ({data: current.data, loading: true}));
    try {
      const data = await load();
      if (latest.current === attempt) setState({data, loading: false});
    } catch (error) {
      if (latest.current === attempt) setState(current => ({data: current.data, loading: false, error}));
    }
  }, [load]);
  useEffect(() => {
    setState({loading: true});
    void refresh();
    return () => { latest.current += 1; };
  }, [refresh]);
  return {...state, refresh};
}

export function ProfileScroll({children, styles, title}: React.PropsWithChildren<{
  styles: Styles; title?: string;
}>) {
  return (
    <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      {title ? <Text accessibilityRole="header" style={styles.heading}>{title}</Text> : null}
      {children}
    </ScrollView>
  );
}

export function ProfileLink({label, onPress, styles, destructive = false, disabled = false, openSection = false}: {
  label: string; onPress: () => void; styles: Styles; destructive?: boolean; disabled?: boolean; openSection?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{disabled}}
      disabled={disabled}
      style={[styles.link, disabled && styles.disabled]}
      onPress={onPress}>
      <Text style={[styles.linkText, openSection && styles.sectionLinkText, destructive && styles.error]}>{label}</Text>
      {openSection && <Text importantForAccessibility="no" style={styles.chevron}>›</Text>}
    </Pressable>
  );
}

export function ProfileLoadState({loading, error, refresh, styles, data, label}: {
  loading: boolean; error?: unknown; refresh: () => Promise<void>; styles: Styles; data?: unknown; label?: string;
}) {
  if (loading) return <BasketLoader label={data === undefined ? label ?? 'Загружаем данные…' : 'Обновляем…'}
    color={styles.accent.color} labelColor={styles.muted.color} compact={data !== undefined} />;
  if (!error) return null;
  return (
    <View>
      <Text accessibilityLiveRegion="polite" style={styles.error}>{data === undefined ? 'Не удалось загрузить данные.' : 'Показаны прежние данные. Обновить их не удалось.'}</Text>
      <ProfileLink label="Повторить" onPress={() => void refresh()} styles={styles} />
    </View>
  );
}

export function useProfileStyles({dark, color}: AccountTheme) {
  return useMemo(() => profileStyles(dark, color), [dark, color]);
}

function profileStyles(dark: boolean, color: string) {
  const text = dark ? '#F4EDF0' : '#262024';
  const contactText = dark ? text : '#000000';
  const muted = dark ? '#C9BBBF' : '#696268';
  const surface = dark ? '#2B2629' : '#F6F4F5';
  const border = dark ? '#473B40' : '#E5DFE1';
  return StyleSheet.create({
    scroll: {flex: 1},
    content: {paddingHorizontal: 17, paddingTop: 16, paddingBottom: 28, gap: 14},
    heading: {fontSize: 24, fontWeight: '800', color: text},
    shortcuts: {marginHorizontal: -17},
    shortcutsContent: {paddingHorizontal: 17, paddingTop: 4, paddingBottom: 8, gap: 10},
    shortcut: {width: 168, minHeight: 192, padding: 15, borderRadius: 24, gap: 12},
    shortcutBonus: {backgroundColor: dark ? '#463522' : '#F8EBD6'},
    shortcutOrders: {backgroundColor: dark ? '#2F3D34' : '#E5F0E7'},
    shortcutMethods: {backgroundColor: dark ? '#2D3748' : '#E8EDF7'},
    shortcutAddresses: {backgroundColor: dark ? '#49343B' : '#F6E8EB'},
    shortcutPressed: {opacity: 0.75},
    shortcutTitle: {marginTop: 'auto', fontSize: 21, lineHeight: 25, fontWeight: '800', color: text},
    shortcutBadge: {alignSelf: 'flex-start', borderWidth: 1, borderColor: border, borderRadius: 12,
      backgroundColor: dark ? '#FFFFFF14' : '#FFFFFF8C', paddingHorizontal: 8, paddingVertical: 4},
    shortcutBadgeText: {fontSize: 12, lineHeight: 16, fontWeight: '700', color: text},
    shortcutArt: {width: 52, height: 52, marginBottom: 8,
      borderRadius: 16, alignItems: 'center', justifyContent: 'center',
      backgroundColor: dark ? '#FFFFFF14' : '#FFFFFF8C', transform: [{rotate: '-9deg'}]},
    shortcutIcon: {width: 33, height: 33, resizeMode: 'contain'},
    shortcutSymbol: {tintColor: text},
    homeSection: {gap: 10},
    contactCard: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
    contactButton: {minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8,
      paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: surface},
    contactTitle: {color: contactText},
    contactLabel: {flexShrink: 1, color: contactText, fontSize: 15, fontWeight: '700'},
    contactIcon: {width: 16, height: 16, resizeMode: 'contain', tintColor: contactText},
    settingsRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12},
    settingsLabel: {flex: 1, gap: 3},
    promotion: {borderRadius: 20, borderWidth: 1, borderColor: border, backgroundColor: surface, padding: 14, gap: 4},
    promotionsEmpty: {paddingVertical: 18},
    promotionsEmptyArt: {alignSelf: 'center', width: 104, height: 65, marginBottom: 8, resizeMode: 'contain'},
    promotionTitle: {color: text, fontSize: 16, fontWeight: '700', lineHeight: 21},
    promotionEnd: {color: muted, fontSize: 13, marginTop: 3},
    groupTitle: {fontSize: 18, fontWeight: '800', color: text},
    body: {fontSize: 15, lineHeight: 23, color: text},
    muted: {color: muted, fontSize: 14, lineHeight: 21},
    error: {color: dark ? '#F7A4A7' : '#9A1D2D', fontSize: 14, lineHeight: 21},
    card: {borderRadius: 22, padding: 16, backgroundColor: surface, gap: 5},
    soft: {backgroundColor: dark ? '#3A252E' : '#F5E9ED'},
    nav: {overflow: 'hidden', borderRadius: 19, backgroundColor: surface, paddingHorizontal: 6},
    hero: {alignItems: 'center', paddingVertical: 22, gap: 5},
    balance: {fontSize: 44, fontWeight: '800', color: text},
    accent: {color: dark ? '#F4C4CF' : color},
    link: {minHeight: 46, paddingVertical: 10, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 10},
    linkText: {flexShrink: 1, color: dark ? '#F4C4CF' : color, fontWeight: '700', fontSize: 15},
    sectionLinkText: {color: text},
    chevron: {color: muted, fontSize: 22, marginStart: 'auto'},
    disabled: {opacity: 0.5},
    entry: {borderTopWidth: 1, borderTopColor: border, paddingVertical: 10, gap: 4},
    entryRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8},
    entryLabel: {flexShrink: 1, fontSize: 15, lineHeight: 23, color: text},
    field: {gap: 4},
    input: {color: text, borderColor: border, borderWidth: 1, borderRadius: 14, minHeight: 46, paddingHorizontal: 13, fontSize: 16},
    backdrop: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(25,10,14,.45)'},
    sheet: {maxHeight: '90%', borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: dark ? '#181518' : '#FFFFFF'},
  });
}
