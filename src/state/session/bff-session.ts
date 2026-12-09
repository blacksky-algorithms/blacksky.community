import {Platform} from 'react-native'
import * as Linking from 'expo-linking'
import {
  requireNativeModule,
  requireOptionalNativeModule,
} from 'expo-modules-core'
import {
  type AuthSessionOpenOptions,
  openAuthSessionAsync,
  type WebBrowserAuthSessionResult,
} from 'expo-web-browser'
import {type DidString} from '@atproto/syntax'
import {sha256} from 'js-sha256'

import {BSKY_SERVICE} from '#/lib/constants'
import {logger} from '#/logger'
import {Features, features} from '#/analytics/features'
import {getDeviceId} from '#/analytics/identifiers'
import {com} from '#/lexicons'
import {type BffTokenStore, getNativeBffTokenStore} from './bff-token-store'
import {configureModerationForAccount} from './moderation'
import {
  buildOAuthBundle,
  type OAuthBundleResult,
  type OAuthSessionHandle,
  withTimeout,
} from './oauth-agent'
import {OAUTH_BASE_URL} from './oauth-config'
import {emitOauthLifecycleEvent} from './oauth-lifecycle'
import {
  categorizeOauthError,
  emitOauthTelemetry,
  truncateOauthMessage,
} from './oauth-telemetry'
import {disposeBundle, registerBundleKillSwitch} from './session-core'
import {type SessionAccount} from './types'

export type BffFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>

export type BffSurface = 'web' | 'native'

export type BffSessionHandle = OAuthSessionHandle & {
  dispose: () => void
}

export type BffSessionMetadata = {
  did: string
  device_id: string
  hostname: string
  pds_endpoint: string
  auth_server_issuer: string
  generation: number
  expires_at: string
  accounts?: Array<{
    did: string
    pds_endpoint: string
    auth_server_issuer: string
  }>
}

export const NATIVE_BFF_REDIRECT_URI = 'community.blacksky:/auth/handoff'

// Match both single- (`:/auth/handoff`) and double-slash (`://auth/handoff`)
// forms because Android/Hermes deep-link normalization varies.
const NATIVE_BFF_HANDOFF_RE =
  /^community\.blacksky:\/\/?auth\/handoff(?:[?#]|$)/
const BFF_REQUEST_TIMEOUT_MS = 10_000
const BFF_LOGOUT_TIMEOUT_MS = 5_000
const BFF_LOGIN_PENDING_KEY = 'bff_oauth_login_pending'
const BFF_AUTH_ERROR_HEADER = 'x-bff-auth-error'

const TERMINAL_BFF_AUTH_ERRORS = new Set([
  'session_revoked',
  'invalid_session',
  'session_expired',
  'missing_session',
  'missing_token',
])

const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

const defaultFetch: BffFetch = (input, init) => globalThis.fetch(input, init)

export class BffHttpError extends Error {
  readonly status: number
  readonly error?: string
  readonly fromBffAuthHeader: boolean
  readonly fromSessionEndpoint: boolean

  constructor(
    status: number,
    message: string,
    options?: {
      error?: string
      fromBffAuthHeader?: boolean
      fromSessionEndpoint?: boolean
    },
  ) {
    super(message)
    this.name = 'BffHttpError'
    this.status = status
    this.error = options?.error
    this.fromBffAuthHeader = options?.fromBffAuthHeader ?? false
    this.fromSessionEndpoint = options?.fromSessionEndpoint ?? false
  }
}

export function extractBffAuthError(res: Response): string | null {
  const header = res.headers.get(BFF_AUTH_ERROR_HEADER)?.trim()
  return header ? header : null
}

export function isTerminalBffAuthFailure(err: unknown): boolean {
  if (!(err instanceof BffHttpError) || err.status !== 401) {
    return false
  }
  if (err.fromBffAuthHeader) {
    return true
  }
  if (err.fromSessionEndpoint) {
    return !err.error || TERMINAL_BFF_AUTH_ERRORS.has(err.error)
  }
  return false
}

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, '')
}

function isLocalDevHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.localhost') ||
    host.endsWith('.ngrok-free.dev') ||
    host.endsWith('.ngrok-free.app') ||
    host.endsWith('.ngrok.io') ||
    host.endsWith('.trycloudflare.com')
  )
}

export function deriveBffOriginForHost(
  hostname: string,
  origin: string,
): string {
  const host = hostname.trim().toLowerCase()
  if (
    !host ||
    isLocalDevHost(host) ||
    host.startsWith('backend.') ||
    host.startsWith('staging-backend.')
  ) {
    return normalizeOrigin(origin)
  }
  if (host === 'staging.blacksky.community') {
    return 'https://staging-backend.blacksky.community'
  }
  const baseHost = host.startsWith('www.') ? host.slice(4) : host
  return `https://backend.${baseHost}`
}

export function resolveBffOrigin({
  configuredOrigin,
  brandBffOrigin,
  webLocation,
  oauthBaseUrl = OAUTH_BASE_URL,
}: {
  configuredOrigin?: unknown
  brandBffOrigin?: unknown
  webLocation?: {origin?: string; hostname?: string} | null
  oauthBaseUrl?: string
}): string {
  const configured =
    typeof configuredOrigin === 'string' ? configuredOrigin.trim() : ''
  if (configured) {
    return normalizeOrigin(configured)
  }
  const brandOrigin =
    typeof brandBffOrigin === 'string' ? brandBffOrigin.trim() : ''
  if (brandOrigin) {
    return normalizeOrigin(brandOrigin)
  }
  if (webLocation?.origin && webLocation?.hostname) {
    return deriveBffOriginForHost(webLocation.hostname, webLocation.origin)
  }
  try {
    const parsed = new URL(oauthBaseUrl)
    return deriveBffOriginForHost(parsed.hostname, parsed.origin)
  } catch {
    return 'https://backend.blacksky.community'
  }
}

export function getBffOrigin(): string {
  const brandConfig =
    typeof window !== 'undefined'
      ? (window as unknown as {__BRAND_CONFIG__?: {bffOrigin?: unknown}})
          .__BRAND_CONFIG__
      : undefined
  return resolveBffOrigin({
    configuredOrigin: process.env.EXPO_PUBLIC_BFF_ORIGIN,
    brandBffOrigin: brandConfig?.bffOrigin,
    webLocation: typeof window !== 'undefined' ? window.location : null,
    oauthBaseUrl: OAUTH_BASE_URL,
  })
}

export function isBffOAuthEnabled(): boolean {
  if (process.env.EXPO_PUBLIC_BFF_OAUTH_ENABLED === '1') {
    return true
  }
  return features.isOn(Features.ConfidentialOauthBffEnable)
}

function markPendingBffWebLogin(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(BFF_LOGIN_PENDING_KEY, '1')
    }
  } catch {}
}

export function hasPendingBffWebLogin(): boolean {
  try {
    return (
      typeof sessionStorage !== 'undefined' &&
      sessionStorage.getItem(BFF_LOGIN_PENDING_KEY) === '1'
    )
  } catch {
    return false
  }
}

export function consumePendingBffWebLogin(): boolean {
  try {
    if (typeof sessionStorage === 'undefined') {
      return false
    }
    const pending = sessionStorage.getItem(BFF_LOGIN_PENDING_KEY) === '1'
    if (pending) {
      sessionStorage.removeItem(BFF_LOGIN_PENDING_KEY)
    }
    return pending
  } catch {
    return false
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0
    out += BASE64URL_ALPHABET[b0 >> 2]
    out += BASE64URL_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)]
    if (i + 1 < bytes.length) {
      out += BASE64URL_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)]
    }
    if (i + 2 < bytes.length) {
      out += BASE64URL_ALPHABET[b2 & 0x3f]
    }
  }
  return out
}

type NativeCryptoModule = {
  getRandomValues(byteLength: number): Promise<Uint8Array>
}

function getNativeCryptoModule(): NativeCryptoModule | null {
  if (typeof requireOptionalNativeModule === 'function') {
    return requireOptionalNativeModule<NativeCryptoModule>(
      'ExpoAtprotoOAuthClient',
    )
  }
  if (typeof requireNativeModule === 'function') {
    try {
      return requireNativeModule<NativeCryptoModule>('ExpoAtprotoOAuthClient')
    } catch {
      return null
    }
  }
  return null
}

async function getSecureRandomBytes(byteLength: number): Promise<Uint8Array> {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint8Array(byteLength)
    globalThis.crypto.getRandomValues(buf)
    return buf
  }
  // Hermes does not expose Web Crypto `globalThis.crypto`; fall back to the
  // bundled native CSPRNG shipped with `@atproto/oauth-client-expo`.
  const nativeMod = getNativeCryptoModule()
  if (nativeMod && typeof nativeMod.getRandomValues === 'function') {
    const bytes = await nativeMod.getRandomValues(byteLength)
    if (bytes.byteLength !== byteLength) {
      throw new Error(
        `Native CSPRNG returned ${bytes.byteLength} bytes, expected ${byteLength}`,
      )
    }
    return bytes
  }
  throw new Error(
    'No cryptographic random number generator available for PKCE challenge',
  )
}

export async function createBffPkceChallenge(): Promise<{
  codeVerifier: string
  codeChallenge: string
}> {
  const randomBytes = await getSecureRandomBytes(32)
  const codeVerifier = bytesToBase64Url(randomBytes)
  const digest = new Uint8Array(sha256.arrayBuffer(codeVerifier))
  const codeChallenge = bytesToBase64Url(digest)
  return {codeVerifier, codeChallenge}
}

export function parseNativeBffHandoffUrl(
  url: string,
): {code: string} | {error: string; errorDescription?: string} | null {
  if (!NATIVE_BFF_HANDOFF_RE.test(url)) {
    return null
  }
  const qIndex = url.indexOf('?')
  if (qIndex === -1) {
    return null
  }
  // Extract query string without `new URL()`, which is fragile on Hermes for
  // custom `community.blacksky:` URIs.
  const afterQuery = url.slice(qIndex + 1)
  const hashIndex = afterQuery.indexOf('#')
  const query = hashIndex === -1 ? afterQuery : afterQuery.slice(0, hashIndex)
  const params = new URLSearchParams(query)

  const code = params.get('code')
  if (code) {
    return {code}
  }
  const error = params.get('error')
  if (error) {
    const errorDescription = params.get('error_description')
    return errorDescription ? {error, errorDescription} : {error}
  }
  return null
}

export function rewriteXrpcPathToBffUrl(
  pathname: string,
  bffOrigin: string,
): string {
  const origin = normalizeOrigin(bffOrigin)
  const normalizedInput = pathname.startsWith('xrpc/')
    ? `/${pathname}`
    : pathname
  const parsed = new URL(normalizedInput, origin)

  let bffPath: string
  if (parsed.pathname.startsWith('/bff/xrpc/')) {
    bffPath = parsed.pathname
  } else if (parsed.pathname.startsWith('/xrpc/')) {
    bffPath = `/bff${parsed.pathname}`
  } else {
    throw new Error(
      `Refusing to route non-XRPC request through BFF session: ${parsed.pathname}`,
    )
  }

  const rewritten = `${origin}${bffPath}${parsed.search}`
  if (!rewritten.startsWith(`${origin}/bff/xrpc/`)) {
    throw new Error(`Invalid rewritten BFF XRPC URL: ${rewritten}`)
  }
  return rewritten
}

export function createBffSessionHandle({
  did,
  surface,
  bffOrigin = getBffOrigin(),
  getBearerToken,
  tokenStore,
  fetch: fetchFn = defaultFetch,
}: {
  did: DidString
  surface: BffSurface
  bffOrigin?: string
  getBearerToken?: () => Promise<string | null>
  tokenStore?: BffTokenStore
  fetch?: BffFetch
}): BffSessionHandle {
  const origin = normalizeOrigin(bffOrigin)
  let disposed = false
  let terminated = false

  const resolveBearerToken =
    getBearerToken ??
    (surface === 'native' && tokenStore ? () => tokenStore.get(did) : undefined)

  return {
    did: did as OAuthSessionHandle['did'],
    dispose() {
      disposed = true
    },
    async fetchHandler(pathname: string, init?: RequestInit) {
      if (disposed) {
        throw new Error('session disposed')
      }
      const targetUrl = rewriteXrpcPathToBffUrl(pathname, origin)
      const headers = new Headers(init?.headers)
      headers.set('X-BFF-Did', did)

      let res: Response
      if (surface === 'web') {
        // Strip caller-attached Authorization (e.g. community-feed.ts) so the
        // BFF authenticates solely via the HttpOnly session cookie.
        headers.delete('authorization')
        res = await fetchFn(targetUrl, {
          ...init,
          headers,
          credentials: 'include',
        })
      } else {
        headers.delete('authorization')
        const token = resolveBearerToken ? await resolveBearerToken() : null
        if (token) {
          headers.set('authorization', `Bearer ${token}`)
        }
        const nextInit: RequestInit = {
          ...init,
          headers,
        }
        delete nextInit.credentials
        res = await fetchFn(targetUrl, nextInit)
      }

      if (res.status === 401 && !terminated) {
        // Only terminate when `X-BFF-Auth-Error` is present (set exclusively by
        // `blacksky-bff`), never on an upstream PDS 401.
        const bffAuthError = extractBffAuthError(res)
        if (bffAuthError) {
          terminated = true
          if (surface === 'native' && tokenStore) {
            await tokenStore.delete(did).catch(() => {})
          }
          emitOauthLifecycleEvent({type: 'deleted', did})
          emitOauthTelemetry({
            type: 'oauth:sessionDeleted',
            payload: {
              cause: categorizeOauthError(bffAuthError),
              message: bffAuthError.slice(0, 200),
            },
          })
        }
      }

      return res
    },
  }
}

async function parseErrorResponse(
  res: Response,
  context?: {fromSessionEndpoint?: boolean},
): Promise<BffHttpError> {
  const bffAuthHeader = extractBffAuthError(res)
  let errorCode: string | undefined = bffAuthHeader ?? undefined
  let message = `BFF request failed with HTTP ${res.status}`
  try {
    const text = await res.text()
    if (text) {
      try {
        const parsed = JSON.parse(text) as {
          error?: unknown
          message?: unknown
        }
        if (typeof parsed.error === 'string' && parsed.error) {
          errorCode = parsed.error
        }
        if (typeof parsed.message === 'string' && parsed.message) {
          message = parsed.message
        } else if (errorCode) {
          message = errorCode
        }
      } catch {
        message = text.slice(0, 200)
      }
    }
  } catch {}
  return new BffHttpError(res.status, message, {
    error: errorCode,
    fromBffAuthHeader: bffAuthHeader !== null,
    fromSessionEndpoint: context?.fromSessionEndpoint ?? false,
  })
}

async function fetchBffSessionMetadata({
  did,
  surface,
  bffOrigin,
  bearerToken,
  fetch: fetchFn,
}: {
  did?: string
  surface: BffSurface
  bffOrigin: string
  bearerToken?: string
  fetch: BffFetch
}): Promise<BffSessionMetadata> {
  const origin = normalizeOrigin(bffOrigin)
  const query = did ? `?did=${encodeURIComponent(did)}` : ''
  const headers = new Headers()
  if (did) {
    headers.set('X-BFF-Did', did)
  }
  const init: RequestInit = {method: 'GET', headers}
  if (surface === 'web') {
    init.credentials = 'include'
  } else if (bearerToken) {
    headers.set('authorization', `Bearer ${bearerToken}`)
  }

  const res = await fetchFn(`${origin}/bff/auth/session${query}`, init)
  if (!res.ok) {
    throw await parseErrorResponse(res, {fromSessionEndpoint: true})
  }
  return (await res.json()) as BffSessionMetadata
}

async function buildBffBundleAndAccount({
  meta,
  surface,
  bffOrigin,
  tokenStore,
  getBearerToken,
  communitySlug,
  fetch: fetchFn,
}: {
  meta: BffSessionMetadata
  surface: BffSurface
  bffOrigin: string
  tokenStore?: BffTokenStore
  getBearerToken?: () => Promise<string | null>
  communitySlug?: string
  fetch: BffFetch
}): Promise<OAuthBundleResult> {
  const did = meta.did as DidString
  const issuer = meta.auth_server_issuer || meta.pds_endpoint
  const handle = createBffSessionHandle({
    did,
    surface,
    bffOrigin,
    getBearerToken,
    tokenStore,
    fetch: fetchFn,
  })
  const bundle = buildOAuthBundle(handle, issuer)
  registerBundleKillSwitch(bundle, handle.dispose)
  let data: com.atproto.server.getSession.$OutputBody
  try {
    data = await withTimeout(
      bundle.pdsClient.call(com.atproto.server.getSession, {}),
      BFF_REQUEST_TIMEOUT_MS,
      'getSession timed out',
    )
  } catch (e) {
    disposeBundle(bundle)
    throw e
  }
  const account: SessionAccount = {
    service: issuer,
    did,
    handle: data.handle,
    email: data.email,
    emailConfirmed: data.emailConfirmed,
    emailAuthFactor: data.emailAuthFactor,
    active: data.active,
    status: data.status,
    pdsUrl: meta.pds_endpoint,
    isSelfHosted: !issuer.startsWith(BSKY_SERVICE),
    isOauthSession: true,
    isBffSession: true,
    ...(communitySlug ? {communitySlug} : {}),
  }
  configureModerationForAccount(bundle, account)
  return {account, bundle}
}

export async function bffStartWebSignIn({
  handle,
  returnTo,
  bffOrigin = getBffOrigin(),
  fetch: fetchFn = defaultFetch,
}: {
  handle: string
  returnTo?: string
  bffOrigin?: string
  fetch?: BffFetch
}): Promise<{authorizeUrl: string; expiresIn?: number}> {
  const origin = normalizeOrigin(bffOrigin)
  const windowOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? normalizeOrigin(window.location.origin)
      : undefined
  const resolvedReturnTo =
    returnTo ??
    (windowOrigin && windowOrigin !== origin
      ? `${windowOrigin}/auth/bff/callback`
      : '/auth/bff/callback')
  const deviceId = getDeviceId()

  const res = await fetchFn(`${origin}/bff/auth/start`, {
    method: 'POST',
    credentials: 'include',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      handle,
      surface: 'web',
      return_to: resolvedReturnTo,
      ...(deviceId ? {device_id: deviceId} : {}),
    }),
  })
  if (!res.ok) {
    throw await parseErrorResponse(res)
  }
  const data = (await res.json()) as {
    authorize_url?: string
    expires_in?: number
  }
  if (!data.authorize_url) {
    throw new Error('BFF auth start returned no authorize_url')
  }
  markPendingBffWebLogin()
  return {
    authorizeUrl: data.authorize_url,
    expiresIn: data.expires_in,
  }
}

export async function completeBffWebCallback({
  did,
  bffOrigin = getBffOrigin(),
  fetch: fetchFn = defaultFetch,
}: {
  did?: string
  bffOrigin?: string
  fetch?: BffFetch
} = {}): Promise<OAuthBundleResult> {
  const origin = normalizeOrigin(bffOrigin)
  const meta = await withTimeout(
    fetchBffSessionMetadata({
      did,
      surface: 'web',
      bffOrigin: origin,
      fetch: fetchFn,
    }),
    BFF_REQUEST_TIMEOUT_MS,
    'BFF session metadata request timed out',
  )
  return await buildBffBundleAndAccount({
    meta,
    surface: 'web',
    bffOrigin: origin,
    fetch: fetchFn,
  })
}

const BFF_COOKIE_RECOVERY_TIMEOUT_MS = 5_000

export async function recoverBffWebSessionFromCookie({
  bffOrigin = getBffOrigin(),
  fetch: fetchFn = defaultFetch,
}: {
  bffOrigin?: string
  fetch?: BffFetch
} = {}): Promise<{
  primary: OAuthBundleResult
  extraAccounts: SessionAccount[]
} | null> {
  const origin = normalizeOrigin(bffOrigin)
  let meta: BffSessionMetadata
  try {
    meta = await withTimeout(
      fetchBffSessionMetadata({
        surface: 'web',
        bffOrigin: origin,
        fetch: fetchFn,
      }),
      BFF_COOKIE_RECOVERY_TIMEOUT_MS,
      'BFF cookie recovery timed out',
    )
  } catch {
    return null
  }

  let primary: OAuthBundleResult
  try {
    primary = await buildBffBundleAndAccount({
      meta,
      surface: 'web',
      bffOrigin: origin,
      fetch: fetchFn,
    })
  } catch (e) {
    logger.warn('recoverBffWebSessionFromCookie: failed to hydrate primary', {
      error: e instanceof Error ? e.message : String(e),
    })
    return null
  }

  const secondaryLinked = (meta.accounts ?? []).filter(a => a.did !== meta.did)
  const extraAccounts: SessionAccount[] = []
  if (secondaryLinked.length > 0) {
    const settled = await Promise.allSettled(
      secondaryLinked.map(async linked => {
        const res = await buildBffBundleAndAccount({
          meta: {
            ...meta,
            did: linked.did,
            pds_endpoint: linked.pds_endpoint,
            auth_server_issuer: linked.auth_server_issuer,
          },
          surface: 'web',
          bffOrigin: origin,
          fetch: fetchFn,
        })
        disposeBundle(res.bundle)
        return res.account
      }),
    )
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        extraAccounts.push(outcome.value)
      }
    }
  }

  return {primary, extraAccounts}
}

export type NativeUrlListener = (callback: (url: string) => void) => {
  remove: () => void
}

export type NativeOpenAuthSession = (
  url: string,
  redirectUrl: string,
  options?: AuthSessionOpenOptions,
) => Promise<WebBrowserAuthSessionResult | {type: string; url?: string}>

const defaultAddUrlListener: NativeUrlListener = cb => {
  const sub = Linking.addEventListener('url', ({url}) => cb(url))
  return {remove: () => sub.remove()}
}

const defaultOpenAuthSession: NativeOpenAuthSession = (
  url,
  redirectUrl,
  options,
) => openAuthSessionAsync(url, redirectUrl, options)

async function postNativeTokenRevoke({
  origin,
  did,
  token,
  body,
  fetchFn,
  logLabel,
}: {
  origin: string
  did: string
  token: string
  body: Record<string, unknown>
  fetchFn: BffFetch
  logLabel: string
}): Promise<void> {
  try {
    const res = await withTimeout(
      fetchFn(`${origin}/bff/auth/logout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      }),
      BFF_LOGOUT_TIMEOUT_MS,
      'BFF logout timed out',
    )
    if (!res.ok) {
      logger.warn(`${logLabel}: non-2xx logout response`, {
        did,
        status: res.status,
      })
    }
  } catch (e) {
    logger.warn(`${logLabel}: logout request failed`, {
      did,
      error: e instanceof Error ? e.message : String(e),
    })
  }
}

export async function signInBffNative({
  handle,
  bffOrigin = getBffOrigin(),
  tokenStore = getNativeBffTokenStore(),
  platform = Platform.OS,
  signal,
  fetch: fetchFn = defaultFetch,
  addUrlListener = defaultAddUrlListener,
  openAuthSession = defaultOpenAuthSession,
}: {
  handle: string
  bffOrigin?: string
  tokenStore?: BffTokenStore
  platform?: string
  signal?: AbortSignal
  fetch?: BffFetch
  addUrlListener?: NativeUrlListener
  openAuthSession?: NativeOpenAuthSession
}): Promise<OAuthBundleResult> {
  if (signal?.aborted) {
    throw new Error('OAUTH_CANCELLED')
  }

  const origin = normalizeOrigin(bffOrigin)
  const {codeVerifier, codeChallenge} = await createBffPkceChallenge()
  const deviceId = getDeviceId()

  let startRes: Response
  try {
    startRes = await fetchFn(`${origin}/bff/auth/start`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        handle,
        surface: 'native',
        native_code_challenge: codeChallenge,
        native_redirect_uri: NATIVE_BFF_REDIRECT_URI,
        ...(deviceId ? {device_id: deviceId} : {}),
      }),
      signal,
    })
  } catch (e) {
    if (signal?.aborted) {
      throw new Error('OAUTH_CANCELLED')
    }
    throw e
  }

  if (!startRes.ok) {
    throw await parseErrorResponse(startRes)
  }
  const startData = (await startRes.json()) as {authorize_url?: string}
  if (!startData.authorize_url) {
    throw new Error('BFF auth start returned no authorize_url')
  }
  const authorizeUrl = startData.authorize_url

  const handoff = await new Promise<
    {code: string} | {error: string; errorDescription?: string}
  >((resolve, reject) => {
    let settled = false

    const cleanup = () => {
      sub.remove()
      signal?.removeEventListener('abort', onAbort)
    }

    const finishResolve = (
      parsed: {code: string} | {error: string; errorDescription?: string},
    ) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(parsed)
    }

    const finishReject = (err: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }

    const onAbort = () => {
      finishReject(new Error('OAUTH_CANCELLED'))
    }

    const sub = addUrlListener(incoming => {
      if (settled) return
      const parsed = parseNativeBffHandoffUrl(incoming)
      if (!parsed) return
      finishResolve(parsed)
    })

    if (signal) {
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort)
    }

    // On Android, `showInRecents: true` keeps the Custom Tab alive when the
    // user switches to an email/2FA app, and phantom `dismiss` results must be
    // ignored in favor of the `Linking` deep-link listener.
    const browserOpts: AuthSessionOpenOptions | undefined =
      platform === 'android' ? {showInRecents: true} : undefined

    openAuthSession(authorizeUrl, NATIVE_BFF_REDIRECT_URI, browserOpts).then(
      result => {
        if (settled) return
        if (
          result &&
          result.type === 'success' &&
          'url' in result &&
          typeof result.url === 'string'
        ) {
          const parsed = parseNativeBffHandoffUrl(result.url)
          if (parsed) {
            finishResolve(parsed)
            return
          }
        }
        if (platform === 'android') {
          return
        }
        if (result?.type === 'cancel' || result?.type === 'dismiss') {
          finishReject(new Error('OAUTH_CANCELLED'))
          return
        }
        finishReject(
          new Error(
            `Authentication session ended unexpectedly (${result?.type ?? 'unknown'})`,
          ),
        )
      },
      err => {
        finishReject(err instanceof Error ? err : new Error(String(err)))
      },
    )
  })

  if ('error' in handoff) {
    throw new Error(handoff.errorDescription || handoff.error)
  }

  let exchangeRes: Response
  try {
    exchangeRes = await fetchFn(`${origin}/bff/auth/exchange`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        code: handoff.code,
        code_verifier: codeVerifier,
      }),
      signal,
    })
  } catch (e) {
    if (signal?.aborted) {
      throw new Error('OAUTH_CANCELLED')
    }
    throw e
  }

  if (!exchangeRes.ok) {
    throw await parseErrorResponse(exchangeRes)
  }
  const exchangeData = (await exchangeRes.json()) as {
    session_token?: string
    did?: string
  }
  if (!exchangeData.session_token || !exchangeData.did) {
    throw new Error('BFF auth exchange returned incomplete session data')
  }

  const newToken = exchangeData.session_token
  const did = exchangeData.did as DidString
  const priorToken = await tokenStore.get(did)
  let committed = false

  let result: OAuthBundleResult
  try {
    if (signal?.aborted) {
      throw new Error('OAUTH_CANCELLED')
    }
    const meta = await withTimeout(
      fetchBffSessionMetadata({
        did,
        surface: 'native',
        bffOrigin: origin,
        bearerToken: newToken,
        fetch: fetchFn,
      }),
      BFF_REQUEST_TIMEOUT_MS,
      'BFF session metadata request timed out',
    )
    result = await buildBffBundleAndAccount({
      meta,
      surface: 'native',
      bffOrigin: origin,
      tokenStore,
      getBearerToken: () =>
        committed ? tokenStore.get(did) : Promise.resolve(newToken),
      fetch: fetchFn,
    })
    if (signal?.aborted) {
      disposeBundle(result.bundle)
      throw new Error('OAUTH_CANCELLED')
    }
  } catch (e) {
    await postNativeTokenRevoke({
      origin,
      did,
      token: newToken,
      body: {did},
      fetchFn,
      logLabel: 'signInBffNative: rollback',
    })
    throw e
  }

  await tokenStore.set(did, newToken)
  committed = true

  if (priorToken && priorToken !== newToken) {
    void postNativeTokenRevoke({
      origin,
      did,
      token: priorToken,
      body: {did},
      fetchFn,
      logLabel: 'signInBffNative: displaced prior token',
    })
  }

  return result
}

function getHttpStatus(err: unknown): number | undefined {
  if (err instanceof BffHttpError) {
    return err.status
  }
  if (err && typeof err === 'object' && 'status' in err) {
    const status = (err as {status?: unknown}).status
    if (typeof status === 'number') {
      return status
    }
  }
  return undefined
}

function isTransientBffError(err: unknown): boolean {
  const status = getHttpStatus(err)
  if (status !== undefined) {
    return status >= 500 || status === 408 || status === 429
  }
  const category = categorizeOauthError(err)
  return (
    category === 'network' ||
    category === 'timeout' ||
    category === 'serverError'
  )
}

export async function bffResumeSessionBundle({
  account,
  surface,
  bffOrigin = getBffOrigin(),
  tokenStore = getNativeBffTokenStore(),
  keepOnTransientFailure = false,
  fetch: fetchFn = defaultFetch,
}: {
  account: SessionAccount
  surface: BffSurface
  bffOrigin?: string
  tokenStore?: BffTokenStore
  keepOnTransientFailure?: boolean
  fetch?: BffFetch
}): Promise<OAuthBundleResult> {
  const origin = normalizeOrigin(bffOrigin)
  let bearerToken: string | undefined

  if (surface === 'native') {
    const token = await tokenStore.get(account.did)
    if (!token) {
      throw new BffHttpError(401, 'Missing native BFF session token', {
        error: 'missing_token',
        fromSessionEndpoint: true,
      })
    }
    bearerToken = token
  }

  try {
    const meta = await withTimeout(
      fetchBffSessionMetadata({
        did: account.did,
        surface,
        bffOrigin: origin,
        bearerToken,
        fetch: fetchFn,
      }),
      BFF_REQUEST_TIMEOUT_MS,
      'BFF session resume timed out',
    )
    return await buildBffBundleAndAccount({
      meta,
      surface,
      bffOrigin: origin,
      tokenStore,
      communitySlug: account.communitySlug,
      fetch: fetchFn,
    })
  } catch (error) {
    if (isTerminalBffAuthFailure(error)) {
      if (surface === 'native') {
        await tokenStore.delete(account.did)
      }
      throw error
    }

    if (keepOnTransientFailure && isTransientBffError(error)) {
      const errorCategory = categorizeOauthError(error)
      logger.warn('bffResumeSession: keeping stored account after failure', {
        did: account.did,
        errorCategory,
      })
      emitOauthTelemetry({
        type: 'oauth:sessionResumeDegraded',
        payload: {errorCategory, message: truncateOauthMessage(error)},
      })
      const handle = createBffSessionHandle({
        did: account.did,
        surface,
        bffOrigin: origin,
        tokenStore,
        fetch: fetchFn,
      })
      const bundle = buildOAuthBundle(
        handle,
        account.service || account.pdsUrl || origin,
      )
      registerBundleKillSwitch(bundle, handle.dispose)
      configureModerationForAccount(bundle, account)
      return {account, bundle}
    }

    throw error
  }
}

export async function bffLogoutAccount({
  did,
  surface,
  bffOrigin = getBffOrigin(),
  tokenStore = getNativeBffTokenStore(),
  fetch: fetchFn = defaultFetch,
}: {
  did: string
  surface: BffSurface
  bffOrigin?: string
  tokenStore?: BffTokenStore
  fetch?: BffFetch
}): Promise<void> {
  const origin = normalizeOrigin(bffOrigin)
  if (surface === 'native') {
    const token = await tokenStore.get(did)
    // Delete locally before the network POST so a slow logout cannot race with
    // and wipe a freshly re-logged-in session token.
    await tokenStore.delete(did)
    if (!token) {
      return
    }
    await postNativeTokenRevoke({
      origin,
      did,
      token,
      body: {did},
      fetchFn,
      logLabel: 'bffLogoutAccount',
    })
    return
  }

  try {
    const res = await withTimeout(
      fetchFn(`${origin}/bff/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        keepalive: true,
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({did}),
      }),
      BFF_LOGOUT_TIMEOUT_MS,
      'BFF logout timed out',
    )
    if (!res.ok) {
      logger.warn('bffLogoutAccount: non-2xx logout response', {
        did,
        status: res.status,
      })
    }
  } catch (e) {
    logger.warn('bffLogoutAccount: logout request failed', {
      did,
      error: e instanceof Error ? e.message : String(e),
    })
  }
}

export async function bffLogoutEveryAccount({
  dids,
  surface,
  bffOrigin = getBffOrigin(),
  tokenStore = getNativeBffTokenStore(),
  fetch: fetchFn = defaultFetch,
}: {
  dids: string[]
  surface: BffSurface
  bffOrigin?: string
  tokenStore?: BffTokenStore
  fetch?: BffFetch
}): Promise<void> {
  const origin = normalizeOrigin(bffOrigin)
  if (surface === 'native') {
    const snapshots = await Promise.all(
      dids.map(async did => ({did, token: await tokenStore.get(did)})),
    )
    await tokenStore.clear()
    await Promise.allSettled(
      snapshots
        .filter((s): s is {did: string; token: string} => s.token !== null)
        .map(({did, token}) =>
          postNativeTokenRevoke({
            origin,
            did,
            token,
            body: {scope: 'every'},
            fetchFn,
            logLabel: 'bffLogoutEveryAccount',
          }),
        ),
    )
    return
  }

  try {
    const res = await withTimeout(
      fetchFn(`${origin}/bff/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        keepalive: true,
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({scope: 'every'}),
      }),
      BFF_LOGOUT_TIMEOUT_MS,
      'BFF logout timed out',
    )
    if (!res.ok) {
      logger.warn('bffLogoutEveryAccount: non-2xx logout response', {
        status: res.status,
      })
    }
  } catch (e) {
    logger.warn('bffLogoutEveryAccount: logout request failed', {
      error: e instanceof Error ? e.message : String(e),
    })
  }
}
