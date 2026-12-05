import React, {useEffect, useRef, useState} from 'react';
import {
  NativeModules,
  Image,
  PermissionsAndroid,
  Pressable,
  requireNativeComponent,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type {NativeSyntheticEvent, ViewProps} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {BasketLoader} from '../BasketLoader';

type Point = {latitude: number; longitude: number};
type PickupMarker = Point & {id: string};
type Props = {
  point: Point | null;
  initialPoint: Point | null;
  onSelect?: (point: Point) => void;
  color: string;
  compact?: boolean;
  dark?: boolean;
  caption?: React.ReactNode;
  savedAddress?: boolean;
  locked?: boolean;
  pickupMarkers?: PickupMarker[];
  selectedBranchId?: string | null;
  onSelectBranch?: (id: string) => void;
  onZoomChange?: (zoom: number) => void;
  attributionTopInset: number;
};
type NativeMapProps = ViewProps & {
  initialPoint: Point | null;
  selectedPoint: Point | null;
  interactive: boolean;
  gesturesEnabled: boolean;
  pickupMarkers?: PickupMarker[];
  selectedBranchId?: string | null;
  markerColor: string;
  topInset: number;
  onDeliveryMapReady: () => void;
  onDeliveryMapError: () => void;
  onDeliveryPointSelected: (event: NativeSyntheticEvent<Point>) => void;
  onPickupBranchSelected: (event: NativeSyntheticEvent<{id: string}>) => void;
  onDeliveryMapZoomChanged: (event: NativeSyntheticEvent<{zoom: number}>) => void;
};

const NativeDeliveryMap = requireNativeComponent<NativeMapProps>('DelivestDeliveryMap');
const deviceLocation = NativeModules.DelivestDeliveryLocation as {currentPoint(): Promise<Point>};

export function DeliveryMap({point, initialPoint, onSelect, color, compact, dark, caption, savedAddress, locked,
  pickupMarkers, selectedBranchId, onSelectBranch, onZoomChange, attributionTopInset}: Props) {
  const {top} = useSafeAreaInsets();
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
      if (current === locationGeneration.current) pointSelected.current?.(selected);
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
    onSelect?.(event.nativeEvent);
  }

  return (
    <View style={[styles.frame, compact && styles.compactFrame]}>
      {mapStatus === 'error' ? (
        <View style={styles.unavailable}>
          <Text accessibilityLiveRegion="polite" style={styles.message}>
            {onSelect || savedAddress ? 'Карта доставки недоступна.' : 'Карта филиала недоступна.'}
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
            accessibilityLabel={savedAddress ? 'Выбранный адрес на карте' : onSelect ? 'Карта доставки' : 'Выбранный филиал на карте'}
            style={StyleSheet.absoluteFill}
            initialPoint={initialPoint}
            selectedPoint={point}
            interactive={!!onSelect}
            gesturesEnabled={!locked}
            pickupMarkers={pickupMarkers}
            selectedBranchId={selectedBranchId}
            markerColor={color}
            topInset={Math.max(top, attributionTopInset)}
            onDeliveryMapReady={() => setMapStatus('ready')}
            onDeliveryMapError={() => setMapStatus(mapAttempt === 0 ? 'retrying' : 'error')}
            onDeliveryPointSelected={choosePoint}
            onPickupBranchSelected={event => onSelectBranch?.(event.nativeEvent.id)}
            onDeliveryMapZoomChanged={event => onZoomChange?.(event.nativeEvent.zoom)}
          />
          {mapStatus === 'ready' ? savedAddress && point ? (
            <View pointerEvents="none" style={[styles.homePosition, {backgroundColor: color + '2E'}]}>
              <View style={[styles.homePin, {backgroundColor: color}]}>
                <Image source={require('../icons/storefront/address-home.png')} style={styles.homeIcon} />
              </View>
            </View>
          ) : onSelect ? (
            <View pointerEvents="none" style={styles.pinPosition}>
              <View style={[styles.pin, {backgroundColor: color}]}>
                <View style={styles.pinDot} />
              </View>
            </View>
          ) : null : (
            <View pointerEvents="none" style={[styles.loading, dark && styles.darkLoading]}>
              <BasketLoader label="Загружаем карту…" color={color} dark={dark} compact={compact} />
            </View>
          )}
        </>
      )}
      {onSelect || caption ? <View style={[styles.mapControls, compact && styles.compactControls]} pointerEvents="box-none">
        <View style={styles.mapCaption} pointerEvents="box-none">
          {locationError ? <Text accessibilityLiveRegion="polite" style={styles.locationError}>{locationError}</Text> : caption}
        </View>
        {onSelect ? <Pressable
          accessibilityRole="button"
          accessibilityLabel="Моё местоположение"
          accessibilityState={{busy: locating, disabled: locating}}
          disabled={locating}
          style={styles.locate}
          onPress={() => void locate()}>
          <View style={[styles.locationRing, {borderColor: color}]}>
            <View style={[styles.locationDot, {backgroundColor: color}]} />
          </View>
        </Pressable> : null}
      </View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {overflow: 'hidden', backgroundColor: '#E8EDF2', minHeight: 120, flex: 1},
  compactFrame: {minHeight: 100},
  loading: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EFEDF0',
  },
  darkLoading: {backgroundColor: '#292127'},
  unavailable: {flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24},
  retry: {minHeight: 44, justifyContent: 'center'},
  pinPosition: {position: 'absolute', top: '50%', left: '50%', marginLeft: -16, marginTop: -34},
  pin: {width: 32, height: 32, borderWidth: 2, borderColor: '#FFFFFF', borderRadius: 16, borderBottomRightRadius: 4, transform: [{rotate: '45deg'}], alignItems: 'center', justifyContent: 'center'},
  pinDot: {width: 9, height: 9, borderRadius: 5, backgroundColor: '#FFFFFF'},
  homePosition: {position: 'absolute', top: '50%', left: '50%', marginLeft: -30, marginTop: -30, width: 60, height: 60,
    borderRadius: 30, alignItems: 'center', justifyContent: 'center'},
  homePin: {width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#FFFFFF'},
  homeIcon: {width: 20, height: 20, resizeMode: 'contain', tintColor: '#FFFFFF'},
  mapControls: {position: 'absolute', left: 12, right: 12, bottom: 30, flexDirection: 'row', alignItems: 'flex-end', gap: 12},
  compactControls: {bottom: 20},
  mapCaption: {flex: 1, minWidth: 0},
  locate: {width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF', elevation: 3},
  locationRing: {width: 18, height: 18, borderRadius: 9, borderWidth: 2, alignItems: 'center', justifyContent: 'center'},
  locationDot: {width: 6, height: 6, borderRadius: 3},
  locationError: {alignSelf: 'flex-start', padding: 8, borderRadius: 12, backgroundColor: '#FFFFFF', color: '#5D5664', elevation: 3},
  actionText: {fontSize: 14, fontWeight: '700'},
  message: {color: '#5D5664', lineHeight: 20},
});
