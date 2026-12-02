import React, {useEffect, useRef, useState} from 'react';
import {Image, Modal, Pressable, StatusBar, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {mediaUrl, type Product, type Story} from './storefront';

type Props = {
  stories: Story[];
  initialIndex: number;
  apiUrl: string;
  products: Product[];
  onClose: () => void;
  onProduct: (product: Product) => void;
};
const duration = 6000;
export function StoryViewer({stories, initialIndex, apiUrl, products, onClose, onProduct}: Props) {
  const [index, setIndex] = useState(initialIndex);
  const [progress, setProgress] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [held, setHeld] = useState(false);
  const [width, setWidth] = useState(1);
  const touch = useRef({x: 0, y: 0, time: 0});
  const story = stories[index];
  const source = mediaUrl(story?.photo_url, apiUrl);
  const linked = products.find(item => item.slug === story?.product_slug && !item.stopped && item.is_active !== false);
  useEffect(() => {
    setProgress(0);
    setFailed(false);
    setLoaded(!source);
  }, [story?.id, source]);
  useEffect(() => {
    if (!loaded || held) return;
    let last = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const delta = now - last;
      last = now;
      setProgress(value => Math.min(1, value + delta / duration));
    }, 40);
    return () => clearInterval(timer);
  }, [loaded, held, index]);
  useEffect(() => {
    if (progress < 1) return;
    if (index + 1 < stories.length) setIndex(index + 1);
    else onClose();
  }, [progress]);
  function previous() {
    if (index > 0) setIndex(index - 1);
    else setProgress(0);
  }
  function next() {
    if (index + 1 < stories.length) setIndex(index + 1);
    else onClose();
  }
  if (!story) return null;
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={sheet.frame}>
        {source && !failed ? <>
          <Image source={{uri: source}} style={sheet.backdrop} blurRadius={20} resizeMode="cover" />
          <Image key={story.id} source={{uri: source}} style={sheet.image} resizeMode="contain"
            onLoad={() => setLoaded(true)} onError={() => {setFailed(true); setLoaded(true);}} />
        </> : <Text style={sheet.fallback}>{story.text || 'История'}</Text>}
        <View style={sheet.gesture} onLayout={event => setWidth(event.nativeEvent.layout.width)}
          onStartShouldSetResponder={() => true}
          onResponderGrant={event => {
            touch.current = {x: event.nativeEvent.locationX, y: event.nativeEvent.pageY, time: Date.now()};
            setHeld(true);
          }}
          onResponderRelease={event => {
            setHeld(false);
            const dx = event.nativeEvent.locationX - touch.current.x;
            const dy = event.nativeEvent.pageY - touch.current.y;
            if (dy > 80) onClose();
            else if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) dx < 0 ? next() : previous();
            else if (Date.now() - touch.current.time < 250 && Math.abs(dy) < 10) {
              touch.current.x % width < width / 3 ? previous() : next();
            }
          }}
          onResponderTerminate={() => setHeld(false)} />
        <SafeAreaView style={sheet.top} edges={['top']} pointerEvents="box-none">
          <View style={sheet.segments}>
            {stories.map((item, position) => <View key={item.id} style={sheet.track}>
              <View style={[sheet.fill, {width: `${(position < index ? 1 : position > index ? 0 : progress) * 100}%`}]} />
            </View>)}
          </View>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Закрыть историю" style={sheet.close}>
            <Text style={sheet.closeText}>×</Text>
          </Pressable>
        </SafeAreaView>
        <SafeAreaView style={sheet.bottom} edges={['bottom']} pointerEvents="box-none">
          {!!story.text && !failed && <Text style={sheet.title}>{story.text}</Text>}
          {linked && <Pressable accessibilityRole="button" onPress={() => {onClose(); onProduct(linked);}} style={sheet.cta}>
            <Text style={sheet.ctaText}>К блюду</Text>
          </Pressable>}
        </SafeAreaView>
        {!loaded && <Text style={sheet.loading}>Загружаем историю…</Text>}
      </View>
    </Modal>
  );
}
const sheet = StyleSheet.create({
  frame: {flex: 1, backgroundColor: '#000', justifyContent: 'center'},
  backdrop: {...StyleSheet.absoluteFill, opacity: 0.55},
  image: {...StyleSheet.absoluteFill},
  fallback: {color: '#fff', fontSize: 24, fontWeight: '700', textAlign: 'center', padding: 32},
  gesture: {...StyleSheet.absoluteFill},
  top: {position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 12, paddingTop: 10},
  segments: {flexDirection: 'row', gap: 4},
  track: {flex: 1, height: 3, borderRadius: 2, backgroundColor: '#ffffff66', overflow: 'hidden'},
  fill: {height: 3, backgroundColor: '#fff'},
  close: {alignSelf: 'flex-end', width: 42, height: 42, marginTop: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0008', borderRadius: 21},
  closeText: {color: '#fff', fontSize: 30, lineHeight: 34},
  bottom: {position: 'absolute', bottom: 0, left: 0, right: 0, padding: 20, gap: 16},
  title: {color: '#fff', fontSize: 20, fontWeight: '700'},
  cta: {backgroundColor: '#fff', borderRadius: 28, padding: 15, alignItems: 'center'},
  ctaText: {color: '#111', fontWeight: '700'},
  loading: {position: 'absolute', alignSelf: 'center', color: '#fff'},
});
