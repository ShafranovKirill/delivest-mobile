import React, {useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Animated, StyleSheet, Text, View} from 'react-native';

export function useReducedMotion() {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    let current = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', value => {
      current = false;
      setReduced(value);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then(value => {
      if (current) setReduced(value);
    }).catch(() => undefined);
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}

export function BasketLoader({label, color = '#9F1747', dark = false, compact = false, labelColor}: {
  label: string;
  color?: string;
  dark?: boolean;
  compact?: boolean;
  labelColor?: string;
}) {
  const reduced = useReducedMotion();
  const lift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const options = {useNativeDriver: true, isInteraction: false, duration: 520};
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(lift, {...options, toValue: compact ? -3 : -8}),
      Animated.timing(lift, {...options, toValue: 0}),
    ]));
    animation.start();
    return () => {
      animation.stop();
      lift.setValue(0);
    };
  }, [compact, lift, reduced]);

  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{busy: true}}
      accessibilityLiveRegion="polite" style={[styles.loader, compact && styles.compact]}>
      <Animated.Image source={require('./icons/checkout/basket-filled.png')} resizeMode="contain"
        importantForAccessibility="no" style={[
          compact ? styles.smallIcon : styles.icon,
          {tintColor: dark ? '#F4C4CF' : color, transform: [{translateY: lift}]},
        ]} />
      <Text importantForAccessibility="no"
        style={[styles.label, compact && styles.smallLabel, {color: labelColor ?? (dark ? '#F4EDF0' : '#33262D')}]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  loader: {alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 16, paddingHorizontal: 8},
  compact: {flexDirection: 'row', alignSelf: 'center', paddingVertical: 6},
  icon: {width: 56, height: 56},
  smallIcon: {width: 22, height: 22},
  label: {textAlign: 'center', fontSize: 16, fontWeight: '600'},
  smallLabel: {flexShrink: 1, fontSize: 14},
});
