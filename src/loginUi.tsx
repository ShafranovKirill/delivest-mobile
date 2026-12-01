import React from 'react';
import {Image, Pressable, StyleSheet, Text, View} from 'react-native';

export function formatPhone(digits: string) {
  const local = digits.length === 11 && /^[78]/.test(digits) ? digits.slice(1) : digits;
  const [area, exchange, first, last] = [
    local.slice(0, 3),
    local.slice(3, 6),
    local.slice(6, 8),
    local.slice(8, 10),
  ];
  if (!area) {
    return '';
  }
  return (
    '(' + area + (exchange ? ') ' + exchange : '') + (first ? '-' + first : '') + (last ? '-' + last : '')
  );
}

export function Brand({name}: {name: string}) {
  return (
    <View style={styles.brand}>
      <Image source={{uri: 'stage_logo'}} style={styles.brandLogo} />
      <Text style={styles.brandName}>{name}</Text>
    </View>
  );
}

export function PrimaryButton({
  label,
  color,
  onPress,
  disabled = false,
}: {
  label: string;
  color: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{disabled}}
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [
        styles.button,
        {backgroundColor: color},
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

export const styles = StyleSheet.create({
  screen: {flex: 1},
  loginContent: {flexGrow: 1},
  brandBackground: {
    flexGrow: 1,
    minHeight: 178,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 36,
    marginBottom: -24,
  },
  brand: {alignItems: 'center', paddingBottom: 24},
  brandLogo: {width: 108, height: 108},
  brandName: {fontSize: 24, fontWeight: '700', textAlign: 'center', color: '#211C1D'},
  sheet: {
    paddingHorizontal: 24,
    paddingTop: 14,
    paddingBottom: 20,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    gap: 16,
  },
  handle: {
    backgroundColor: '#989DA6',
    borderRadius: 2,
    height: 4,
    width: 40,
    alignSelf: 'center',
    marginBottom: 4,
  },
  title: {fontSize: 20, fontWeight: '700', letterSpacing: -0.3},
  hint: {fontSize: 14, lineHeight: 21, color: '#575761'},
  phoneField: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    borderWidth: 1.5,
    borderRadius: 16,
    gap: 7,
  },
  phonePrefix: {fontSize: 18, fontWeight: '600'},
  phoneInput: {flex: 1, minHeight: 53, fontSize: 18, fontWeight: '600', paddingHorizontal: 0},
  fieldError: {fontSize: 13, color: '#A82735'},
  button: {alignItems: 'center', justifyContent: 'center', minHeight: 56, borderRadius: 16, padding: 12},
  buttonText: {fontWeight: '700', fontSize: 15, color: '#FFFFFF', textAlign: 'center'},
  pressed: {opacity: 0.84},
  disabled: {opacity: 0.56},
  note: {fontSize: 12, lineHeight: 18, color: '#575761', textAlign: 'center'},
  header: {paddingVertical: 14, paddingHorizontal: 20, borderBottomWidth: 1, borderColor: '#E8E4E4'},
  content: {flex: 1, padding: 24, gap: 10},
  navigation: {flexDirection: 'row', borderTopWidth: 1, borderColor: '#E8E4E4', padding: 6},
  tab: {flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 4},
  tabIcon: {width: 24, height: 24},
  tabLabel: {fontSize: 12, fontWeight: '600', textAlign: 'center'},
  action: {alignItems: 'center', justifyContent: 'center', minHeight: 48, alignSelf: 'center'},
  actionText: {fontSize: 15, fontWeight: '600'},
});
