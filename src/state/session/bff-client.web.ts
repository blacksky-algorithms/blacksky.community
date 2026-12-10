import {type DidString} from '@atproto/syntax'

import {getDeviceId} from '#/analytics/identifiers'
import {getBffOrigin, normalizeOrigin} from './bff-config'
import {
  BFF_REQUEST_TIMEOUT_MS,
  type BffAuthSession,
  type BffFetch,
  type BffLinkedAccountMeta,
  type BffSessionHandle,
  type BffSessionMetadata,
  createBffSessionHandle,
  defaultBffFetch,
  fetchBffSessionMetadata,
  parseBffErrorResponse,
  postBffLogout,
  validateBffAuthorizeUrl,
  withTimeout,
} from './bff-transport'

const BFF_LOGIN_PENDING_KEY = 'bff_oauth_login_pending'
const BFF_COOKIE_RECOVERY_TIMEOUT_MS = 5_000
const BFF_SESSION_HINT_COOKIE_PREFIX = 'bff_logged_in'

export function getBffSessionHintCookieName(
  bffOrigin: string = getBffOrigin(),
): string {
  try {
    const hostname = new URL(bffOrigin).hostname.trim().toLowerCase()
    if (!hostname) {
      return BFF_SESSION_HINT_COOKIE_PREFIX
    }
    const normalized = hostname.replace(/[^a-z0-9-]/g, '_')
    return `${BFF_SESSION_HINT_COOKIE_PREFIX}_${normalized}`
  } catch {
    return BFF_SESSION_HINT_COOKIE_PREFIX
  }
}

export function hasBffSessionHintCookie(
  bffOrigin: string = getBffOrigin(),
): boolean {
  try {
    if (typeof document === 'undefined' || !document.cookie) {
      return false
    }
    const cookieName = getBffSessionHintCookieName(bffOrigin)
    return document.cookie
      .split(';')
      .some(pair => pair.trim() === `${cookieName}=1`)
  } catch {
    return false
  }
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

function metadataToWebSession(
  meta: BffSessionMetadata,
  origin: string,
  fetchFn: BffFetch,
  includeExtraAccounts = false,
): BffAuthSession {
  const did = meta.did as DidString
  const issuer = meta.auth_server_issuer || meta.pds_endpoint
  const handle = createBffSessionHandle({
    did,
    auth: {mode: 'cookie'},
    bffOrigin: origin,
    fetch: fetchFn,
  })
  const extraAccounts: BffLinkedAccountMeta[] | undefined = includeExtraAccounts
    ? (meta.accounts ?? [])
        .filter(a => a.did !== meta.did)
        .map(linked => ({
          did: linked.did as DidString,
          issuer: linked.auth_server_issuer || linked.pds_endpoint,
          pdsUrl: linked.pds_endpoint,
          handle: createBffSessionHandle({
            did: linked.did as DidString,
            auth: {mode: 'cookie'},
            bffOrigin: origin,
            fetch: fetchFn,
          }),
        }))
    : undefined

  return {
    kind: 'bff',
    did,
    issuer,
    pdsUrl: meta.pds_endpoint,
    handle,
    ...(extraAccounts && extraAccounts.length > 0 ? {extraAccounts} : {}),
  }
}

export async function startBffWebSignInRequest({
  handle,
  returnTo,
  signal,
  bffOrigin = getBffOrigin(),
  fetch: fetchFn = defaultBffFetch,
}: {
  handle: string
  returnTo?: string
  signal?: AbortSignal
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

  const res = await withTimeout(
    fetchFn(`${origin}/bff/auth/start`, {
      method: 'POST',
      credentials: 'include',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        handle,
        surface: 'web',
        return_to: resolvedReturnTo,
        ...(deviceId ? {device_id: deviceId} : {}),
      }),
      signal,
    }),
    BFF_REQUEST_TIMEOUT_MS,
    'BFF auth start timed out',
  )
  if (!res.ok) {
    throw await parseBffErrorResponse(res)
  }
  const data = (await res.json()) as {
    authorize_url?: string
    expires_in?: number
  }
  if (!data.authorize_url) {
    throw new Error('BFF auth start returned no authorize_url')
  }
  const authorizeUrl = validateBffAuthorizeUrl(data.authorize_url)
  markPendingBffWebLogin()
  return {
    authorizeUrl,
    expiresIn: data.expires_in,
  }
}

export async function startBffSignIn({
  handle,
  signal,
  bffOrigin = getBffOrigin(),
  fetch: fetchFn = defaultBffFetch,
}: {
  handle: string
  signal?: AbortSignal
  bffOrigin?: string
  fetch?: BffFetch
}): Promise<BffAuthSession | null> {
  const {authorizeUrl} = await startBffWebSignInRequest({
    handle,
    signal,
    bffOrigin,
    fetch: fetchFn,
  })
  window.location.assign(authorizeUrl)
  return null
}

export async function completeBffWebCallback({
  did,
  bffOrigin = getBffOrigin(),
  fetch: fetchFn = defaultBffFetch,
}: {
  did?: string
  bffOrigin?: string
  fetch?: BffFetch
} = {}): Promise<BffAuthSession> {
  const origin = normalizeOrigin(bffOrigin)
  const meta = await withTimeout(
    fetchBffSessionMetadata({
      did,
      auth: {mode: 'cookie'},
      bffOrigin: origin,
      fetch: fetchFn,
    }),
    BFF_REQUEST_TIMEOUT_MS,
    'BFF session metadata request timed out',
  )
  return metadataToWebSession(meta, origin, fetchFn)
}

export async function recoverBffWebSessionFromCookie({
  bffOrigin = getBffOrigin(),
  fetch: fetchFn = defaultBffFetch,
}: {
  bffOrigin?: string
  fetch?: BffFetch
} = {}): Promise<BffAuthSession | null> {
  const origin = normalizeOrigin(bffOrigin)
  let meta: BffSessionMetadata
  try {
    meta = await withTimeout(
      fetchBffSessionMetadata({
        auth: {mode: 'cookie'},
        bffOrigin: origin,
        fetch: fetchFn,
      }),
      BFF_COOKIE_RECOVERY_TIMEOUT_MS,
      'BFF cookie recovery timed out',
    )
  } catch {
    return null
  }
  return metadataToWebSession(meta, origin, fetchFn, true)
}

export async function restoreBffSession(
  did: DidString,
  {
    bffOrigin = getBffOrigin(),
    fetch: fetchFn = defaultBffFetch,
  }: {
    bffOrigin?: string
    fetch?: BffFetch
  } = {},
): Promise<BffAuthSession> {
  const origin = normalizeOrigin(bffOrigin)
  const meta = await withTimeout(
    fetchBffSessionMetadata({
      did,
      auth: {mode: 'cookie'},
      bffOrigin: origin,
      fetch: fetchFn,
    }),
    BFF_REQUEST_TIMEOUT_MS,
    'BFF session resume timed out',
  )
  return metadataToWebSession(meta, origin, fetchFn)
}

export function createDegradedBffHandle(
  did: DidString,
  {
    bffOrigin = getBffOrigin(),
    fetch: fetchFn = defaultBffFetch,
  }: {
    bffOrigin?: string
    fetch?: BffFetch
  } = {},
): BffSessionHandle {
  return createBffSessionHandle({
    did,
    auth: {mode: 'cookie'},
    bffOrigin: normalizeOrigin(bffOrigin),
    fetch: fetchFn,
  })
}

export async function logoutBffAccount(
  did: string,
  {
    bffOrigin = getBffOrigin(),
    fetch: fetchFn = defaultBffFetch,
  }: {
    beforeRevoke?: (pushHandle: BffSessionHandle) => Promise<void>
    bffOrigin?: string
    fetch?: BffFetch
  } = {},
): Promise<void> {
  await postBffLogout({
    origin: bffOrigin,
    did,
    auth: {mode: 'cookie'},
    body: {did},
    fetchFn,
    logLabel: 'logoutBffAccount',
  })
}

export async function logoutEveryBffAccount(
  _dids: string[],
  {
    bffOrigin = getBffOrigin(),
    fetch: fetchFn = defaultBffFetch,
  }: {
    beforeRevoke?: (did: string, pushHandle: BffSessionHandle) => Promise<void>
    bffOrigin?: string
    fetch?: BffFetch
  } = {},
): Promise<void> {
  await postBffLogout({
    origin: bffOrigin,
    auth: {mode: 'cookie'},
    body: {scope: 'every'},
    fetchFn,
    logLabel: 'logoutEveryBffAccount',
  })
}
