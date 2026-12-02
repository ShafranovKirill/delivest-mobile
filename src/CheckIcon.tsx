import React from 'react';
import {StyleSheet, View} from 'react-native';

export function CheckIcon({color}: {color: string}) {
  return (
    <View importantForAccessibility="no-hide-descendants" pointerEvents="none" style={styles.icon}>
      <View style={[styles.stroke, {borderColor: color}]} />
    </View>
  );
}

const styles = StyleSheet.create({
  icon: {width: 20, height: 20, alignItems: 'center', justifyContent: 'center', flexShrink: 0},
  stroke: {width: 8, height: 14, marginBottom: 3, borderBottomWidth: 2, borderRightWidth: 2,
    transform: [{rotate: '45deg'}]},
});
