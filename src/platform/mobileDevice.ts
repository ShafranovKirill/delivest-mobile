import {NativeModules} from 'react-native';

export type MobileDevice = {
  uuid(): Promise<string>;
  installationId(): Promise<string>;
  read(key: string): Promise<string | null>;
  write(key: string, value: string | null): Promise<void>;
  clearStoragePrefix(prefix: string): Promise<void>;
  clearCookies(): Promise<void>;
  pushToken(): Promise<string | null>;
  clearPushSession(): Promise<void>;
  pushFixtureEnabled(): Promise<boolean>;
  openNotificationSettings(): Promise<void>;
  notificationsAllowed(): Promise<boolean>;
};

const unavailable = () => Promise.reject(new Error('Native mobile bridge is unavailable on this platform.'));
const noDevice: MobileDevice = {
  uuid: unavailable, installationId: unavailable, read: unavailable, write: unavailable,
  clearStoragePrefix: unavailable, clearCookies: unavailable, pushToken: unavailable,
  clearPushSession: unavailable, pushFixtureEnabled: unavailable,
  openNotificationSettings: unavailable, notificationsAllowed: unavailable,
};

export function deviceFromNativeModules(modules: typeof NativeModules): MobileDevice {
  return (modules.StageDiagnostics as MobileDevice | undefined) ?? noDevice;
}

export const device = deviceFromNativeModules(NativeModules);
