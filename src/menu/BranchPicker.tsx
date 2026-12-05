import React, {useRef} from 'react';
import {Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {CheckIcon} from '../CheckIcon';
import type {Branch} from '../storefront';
import type {StorefrontStyles} from './styles';

const AnimatedSafeAreaView = Animated.createAnimatedComponent(SafeAreaView);

type Props = {
  open: boolean;
  branchId: string | null;
  branches: Branch[];
  color: string;
  styles: StorefrontStyles;
  onSelect: (id: string) => void;
  onClose: () => void;
};

export function BranchPicker({open, branchId, branches, color, styles, onSelect, onClose}: Props) {
  const {height: windowHeight} = useWindowDimensions();
  const branchSheetOffset = useRef(new Animated.Value(windowHeight)).current;
  function animateBranchPicker(open: boolean) {
    Animated.timing(branchSheetOffset, {
      toValue: open ? 0 : windowHeight,
      duration: open ? 260 : 200,
      easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({finished}) => {if (finished && !open) onClose();});
  }

  return (
    <Modal visible={open} transparent animationType="none"
      onShow={() => {branchSheetOffset.setValue(windowHeight); animateBranchPicker(true);}} onRequestClose={() => animateBranchPicker(false)}>
      <View style={styles.modalScrim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => animateBranchPicker(false)} accessibilityLabel="Закрыть список филиалов" />
        <AnimatedSafeAreaView style={[styles.branchSheet, {transform: [{translateY: branchSheetOffset}]}]} edges={['bottom']}>
          <View style={styles.grab} />
          <Text accessibilityRole="header" style={styles.sheetTitle}>Выберите филиал</Text>
          <ScrollView>
            {branches.filter(item => item.is_active !== false).map(item => (
              <Pressable key={item.id} accessibilityRole="button"
                accessibilityState={{selected: item.id === branchId}}
                accessibilityLabel={`${item.name}${item.branch_info?.address ? `, ${item.branch_info.address}` : ''}`}
                onPress={() => {onSelect(item.id); animateBranchPicker(false);}}
                style={styles.branchRow}>
                <View><Text style={styles.branchRowName}>{item.name}</Text>
                  {!!item.branch_info?.address && <Text style={styles.muted}>{item.branch_info.address}</Text>}</View>
                {item.id === branchId && <CheckIcon color={color} />}
              </Pressable>
            ))}
          </ScrollView>
        </AnimatedSafeAreaView>
      </View>
    </Modal>
  );
}
