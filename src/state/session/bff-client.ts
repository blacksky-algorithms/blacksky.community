import {Platform} from 'react-native'
import {
  requireNativeModule,
  requireOptionalNativeModule,
} from 'expo-modules-core'
import {type DidString} from '@atproto/syntax'
import {sha256} from 'js-sha256'
import {base64url} from 'multiformats/bases/base64'

import {getDeviceId} from '#/analytics/identifiers'
import {getBffOrigin, normalizeOrigin} from './bff-config'
import {type BffTokenStore, getNativeBffTokenStore} from './bff-token-store'
import {
  BFF_REQUEST_TIMEOUT_MS,
  type BffAuthSession,
  type BffFetch,
  BffHttpError,
  type BffSessionHandle,
  createBffSessionHandle,
  defaultBffFetch,
  fetchBffSessionMetadata,
  isTerminalBffAuthFailure,
  parseBffErrorResponse,
  postBffLogout,
  validateBffAuthorizeUrl,
  withTimeout,
} from './bff-transport'
import {
  extractCustomSchemeQueryParams,
  type NativeOpenAuthSession,
  type NativeUrlListener,
  openNativeAuthSession,
} from './native-auth-session'

export const NATIVE_BFF_REDIRECT_URI = 'community.blacksky:/auth/handoff'

// Match both single- (`:/auth/handoff`) and double-slash (`://auth/handoff`) forms on Android/Hermes.
const NATIVE_BFF_HANDOFF_RE =
  /^community\.blacksky:\/\/?auth\/handoff(?:[?#]|$)/
const PUSH_UNREGISTER_TIMEOUT_MS = 2_000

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
  // Hermes does not expose Web Crypto `globalThis.crypto`.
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
  const codeVerifier = base64url.baseEncode(randomBytes)
  const digest = new Uint8Array(sha256.arrayBuffer(codeVerifier))
  const codeChallenge = base64url.baseEncode(digest)
  return {codeVerifier, codeChallenge}
}

export function parseNativeBffHandoffUrl(
  url: string,
): {code: string} | {error: string; errorDescription?: string} | null {
  if (!NATIVE_BFF_HANDOFF_RE.test(url)) {
    return null
  }
  const params = extractCustomSchemeQueryParams(url)
  if (!params) {
    return null
  }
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

function createNativeBearerHandle({
  did,
  bffOrigin,
  tokenStore,
  getToken,
  canEmitTermination,
  fetch: fetchFn,
}: {
  did: DidString
  bffOrigin: string
  tokenStore: BffTokenStore
  getToken?: () => Promise<string | null>
  canEmitTermination?: () => boolean
  fetch: BffFetch
}): BffSessionHandle {
  return createBffSessionHandle({
    did,
    bffOrigin,
    canEmitTermination,
    fetch: fetchFn,
    auth: {
      mode: 'bearer',
      getToken: getToken ?? (() => tokenStore.get(did)),
      onTerminated: () => tokenStore.delete(did),
    },
  })
}

export async function startBffSignIn({
  handle,
  bffOrigin = getBffOrigin(),
  tokenStore = getNativeBffTokenStore(),
  platform = Platform.OS,
  signal,
  fetch: fetchFn = defaultBffFetch,
  addUrlListener,
  openAuthSession,
}: {
  handle: string
  bffOrigin?: string
  tokenStore?: BffTokenStore
  platform?: string
  signal?: AbortSignal
  fetch?: BffFetch
  addUrlListener?: NativeUrlListener
  openAuthSession?: NativeOpenAuthSession
}): Promise<BffAuthSession | null> {
  if (signal?.aborted) {
    throw new Error('OAUTH_CANCELLED')
  }

  const origin = normalizeOrigin(bffOrigin)
  const {codeVerifier, codeChallenge} = await createBffPkceChallenge()
  const deviceId = getDeviceId()

  let startRes: Response
  try {
    startRes = await withTimeout(
      fetchFn(`${origin}/bff/auth/start`, {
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
      }),
      BFF_REQUEST_TIMEOUT_MS,
      'BFF auth start timed out',
    )
  } catch (e) {
    if (signal?.aborted) {
      throw new Error('OAUTH_CANCELLED')
    }
    throw e
  }

  if (!startRes.ok) {
    throw await parseBffErrorResponse(startRes)
  }
  const startData = (await startRes.json()) as {authorize_url?: string}
  if (!startData.authorize_url) {
    throw new Error('BFF auth start returned no authorize_url')
  }
  const authorizeUrl = validateBffAuthorizeUrl(startData.authorize_url)

  const handoff = await openNativeAuthSession({
    url: authorizeUrl,
    redirectUri: NATIVE_BFF_REDIRECT_URI,
    parseCallbackUrl: parseNativeBffHandoffUrl,
    signal,
    platform,
    addUrlListener,
    openAuthSession,
  })

  if ('error' in handoff) {
    throw new BffHttpError(400, handoff.errorDescription || handoff.error, {
      error: handoff.error,
    })
  }

  let exchangeRes: Response
  try {
    exchangeRes = await withTimeout(
      fetchFn(`${origin}/bff/auth/exchange`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          code: handoff.code,
          code_verifier: codeVerifier,
        }),
        signal,
      }),
      BFF_REQUEST_TIMEOUT_MS,
      'BFF auth exchange timed out',
    )
  } catch (e) {
    if (signal?.aborted) {
      throw new Error('OAUTH_CANCELLED')
    }
    throw e
  }

  if (!exchangeRes.ok) {
    throw await parseBffErrorResponse(exchangeRes)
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
  let rolledBack = false

  const rollback = async () => {
    if (committed || rolledBack) return
    rolledBack = true
    await postBffLogout({
      origin,
      did,
      auth: {mode: 'bearer', token: newToken},
      body: {did},
      fetchFn,
      logLabel: 'startBffSignIn: rollback',
    })
  }

  let meta
  try {
    if (signal?.aborted) {
      throw new Error('OAUTH_CANCELLED')
    }
    meta = await withTimeout(
      fetchBffSessionMetadata({
        did,
        auth: {mode: 'bearer', token: newToken},
        bffOrigin: origin,
        signal,
        fetch: fetchFn,
      }),
      BFF_REQUEST_TIMEOUT_MS,
      'BFF session metadata request timed out',
    )
    if (signal?.aborted) {
      throw new Error('OAUTH_CANCELLED')
    }
  } catch (e) {
    await rollback()
    if (signal?.aborted) {
      throw new Error('OAUTH_CANCELLED')
    }
    throw e
  }

  const issuer = meta.auth_server_issuer || meta.pds_endpoint
  const sessionHandle = createNativeBearerHandle({
    did,
    bffOrigin: origin,
    tokenStore,
    getToken: () =>
      committed ? tokenStore.get(did) : Promise.resolve(newToken),
    canEmitTermination: () => committed,
    fetch: fetchFn,
  })

  return {
    kind: 'bff',
    did,
    issuer,
    pdsUrl: meta.pds_endpoint,
    handle: sessionHandle,
    async commit() {
      if (committed || rolledBack) return
      await tokenStore.set(did, newToken)
      committed = true
      if (priorToken && priorToken !== newToken) {
        void postBffLogout({
          origin,
          did,
          auth: {mode: 'bearer', token: priorToken},
          body: {did},
          fetchFn,
          logLabel: 'startBffSignIn: displaced prior token',
        })
      }
    },
    rollback,
  }
}

export async function restoreBffSession(
  did: DidString,
  {
    bffOrigin = getBffOrigin(),
    tokenStore = getNativeBffTokenStore(),
    fetch: fetchFn = defaultBffFetch,
  }: {
    bffOrigin?: string
    tokenStore?: BffTokenStore
    fetch?: BffFetch
  } = {},
): Promise<BffAuthSession> {
  const origin = normalizeOrigin(bffOrigin)
  const token = await tokenStore.get(did)
  if (!token) {
    throw new BffHttpError(401, 'Missing native BFF session token', {
      error: 'missing_token',
      fromSessionEndpoint: true,
    })
  }

  try {
    const meta = await withTimeout(
      fetchBffSessionMetadata({
        did,
        auth: {mode: 'bearer', token},
        bffOrigin: origin,
        fetch: fetchFn,
      }),
      BFF_REQUEST_TIMEOUT_MS,
      'BFF session resume timed out',
    )
    return {
      kind: 'bff',
      did,
      issuer: meta.auth_server_issuer || meta.pds_endpoint,
      pdsUrl: meta.pds_endpoint,
      handle: createNativeBearerHandle({
        did,
        bffOrigin: origin,
        tokenStore,
        fetch: fetchFn,
      }),
    }
  } catch (error) {
    if (isTerminalBffAuthFailure(error)) {
      await tokenStore.delete(did)
    }
    throw error
  }
}

export function createDegradedBffHandle(
  did: DidString,
  {
    bffOrigin = getBffOrigin(),
    tokenStore = getNativeBffTokenStore(),
    fetch: fetchFn = defaultBffFetch,
  }: {
    bffOrigin?: string
    tokenStore?: BffTokenStore
    fetch?: BffFetch
  } = {},
): BffSessionHandle {
  return createNativeBearerHandle({
    did,
    bffOrigin: normalizeOrigin(bffOrigin),
    tokenStore,
    fetch: fetchFn,
  })
}

export async function logoutBffAccount(
  did: string,
  {
    beforeRevoke,
    bffOrigin = getBffOrigin(),
    tokenStore = getNativeBffTokenStore(),
    fetch: fetchFn = defaultBffFetch,
  }: {
    beforeRevoke?: (pushHandle: BffSessionHandle) => Promise<void>
    bffOrigin?: string
    tokenStore?: BffTokenStore
    fetch?: BffFetch
  } = {},
): Promise<void> {
  const origin = normalizeOrigin(bffOrigin)
  const token = await tokenStore.get(did)
  // Delete locally before async network work so a slow logout cannot wipe a fast re-login.
  await tokenStore.delete(did)
  if (!token) {
    return
  }
  if (beforeRevoke) {
    const pushHandle = createBffSessionHandle({
      did: did as DidString,
      bffOrigin: origin,
      fetch: fetchFn,
      auth: {mode: 'bearer', getToken: () => Promise.resolve(token)},
    })
    await withTimeout(
      beforeRevoke(pushHandle),
      PUSH_UNREGISTER_TIMEOUT_MS,
      'push unregister timed out',
    ).catch(() => {})
  }
  await postBffLogout({
    origin,
    did,
    auth: {mode: 'bearer', token},
    body: {did},
    fetchFn,
    logLabel: 'logoutBffAccount',
  })
}

export async function logoutEveryBffAccount(
  dids: string[],
  {
    beforeRevoke,
    bffOrigin = getBffOrigin(),
    tokenStore = getNativeBffTokenStore(),
    fetch: fetchFn = defaultBffFetch,
  }: {
    beforeRevoke?: (did: string, pushHandle: BffSessionHandle) => Promise<void>
    bffOrigin?: string
    tokenStore?: BffTokenStore
    fetch?: BffFetch
  } = {},
): Promise<void> {
  const origin = normalizeOrigin(bffOrigin)
  const snapshots = await Promise.all(
    dids.map(async did => ({did, token: await tokenStore.get(did)})),
  )
  await tokenStore.clear()

  const activeSnapshots = snapshots.filter(
    (s): s is {did: string; token: string} => s.token !== null,
  )

  if (beforeRevoke && activeSnapshots.length > 0) {
    await withTimeout(
      Promise.allSettled(
        activeSnapshots.map(({did, token}) => {
          const pushHandle = createBffSessionHandle({
            did: did as DidString,
            bffOrigin: origin,
            fetch: fetchFn,
            auth: {mode: 'bearer', getToken: () => Promise.resolve(token)},
          })
          return beforeRevoke(did, pushHandle)
        }),
      ),
      PUSH_UNREGISTER_TIMEOUT_MS,
      'push unregister timed out',
    ).catch(() => {})
  }

  await Promise.allSettled(
    activeSnapshots.map(({did, token}) =>
      postBffLogout({
        origin,
        did,
        auth: {mode: 'bearer', token},
        body: {scope: 'every'},
        fetchFn,
        logLabel: 'logoutEveryBffAccount',
      }),
    ),
  )
}
