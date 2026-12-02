import React, {useState} from 'react';
import {StyleSheet, Text, TextInput, View} from 'react-native';

export type AddressDetailsValues = {entrance: string; intercom: string; floor: string; apartment: string};
const details = [
  ['entrance', 'Подъезд'],
  ['intercom', 'Код двери'],
  ['floor', 'Этаж'],
  ['apartment', 'Квартира'],
] as const;

export function AddressField({label, value, onChangeText, onBlur, dark}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  onBlur?: () => void;
  dark: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const floating = focused || value.length > 0;
  const text = dark ? '#F4EDF0' : '#192132';
  const hint = dark ? '#C9BBBF' : '#64748B';
  return (
    <View style={[styles.field, {
      backgroundColor: focused ? dark ? '#181518' : '#FFFFFF' : dark ? '#26262C' : '#F9FAFB',
      borderColor: dark ? '#473B40' : '#E0E2E5',
    }]}>
      {floating ? <Text style={[styles.label, {color: hint}]}>{label}</Text> : null}
      <TextInput
        accessibilityLabel={label}
        placeholder={floating ? undefined : label}
        placeholderTextColor={hint}
        style={[styles.input, {color: text}, floating && styles.floating]}
        value={value}
        autoCorrect={false}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => {setFocused(false); onBlur?.();}}
      />
    </View>
  );
}

export function AddressDetails({value, onChange, dark}: {
  value: Partial<Record<keyof AddressDetailsValues, string | null>>;
  onChange: (field: keyof AddressDetailsValues, value: string) => void;
  dark: boolean;
}) {
  return (
    <View style={styles.grid}>
      {details.map(([field, label]) => (
        <View key={field} style={styles.detail}>
          <AddressField label={label} value={value[field] ?? ''} onChangeText={text => onChange(field, text)} dark={dark} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {minHeight: 48, borderRadius: 24, borderWidth: 1, justifyContent: 'center', paddingHorizontal: 15},
  label: {position: 'absolute', top: 4, left: 15, fontSize: 11},
  input: {minHeight: 46, fontSize: 16, padding: 0},
  floating: {paddingTop: 12},
  grid: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8},
  detail: {width: '48.5%'},
});
