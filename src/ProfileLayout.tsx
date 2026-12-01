import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';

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

export function ProfileScroll({children, styles, title, onBack}: React.PropsWithChildren<{
  styles: Styles; title: string; onBack?: () => void;
}>) {
  return (
    <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      {onBack && <ProfileLink label="‹ Профиль" onPress={onBack} styles={styles} />}
      <Text accessibilityRole="header" style={styles.heading}>{title}</Text>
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
      <Text style={[styles.linkText, destructive && styles.error]}>{label}</Text>
      {openSection && <Text importantForAccessibility="no" style={styles.chevron}>›</Text>}
    </Pressable>
  );
}

export function ProfileLoadState({loading, error, refresh, styles}: {
  loading: boolean; error?: unknown; refresh: () => Promise<void>; styles: Styles;
}) {
  if (loading) return <Text accessibilityLiveRegion="polite" style={styles.muted}>Загружаем…</Text>;
  if (!error) return null;
  return (
    <View>
      <Text accessibilityLiveRegion="polite" style={styles.error}>Не удалось загрузить данные.</Text>
      <ProfileLink label="Повторить" onPress={() => void refresh()} styles={styles} />
    </View>
  );
}

export function useProfileStyles({dark, color}: AccountTheme) {
  return useMemo(() => profileStyles(dark, color), [dark, color]);
}

function profileStyles(dark: boolean, color: string) {
  const text = dark ? '#F4EDF0' : '#262024';
  const muted = dark ? '#C9BBBF' : '#696268';
  const surface = dark ? '#2B2629' : '#F6F4F5';
  const border = dark ? '#473B40' : '#E5DFE1';
  return StyleSheet.create({
    scroll: {flex: 1},
    content: {paddingHorizontal: 17, paddingTop: 16, paddingBottom: 28, gap: 14},
    heading: {fontSize: 24, fontWeight: '800', color: text},
    groupTitle: {fontSize: 18, fontWeight: '800', color: text},
    body: {fontSize: 15, lineHeight: 23, color: text},
    muted: {color: muted, fontSize: 14, lineHeight: 21},
    error: {color: dark ? '#F7A4A7' : '#9A1D2D', fontSize: 14, lineHeight: 21},
    card: {borderRadius: 22, padding: 16, backgroundColor: surface, gap: 5},
    outline: {backgroundColor: 'transparent', borderColor: border, borderWidth: 1},
    soft: {backgroundColor: dark ? '#3A252E' : '#F5E9ED'},
    nav: {overflow: 'hidden', borderRadius: 19, backgroundColor: surface, paddingHorizontal: 6},
    hero: {alignItems: 'center', paddingVertical: 22, gap: 5},
    balance: {fontSize: 44, fontWeight: '800', color: text},
    accent: {color: dark ? '#F4C4CF' : color},
    link: {minHeight: 46, paddingVertical: 10, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 10},
    linkText: {flexShrink: 1, color: dark ? '#F4C4CF' : color, fontWeight: '700', fontSize: 15},
    chevron: {color: muted, fontSize: 22, marginStart: 'auto'},
    disabled: {opacity: 0.5},
    inlineActions: {flexDirection: 'row', flexWrap: 'wrap'},
    entry: {borderTopWidth: 1, borderTopColor: border, paddingVertical: 10, gap: 4},
    entryRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8},
    entryLabel: {flexShrink: 1, fontSize: 15, lineHeight: 23, color: text},
    field: {gap: 4},
    input: {color: text, borderColor: border, borderWidth: 1, borderRadius: 14, minHeight: 46, paddingHorizontal: 13, fontSize: 16},
    backdrop: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(25,10,14,.45)'},
    sheet: {maxHeight: '90%', borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: dark ? '#181518' : '#FFFFFF'},
  });
}
