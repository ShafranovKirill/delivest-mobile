import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState, DeviceEventEmitter, PermissionsAndroid, Platform} from 'react-native';
import {device} from './platform/mobileDevice';
import {type ApiRequest} from './mobileHttp';

export function useMobilePush(api: ApiRequest, sessionId: string | null, enabled: boolean) {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [registered, setRegistered] = useState<boolean | null>(null);
  const queue = useRef(Promise.resolve());
  const requestSync = useRef(() => {});

  useEffect(() => {
    setAllowed(null);
    setRegistered(null);
    if (!sessionId) return;

    let current = true;
    let scheduled = false;
    const sync = () => {
      if (scheduled || !current) return;
      scheduled = true;
      queue.current = queue.current.then(async () => {
        scheduled = false;
        if (!current) return;
        try {
          const permission = await device.notificationsAllowed();
          if (!current) return;
          setAllowed(permission);
          const fixture = await device.pushFixtureEnabled();
          const transportEnabled = enabled || fixture;
          const token = permission && transportEnabled ? await device.pushToken() : null;
          if (!token && permission && transportEnabled) return;
          const installationId = await device.installationId();
          if (!current) return;

          const path = `/client/mobile/devices/${encodeURIComponent(installationId)}`;
          if (token) {
            await api({path, method: 'PUT', body: {push_token: token, allowed: permission}});
          } else {
            await api({path, method: 'DELETE'});
          }
          if (current) setRegistered(Boolean(token));
        } catch {
          // Keep the last known registration until the next sync.
        }
      });
    };

    requestSync.current = sync;
    sync();
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') sync();
    });
    const rotation = DeviceEventEmitter.addListener('delivestPushTokenChanged', sync);
    const retry = setInterval(() => {
      if (AppState.currentState === 'active') sync();
    }, 60_000);
    return () => {
      current = false;
      requestSync.current = () => {};
      clearInterval(retry);
      appState.remove();
      rotation.remove();
    };
  }, [api, enabled, sessionId]);

  const openSettings = useCallback(async () => {
    if (Number(Platform.Version) >= 33 && !await device.notificationsAllowed()) {
      const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      if (result === PermissionsAndroid.RESULTS.GRANTED && await device.notificationsAllowed()) {
        requestSync.current();
        return;
      }
    }
    await device.openNotificationSettings();
  }, []);

  return {allowed, registered, openSettings};
}
