import React, {useEffect, useRef, useState} from 'react';
import {
  NativeModules,
  PermissionsAndroid,
  Pressable,
  requireNativeComponent,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type {NativeSyntheticEvent, ViewProps} from 'react-native';

type Point = {latitude: number; longitude: number};
type Props = {
  point: Point | null;
  initialPoint: Point | null;
  onSelect: (point: Point) => void;
  color: string;
};
type NativeMapProps = ViewProps & {
  initialPoint: Point | null;
  selectedPoint: Point | null;
  markerColor: string;
  onDeliveryMapReady: () => void;
  onDeliveryMapError: () => void;
  onDeliveryPointSelected: (event: NativeSyntheticEvent<Point>) => void;
};

const NativeDeliveryMap = requireNativeComponent<NativeMapProps>('DelivestDeliveryMap');
const deviceLocation = NativeModules.DelivestDeliveryLocation as {currentPoint(): Promise<Point>};

export function DeliveryMap({point, initialPoint, onSelect, color}: Props) {
  const [mapStatus, setMapStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [mapAttempt, setMapAttempt] = useState(0);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const locationGeneration = useRef(0);
  const pointSelected = useRef(onSelect);
  pointSelected.current = onSelect;

  useEffect(() => {
    if (mapStatus !== 'loading') return;
    const timer = setTimeout(() => setMapStatus('error'), 15_000);
    return () => clearTimeout(timer);
  }, [mapAttempt, mapStatus]);

  useEffect(() => () => {
    locationGeneration.current++;
  }, []);

  useEffect(() => {
    locationGeneration.current++;
    setLocationError('');
    setLocating(false);
  }, [initialPoint?.latitude, initialPoint?.longitude, point?.latitude, point?.longitude]);

  async function locate() {
    const current = ++locationGeneration.current;
    setLocationError('');
    setLocating(true);
    try {
      const {ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION} = PermissionsAndroid.PERMISSIONS;
      const granted = await PermissionsAndroid.requestMultiple([
        ACCESS_FINE_LOCATION,
        ACCESS_COARSE_LOCATION,
      ]);
      if (current !== locationGeneration.current) return;
      if (
        granted[ACCESS_FINE_LOCATION] !== PermissionsAndroid.RESULTS.GRANTED &&
        granted[ACCESS_COARSE_LOCATION] !== PermissionsAndroid.RESULTS.GRANTED
      ) {
        setLocationError('Доступ к местоположению не разрешён. Выберите точку или введите адрес.');
        return;
      }
      const selected = await deviceLocation.currentPoint();
      if (current === locationGeneration.current) pointSelected.current(selected);
    } catch {
      if (current === locationGeneration.current) {
        setLocationError('Не удалось определить местоположение. Выберите точку или введите адрес.');
      }
    } finally {
      if (current === locationGeneration.current) setLocating(false);
    }
  }

  function choosePoint(event: NativeSyntheticEvent<Point>) {
    locationGeneration.current++;
    setLocating(false);
    setLocationError('');
    onSelect(event.nativeEvent);
  }

  return (
    <View style={styles.container}>
      {mapStatus === 'error' ? (
        <View style={styles.unavailable}>
          <Text accessibilityLiveRegion="polite" style={styles.message}>
            Карта недоступна. Начните вводить адрес.
          </Text>
          <Pressable
            accessibilityRole="button"
            style={styles.action}
            onPress={() => {
              setMapAttempt(previous => previous + 1);
              setMapStatus('loading');
            }}>
            <Text style={{color}}>Повторить загрузку карты</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.frame}>
          <NativeDeliveryMap
            key={mapAttempt}
            accessibilityLabel="Карта доставки"
            style={StyleSheet.absoluteFill}
            initialPoint={initialPoint}
            selectedPoint={point}
            markerColor={color}
            onDeliveryMapReady={() => setMapStatus('ready')}
            onDeliveryMapError={() => setMapStatus('error')}
            onDeliveryPointSelected={choosePoint}
          />
          {mapStatus === 'loading' && (
            <View pointerEvents="none" style={styles.loading}>
              <Text accessibilityLiveRegion="polite" style={styles.message}>Загружаем карту…</Text>
            </View>
          )}
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{busy: locating, disabled: locating}}
        disabled={locating}
        style={styles.action}
        onPress={() => void locate()}>
        <Text style={{color}}>{locating ? 'Определяем местоположение…' : 'Моё местоположение'}</Text>
      </Pressable>
      {locationError ? (
        <Text accessibilityLiveRegion="polite" style={styles.message}>{locationError}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {gap: 4},
  frame: {height: 230, overflow: 'hidden', borderRadius: 16, backgroundColor: '#EFEDF0'},
  loading: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EFEDF0',
  },
  unavailable: {padding: 12, borderRadius: 16, backgroundColor: '#EFEDF0'},
  action: {alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 2},
  message: {color: '#5D5664', lineHeight: 20},
});
