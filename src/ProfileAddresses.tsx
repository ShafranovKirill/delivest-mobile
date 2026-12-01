import React, {useCallback, useRef, useState} from 'react';
import {Alert, Modal, ScrollView, Text, TextInput, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import type {ApiRequest} from './diagnosticsApi';
import {suggestionsFor, type Address} from './fulfillment';
import {addressTitle, deleteProfileAddress, getProfileAddresses, saveProfileAddress, type ProfileAddress} from './profile';
import {ProfileLink, ProfileLoadState, ProfileScroll, useProfileResource, useProfileStyles, type AccountTheme} from './ProfileLayout';

const fields = [
  {name: 'label', title: 'Название', max: 30},
  {name: 'city', title: 'Город', max: 100},
  {name: 'street', title: 'Улица', max: 150},
  {name: 'house', title: 'Дом', max: 20},
  {name: 'apartment', title: 'Квартира', max: 20},
  {name: 'entrance', title: 'Подъезд', max: 2},
  {name: 'floor', title: 'Этаж', max: 2},
  {name: 'intercom', title: 'Домофон', max: 50},
  {name: 'comment', title: 'Комментарий курьеру', max: 255},
] as const;
type Field = (typeof fields)[number]['name'];
const addressFields: Field[] = ['city', 'street', 'house'];

function emptyAddress(): ProfileAddress {
  return {latitude: null, longitude: null};
}

function replaceField(address: ProfileAddress, key: Field, value: string): ProfileAddress {
  if (!addressFields.includes(key)) return {...address, [key]: value};
  // A manually changed street, house, or city invalidates the resolved location.
  return {
    ...address,
    [key]: value,
    latitude: null,
    longitude: null,
    formatted: null,
    fias_id: null,
    postal_code: null,
    district: null,
    geo_precision: null,
  };
}

function AddressEditor({api, theme, address, onClose, onSaved}: {
  api: ApiRequest; theme: AccountTheme; address: ProfileAddress; onClose: () => void; onSaved: () => void;
}) {
  const styles = useProfileStyles(theme);
  const [draft, setDraft] = useState(address);
  const [lookup, setLookup] = useState('');
  const [suggestions, setSuggestions] = useState<Address[]>([]);
  const [lookupError, setLookupError] = useState('');
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef(0);
  const pending = useRef(false);

  async function search() {
    const current = ++attempt.current;
    setSearching(true);
    setSuggestions([]);
    setLookupError('');
    try {
      const results = await suggestionsFor(api, lookup);
      if (current !== attempt.current) return;
      setSuggestions(results.filter(result => result.street && result.house));
      if (!results.some(result => result.street && result.house)) setLookupError('Уточните улицу и номер дома.');
    } catch {
      if (current === attempt.current) setLookupError('Подсказки недоступны. Адрес можно ввести вручную.');
    } finally {
      if (current === attempt.current) setSearching(false);
    }
  }

  function selectAddress(result: Address) {
    const {id: _id, label, latitude, longitude, city, street, house, formatted, fias_id, postal_code, district, geo_precision} = result;
    setDraft(current => ({...current, latitude, longitude, city, street, house, formatted: formatted || label, fias_id, postal_code, district, geo_precision}));
    setLookup(label);
    setSuggestions([]);
  }

  async function save() {
    if (pending.current) return;
    if (!draft.street?.trim()) {
      setError('Укажите улицу.');
      return;
    }
    const normalized = {...draft};
    for (const {name} of fields) normalized[name] = draft[name]?.trim() || null;
    normalized.formatted = addressTitle(normalized);
    pending.current = true;
    setError('');
    setSaving(true);
    try {
      await saveProfileAddress(api, normalized);
      onSaved();
    } catch {
      setError('Не удалось сохранить адрес. Проверьте поля и повторите.');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => {if (!pending.current) onClose();}}>
      <View style={styles.backdrop}>
        <SafeAreaView style={styles.sheet} edges={['bottom']}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            <Text accessibilityRole="header" style={styles.heading}>{address.id ? 'Изменить адрес' : 'Новый адрес'}</Text>
            <View style={styles.field}>
              <Text style={styles.body}>Найти адрес</Text>
              <TextInput accessibilityLabel="Найти адрес" style={styles.input} value={lookup} editable={!saving}
                onChangeText={value => {
                  attempt.current += 1;
                  setLookup(value);
                  setSearching(false);
                  setLookupError('');
                  setSuggestions([]);
                }}
                onSubmitEditing={() => {if (!saving && lookup.trim().length >= 3) void search();}} returnKeyType="search" />
              <ProfileLink label={searching ? 'Ищем…' : 'Показать подсказки'} onPress={() => void search()} styles={styles}
                disabled={saving || searching || lookup.trim().length < 3} />
              {lookupError ? <Text style={styles.muted}>{lookupError}</Text> : null}
              {suggestions.slice(0, 5).map((result, index) => (
                <ProfileLink label={result.label} key={result.label + index} onPress={() => selectAddress(result)} styles={styles} disabled={saving} />
              ))}
            </View>
            {fields.map(({name, title, max}) => (
              <View style={styles.field} key={name}>
                <Text style={styles.body}>{title}</Text>
                <TextInput accessibilityLabel={title} style={styles.input} maxLength={max} value={draft[name] ?? ''}
                  onChangeText={value => setDraft(current => replaceField(current, name, value))}
                  editable={!saving} />
              </View>
            ))}
            {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
            <ProfileLink label={saving ? 'Сохраняем…' : 'Сохранить адрес'} onPress={() => void save()} styles={styles} disabled={saving} />
            <ProfileLink label="Отмена" onPress={onClose} styles={styles} disabled={saving} />
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

export function ProfileAddresses({api, theme, onBack}: {api: ApiRequest; theme: AccountTheme; onBack: () => void}) {
  const styles = useProfileStyles(theme);
  const load = useCallback(() => getProfileAddresses(api), [api]);
  const result = useProfileResource(load);
  const [editor, setEditor] = useState<ProfileAddress | null>(null);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState('');
  const pendingDelete = useRef(false);

  function remove(address: ProfileAddress) {
    if (pendingDelete.current || !address.id) return;
    const id = address.id;
    Alert.alert('Удалить адрес?', addressTitle(address), [
      {text: 'Отмена', style: 'cancel'},
      {text: 'Удалить', style: 'destructive', onPress: () => {
        if (pendingDelete.current) return;
        pendingDelete.current = true;
        setRemoving(true);
        setError('');
        void deleteProfileAddress(api, id).then(result.refresh, () => {
          setError('Не удалось удалить адрес.');
        }).finally(() => {
          pendingDelete.current = false;
          setRemoving(false);
        });
      }},
    ]);
  }

  return (
    <>
      <ProfileScroll styles={styles} title="Мои адреса" onBack={onBack}>
        <ProfileLoadState {...result} styles={styles} />
        {result.data?.length === 0 && <Text style={styles.muted}>У вас пока нет сохранённых адресов.</Text>}
        {result.data?.map(address => (
          <View style={styles.card} key={address.id}>
            <Text style={styles.groupTitle}>{address.label || addressTitle(address)}</Text>
            {address.label && <Text style={styles.body}>{addressTitle(address)}</Text>}
            {address.apartment && <Text style={styles.muted}>Квартира {address.apartment}</Text>}
            <ProfileLink label="Изменить" onPress={() => {setError(''); setEditor(address);}} styles={styles} disabled={removing} />
            <ProfileLink label="Удалить" onPress={() => remove(address)} styles={styles} disabled={removing} destructive />
          </View>
        ))}
        <ProfileLink label="Добавить адрес" onPress={() => {setError(''); setEditor(emptyAddress());}} styles={styles} disabled={removing} />
        {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
      </ProfileScroll>
      {editor && (
        <AddressEditor api={api} theme={theme} address={editor} onClose={() => setEditor(null)}
          onSaved={() => {setEditor(null); void result.refresh();}} />
      )}
    </>
  );
}
