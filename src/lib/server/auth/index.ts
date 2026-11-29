export {
  buildFirebaseAuthProxyUrl,
  proxyFirebaseAuthRequest,
  resolveFirebaseAuthUpstreamHost,
  sanitizeFirebaseAuthPath,
  stripAppSessionCookie,
  type ProxyFirebaseAuthRequestParams
} from './auth-proxy';
export {
  getClearSessionCookieOptions,
  getSessionCookieOptions,
  parseSessionCookie,
  serializeClearSessionCookie,
  serializeSessionCookie,
  SESSION_COOKIE_NAME,
  type SessionCookieAttributes,
  type SessionCookieOptionsInput
} from './cookie';
export { getPublicFirebaseConfig, type PublicFirebaseConfig } from './firebase-client-config';
export {
  createGoogleIdTokenVerifier,
  ParentAuthError,
  verifyParentGoogleIdToken,
  type GoogleIdTokenVerifier,
  type ParentAuthErrorCode,
  type VerifiedParentIdentity,
  type VerifyParentGoogleIdTokenOptions
} from './google-auth';
export { DEFAULT_ARGON2_PIN_PARAMS, hashPin, verifyPin, type Argon2PinParams } from './pin-hash';
export {
  classifyRoute,
  defaultDestinationForSession,
  evaluateRouteAccess,
  isReadMethod,
  isRevisionPollRequest,
  isSafeHttpMethod,
  isSameOriginApiMutation,
  isSecureRequest,
  normalizePathname,
  type EvaluateRouteAccessInput,
  type RouteAccessDecision,
  type RouteCategory
} from './route-guard';
export {
  generateDeviceLinkCode,
  generateSessionToken,
  hashDeviceLinkCode,
  hashSessionToken,
  normalizeDeviceLinkCode,
  type GeneratedDeviceLinkCode,
  type GeneratedSessionToken
} from './tokens';
