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

export function deviceFromNativeModules(modules: typeof NativeModules): MobileDevice {
  return modules.StageDiagnostics as MobileDevice;
}

export const device = deviceFromNativeModules(NativeModules);
