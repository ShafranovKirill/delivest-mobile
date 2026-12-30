export {device} from './platform/mobileDevice';
export {targetFromLink} from './mobileLinks';

export type {DiagnosticsConfig} from './mobileConfig';
export {ApiError, diagnosticsApi} from './mobileHttp';

export type {Session} from './sessionStorage';
export type {ApiRequest} from './mobileHttp';
export {diagnosticStorage, restoreSession, saveSession} from './sessionStorage';
