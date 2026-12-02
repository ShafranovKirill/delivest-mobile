import React, {useEffect, useRef, useState} from 'react';
import {AccessibilityInfo, Image, Modal, Pressable, StatusBar, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {mediaUrl, type Product, type Story} from './storefront';
import {BasketLoader, useReducedMotion} from './BasketLoader';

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
  const [imageResult, setImageResult] = useState<{key: string; failed: boolean} | null>(null);
  const [imageAttempt, setImageAttempt] = useState(0);
  const [paused, setPaused] = useState<boolean | null>(null);
  const [screenReader, setScreenReader] = useState(true);
  const reduced = useReducedMotion();
  const [held, setHeld] = useState(false);
  const [width, setWidth] = useState(1);
  const touch = useRef({x: 0, y: 0, time: 0});
  const story = stories[index];
  const source = mediaUrl(story?.photo_url, apiUrl);
  const imageKey = `${story?.id}:${source}:${imageAttempt}`;
  const currentImageKey = useRef(imageKey);
  currentImageKey.current = imageKey;
  const loaded = !source || imageResult?.key === imageKey;
  const failed = imageResult?.key === imageKey && imageResult.failed;
  const stopped = reduced || failed || (paused ?? screenReader);
  const linked = products.find(item => item.slug === story?.product_slug && !item.stopped && item.is_active !== false);
  useEffect(() => {
    let current = true;
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', value => {
      current = false;
      setScreenReader(value);
      setPaused(null);
    });
    void AccessibilityInfo.isScreenReaderEnabled().then(value => {
      if (current) setScreenReader(value);
    }).catch(() => undefined);
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  useEffect(() => { setProgress(0); }, [imageKey]);
  useEffect(() => {
    if (loaded) return;
    const timeout = setTimeout(() => {
      if (currentImageKey.current === imageKey) setImageResult({key: imageKey, failed: true});
    }, 12_000);
    return () => clearTimeout(timeout);
  }, [imageKey, loaded]);
  useEffect(() => {
    if (!loaded || held || stopped) return;
    let last = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const delta = now - last;
      last = now;
      setProgress(value => Math.min(1, value + delta / duration));
    }, 40);
    return () => clearInterval(timer);
  }, [loaded, held, stopped, imageKey]);
  useEffect(() => {
    if (progress < 1 || stopped) return;
    setProgress(0);
    if (index + 1 < stories.length) setIndex(index + 1);
    else onClose();
  }, [progress, stopped, index, stories.length, onClose]);
  function previous() {
    if (index > 0) setIndex(index - 1);
    setProgress(0);
  }
  function next() {
    setProgress(0);
    if (index + 1 < stories.length) setIndex(index + 1);
    else onClose();
  }
  if (!story) return null;
  return (
    <Modal visible animationType={reduced ? "none" : "fade"} onRequestClose={onClose} statusBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={sheet.frame}>
        {source && !failed ? <>
          <Image source={{uri: source}} style={sheet.backdrop} blurRadius={20} resizeMode="cover" />
          <Image key={imageKey} source={{uri: source}} style={sheet.image} resizeMode="contain"
            onLoad={() => {if (currentImageKey.current === imageKey) setImageResult({key: imageKey, failed: false});}}
            onError={() => {if (currentImageKey.current === imageKey) setImageResult({key: imageKey, failed: true});}} />
        </> : <Text style={sheet.fallback}>{story.text || 'История'}</Text>}
        <View importantForAccessibility="no" style={sheet.gesture} onLayout={event => setWidth(event.nativeEvent.layout.width)}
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
          <View importantForAccessibility="no-hide-descendants" style={sheet.segments}>
            {stories.map((item, position) => <View key={item.id} style={sheet.track}>
              <View style={[sheet.fill, {width: `${(position < index ? 1 : position > index ? 0 : reduced ? 1 : progress) * 100}%`}]} />
            </View>)}
          </View>
          <View style={sheet.toolbar}>
            <View style={sheet.controls}>
              <Pressable accessibilityRole="button" accessibilityLabel="Предыдущая история" disabled={index === 0}
                accessibilityState={{disabled: index === 0}} style={[sheet.close, index === 0 && sheet.disabled]} onPress={previous}>
                <Text style={sheet.closeText}>‹</Text>
              </Pressable>
              {!reduced && !failed ? <Pressable accessibilityRole="button" accessibilityLabel={stopped ? 'Продолжить показ' : 'Приостановить показ'}
                style={sheet.close} onPress={() => setPaused(!stopped)}>
                <Text style={sheet.pauseText}>{stopped ? '▶' : 'Ⅱ'}</Text>
              </Pressable> : null}
              {index + 1 < stories.length ? <Pressable accessibilityRole="button" accessibilityLabel="Следующая история"
                style={sheet.close} onPress={next}>
                <Text style={sheet.closeText}>›</Text>
              </Pressable> : null}
            </View>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Закрыть историю" style={sheet.close}>
              <Text style={sheet.closeText}>×</Text>
            </Pressable>
          </View>
        </SafeAreaView>
        <SafeAreaView style={sheet.bottom} edges={['bottom']} pointerEvents="box-none">
          {failed ? (
            <Pressable accessibilityRole="button" onPress={() => setImageAttempt(attempt => attempt + 1)} style={sheet.retry}>
              <Text style={sheet.title}>Не удалось загрузить фото</Text>
              <Text style={sheet.retryLabel}>Повторить</Text>
            </Pressable>
          ) : null}
          {!!story.text && !!source && !failed && <Text style={sheet.title}>{story.text}</Text>}
          {linked && <Pressable accessibilityRole="button" onPress={() => {onClose(); onProduct(linked);}} style={sheet.cta}>
            <Text style={sheet.ctaText}>К блюду</Text>
          </Pressable>}
        </SafeAreaView>
        {!loaded ? <View pointerEvents="none" style={sheet.loading}><BasketLoader label="Загружаем историю…" dark /></View> : null}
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
  toolbar: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12},
  controls: {flexDirection: 'row', gap: 8},
  disabled: {opacity: 0.45},
  pauseText: {color: '#fff', fontSize: 20, fontWeight: '700'},
  close: {width: 46, height: 46, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0008', borderRadius: 23},
  closeText: {color: '#fff', fontSize: 30, lineHeight: 34},
  bottom: {position: 'absolute', bottom: 0, left: 0, right: 0, padding: 20, gap: 16},
  title: {color: '#fff', fontSize: 20, fontWeight: '700'},
  retry: {minHeight: 48, paddingVertical: 6, gap: 4},
  retryLabel: {color: '#fff', fontSize: 16, textDecorationLine: 'underline'},
  cta: {backgroundColor: '#fff', borderRadius: 28, padding: 15, alignItems: 'center'},
  ctaText: {color: '#111', fontWeight: '700'},
  loading: {position: 'absolute', alignSelf: 'center'},
});
