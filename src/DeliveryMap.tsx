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
  height?: number;
  onSavedAddresses: () => void;
};
type NativeMapProps = ViewProps & {
  initialPoint: Point | null;
  selectedPoint: Point | null;
  onDeliveryMapReady: () => void;
  onDeliveryMapError: () => void;
  onDeliveryPointSelected: (event: NativeSyntheticEvent<Point>) => void;
};

const NativeDeliveryMap = requireNativeComponent<NativeMapProps>('DelivestDeliveryMap');
const deviceLocation = NativeModules.DelivestDeliveryLocation as {currentPoint(): Promise<Point>};

export function DeliveryMap({point, initialPoint, onSelect, color, height, onSavedAddresses}: Props) {
  const [mapStatus, setMapStatus] = useState<'loading' | 'retrying' | 'ready' | 'error'>('loading');
  const [mapAttempt, setMapAttempt] = useState(0);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const locationGeneration = useRef(0);
  const pointSelected = useRef(onSelect);
  pointSelected.current = onSelect;

  useEffect(() => {
    if (mapStatus !== 'loading') return;
    const timer = setTimeout(() => setMapStatus(mapAttempt === 0 ? 'retrying' : 'error'), 15_000);
    return () => clearTimeout(timer);
  }, [mapAttempt, mapStatus]);
  useEffect(() => {
    if (mapStatus !== 'retrying') return;
    const timer = setTimeout(() => {
      setMapAttempt(previous => previous + 1);
      setMapStatus('loading');
    }, 750);
    return () => clearTimeout(timer);
  }, [mapStatus]);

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
    <View style={[styles.frame, height === undefined ? styles.fullFrame : {height}]}>
      {mapStatus === 'error' ? (
        <View style={styles.unavailable}>
          <Text accessibilityLiveRegion="polite" style={styles.message}>
            Карта недоступна. Начните вводить адрес.
          </Text>
          <Pressable
            accessibilityRole="button"
            style={styles.retry}
            onPress={() => {
              setMapAttempt(previous => previous + 1);
              setMapStatus('loading');
            }}>
            <Text style={[styles.actionText, {color}]}>Повторить загрузку карты</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <NativeDeliveryMap
            key={mapAttempt}
            accessibilityLabel="Карта доставки"
            style={StyleSheet.absoluteFill}
            initialPoint={initialPoint}
            selectedPoint={point}
            onDeliveryMapReady={() => setMapStatus('ready')}
            onDeliveryMapError={() => setMapStatus(mapAttempt === 0 ? 'retrying' : 'error')}
            onDeliveryPointSelected={choosePoint}
          />
          {mapStatus === 'ready' ? (
            <View pointerEvents="none" style={styles.pinPosition}>
              <View style={[styles.pin, {backgroundColor: color}]}>
                <View style={styles.pinDot} />
              </View>
            </View>
          ) : (
            <View pointerEvents="none" style={styles.loading}>
              <Text accessibilityLiveRegion="polite" style={styles.message}>Загружаем карту…</Text>
            </View>
          )}
        </>
      )}
      <View style={styles.mapControls} pointerEvents="box-none">
        <Pressable accessibilityRole="button" onPress={onSavedAddresses} style={styles.saved}>
          <Text style={[styles.actionText, {color}]}>Сохранённые адреса</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Моё местоположение"
          accessibilityState={{busy: locating, disabled: locating}}
          disabled={locating}
          style={styles.locate}
          onPress={() => void locate()}>
          <View style={[styles.locationRing, {borderColor: color}]}>
            <View style={[styles.locationDot, {backgroundColor: color}]} />
          </View>
        </Pressable>
      </View>
      {locationError ? <Text accessibilityLiveRegion="polite" style={styles.locationError}>{locationError}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {overflow: 'hidden', backgroundColor: '#E8EDF2', flexShrink: 1},
  fullFrame: {minHeight: 192, flexGrow: 1},
  loading: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EFEDF0',
  },
  unavailable: {flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24},
  retry: {minHeight: 44, justifyContent: 'center'},
  pinPosition: {position: 'absolute', top: '50%', left: '50%', marginLeft: -16, marginTop: -34},
  pin: {width: 32, height: 32, borderWidth: 2, borderColor: '#FFFFFF', borderRadius: 16, borderBottomRightRadius: 4, transform: [{rotate: '45deg'}], alignItems: 'center', justifyContent: 'center'},
  pinDot: {width: 9, height: 9, borderRadius: 5, backgroundColor: '#FFFFFF'},
  mapControls: {position: 'absolute', left: 12, right: 12, bottom: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  saved: {minHeight: 44, borderRadius: 22, justifyContent: 'center', paddingHorizontal: 14, backgroundColor: '#FFFFFF', elevation: 3},
  locate: {width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF', elevation: 3},
  locationRing: {width: 18, height: 18, borderRadius: 9, borderWidth: 2, alignItems: 'center', justifyContent: 'center'},
  locationDot: {width: 6, height: 6, borderRadius: 3},
  locationError: {position: 'absolute', left: 12, right: 12, bottom: 84, padding: 8, borderRadius: 12, backgroundColor: '#FFFFFF', color: '#5D5664'},
  actionText: {fontSize: 14, fontWeight: '700'},
  message: {color: '#5D5664', lineHeight: 20},
});
