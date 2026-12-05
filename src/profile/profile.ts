import type {ApiRequest} from '../diagnosticsApi';
import type {Address} from '../fulfillment/fulfillment';

type Envelope<T> = {data: T};

export type ClientProfile = {id: string; name?: string | null; phone?: string | null};
export type DocumentKind = 'privacy' | 'consent' | 'offer' | 'terms';

export const documentTitles: Record<DocumentKind, string> = {
  privacy: 'Политика конфиденциальности',
  consent: 'Согласие на обработку персональных данных',
  offer: 'Публичная оферта',
  terms: 'Условия использования',
};

type Contact = {name?: string | null; email?: string | null; phone?: string | null};
export type FranchiseProfile = {
  name?: string | null;
  legal: Contact;
  documents: Array<{kind: DocumentKind; updated_at?: string | null}>;
};

export type Loyalty = {
  enabled: boolean;
  balance: number;
  history: Array<{
    id: string;
    kind: 'accrual' | 'accrual_reversal' | 'expire' | 'adjust' | 'redeem' | 'refund';
    amount: number;
    order_id: string | null;
    expires_at: string | null;
    inserted_at: string;
  }>;
  products: Array<{id: string; name: string; stars_price: number}>;
};

export type ProfileAddress = Omit<Address, 'id' | 'label'> & {id?: string; label?: string | null};

export const getProfile = (api: ApiRequest) =>
  api<Envelope<ClientProfile>>({path: '/client/me'}).then(response => response.data);

export const getFranchiseProfile = (api: ApiRequest) =>
  api<Envelope<FranchiseProfile>>({path: '/client/franchise'}).then(response => response.data);

export const getDocument = (api: ApiRequest, kind: DocumentKind) =>
  api<Envelope<{body: string; updated_at?: string | null}>>({path: '/client/franchise/documents/' + kind})
    .then(response => response.data);

export const getLoyalty = (api: ApiRequest, branchId: string) =>
  api<Envelope<Loyalty>>({path: '/client/loyalty?branch_id=' + encodeURIComponent(branchId)})
    .then(response => response.data);

type RunningPromotion = {id: string; name: string; description: string | null; ends_at: string | null};

export const getRunningPromotions = (api: ApiRequest, branchId: string) =>
  api<Envelope<RunningPromotion[]>>({path: '/client/' + encodeURIComponent(branchId) + '/promotions'})
    .then(response => response.data);

export const getProfileAddresses = (api: ApiRequest) =>
  api<Envelope<ProfileAddress[]>>({path: '/client/addresses'}).then(response => response.data);

function addressPath(id?: string) {
  return '/client/addresses' + (id ? '/' + encodeURIComponent(id) : '');
}

export function saveProfileAddress(api: ApiRequest, address: ProfileAddress) {
  const {id, ...body} = address;
  return api<Envelope<ProfileAddress>>({path: addressPath(id), method: id ? 'PUT' : 'POST', body})
    .then(response => response.data);
}

export const deleteProfileAddress = (api: ApiRequest, id: string) =>
  api<void>({path: addressPath(id), method: 'DELETE'});

export function addressTitle(address: ProfileAddress) {
  return address.formatted || [address.city, address.street, address.house].filter(Boolean).join(', ');
}

export function telephoneLink(raw: string | null | undefined) {
  if (!raw) return null;
  const number = raw.trim().replace(/[\s()-]/g, '');
  return /^\+?\d{7,15}$/.test(number) ? 'tel:' + number : null;
}

export function emailLink(raw: string | null | undefined) {
  const email = raw?.trim();
  return email && /^[a-z0-9._+%-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)
    ? 'mailto:' + encodeURIComponent(email).replace(/%40/i, '@')
    : null;
}

export function phoneDisplay(raw: string | null | undefined) {
  const number = raw?.replace(/\D/g, '');
  if (number?.length === 11 && /^[78]/.test(number)) {
    return '+7 (' + number.slice(1, 4) + ') ' + number.slice(4, 7) + '-' + number.slice(7, 9) + '-' + number.slice(9);
  }
  return raw;
}
