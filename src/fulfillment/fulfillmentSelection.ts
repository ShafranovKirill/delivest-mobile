import {fulfillmentMethods, hasPoint, splitStreetLine} from './fulfillment';
import type {Address, Mode} from './fulfillment';
import type {Branch} from '../storefront';

export type CustomerMode = Exclude<Mode, 'dine_in'>;

export function customerMethods(branch: Branch | null | undefined): CustomerMode[] {
  return fulfillmentMethods(branch).filter((mode): mode is CustomerMode => mode !== 'dine_in');
}

export function manualAddress(text: string): Address | null {
  const label = text.trim();
  if (!label) return null;
  return {label, ...splitStreetLine(label), latitude: null, longitude: null};
}

export function isComplete(address: Address, requiresCoordinates: boolean) {
  return requiresCoordinates ? hasPoint(address) && !!address.street && !!address.house : !!address.street;
}
