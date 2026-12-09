import {type OAuthSession} from '@atproto/oauth-client'
import {type DidString, isValidNsid} from '@atproto/syntax'

import {logger} from '#/logger'
import {getBffOrigin, normalizeOrigin} from './bff-config'
import {emitOauthLifecycleEvent} from './oauth-lifecycle'
import {categorizeOauthError, emitOauthTelemetry} from './oauth-telemetry'

export type BffFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>

export type BffSessionHandle = Pick<OAuthSession, 'did' | 'fetchHandler'> & {
  dispose: () => void
}

export type BffLinkedAccountMeta = {
  did: DidString
  issuer: string
  pdsUrl: string
  handle: BffSessionHandle
}

export type BffAuthSession = {
  kind: 'bff'
  did: DidString
  issuer: string
  pdsUrl: string
  handle: BffSessionHandle
  extraAccounts?: BffLinkedAccountMeta[]
  commit?: () => Promise<void>
  rollback?: () => Promise<void>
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

export type BffAuthStrategy =
  | {mode: 'cookie'}
  | {
      mode: 'bearer'
      getToken: () => Promise<string | null>
      onTerminated?: () => Promise<void>
    }

export const BFF_REQUEST_TIMEOUT_MS = 10_000
export const BFF_LOGOUT_TIMEOUT_MS = 5_000
const BFF_AUTH_ERROR_HEADER = 'x-bff-auth-error'

const TERMINAL_BFF_AUTH_ERRORS = new Set([
  'session_revoked',
  'invalid_session',
  'session_expired',
  'missing_session',
  'missing_token',
])

export const defaultBffFetch: BffFetch = (input, init) =>
  globalThis.fetch(input, init)

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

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
  if (err instanceof BffHttpError && err.status === 401) {
    if (err.fromBffAuthHeader) {
      return true
    }
    if (err.fromSessionEndpoint) {
      return !err.error || TERMINAL_BFF_AUTH_ERRORS.has(err.error)
    }
    return false
  }
  if (
    err &&
    typeof err === 'object' &&
    'status' in err &&
    (err as {status?: unknown}).status === 401 &&
    'response' in err &&
    (err as {response?: unknown}).response instanceof Response
  ) {
    return extractBffAuthError((err as {response: Response}).response) !== null
  }
  return false
}

export function isTransientBffError(err: unknown): boolean {
  const status =
    err instanceof BffHttpError
      ? err.status
      : err && typeof err === 'object' && 'status' in err
        ? typeof (err as {status?: unknown}).status === 'number'
          ? (err as {status: number}).status
          : undefined
        : undefined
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

export async function parseBffErrorResponse(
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

export function validateBffAuthorizeUrl(authorizeUrl: string): string {
  let parsed: URL
  try {
    parsed = new URL(authorizeUrl)
  } catch {
    throw new Error('BFF auth start returned an invalid authorize_url')
  }
  const allowHttp = typeof __DEV__ !== 'undefined' && __DEV__
  if (
    parsed.protocol !== 'https:' &&
    !(allowHttp && parsed.protocol === 'http:')
  ) {
    throw new Error(
      `Refusing to open authorize_url with unsupported protocol: ${parsed.protocol}`,
    )
  }
  return parsed.href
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

  const nsid = parsed.pathname.startsWith('/bff/xrpc/')
    ? parsed.pathname.slice('/bff/xrpc/'.length)
    : parsed.pathname.startsWith('/xrpc/')
      ? parsed.pathname.slice('/xrpc/'.length)
      : ''
  if (!isValidNsid(nsid)) {
    throw new Error(
      `Refusing to route non-XRPC request through BFF session: ${parsed.pathname}`,
    )
  }

  return `${origin}/bff/xrpc/${nsid}${parsed.search}`
}

export function createBffSessionHandle({
  did,
  auth,
  bffOrigin = getBffOrigin(),
  canEmitTermination = () => true,
  fetch: fetchFn = defaultBffFetch,
}: {
  did: DidString
  auth: BffAuthStrategy
  bffOrigin?: string
  canEmitTermination?: () => boolean
  fetch?: BffFetch
}): BffSessionHandle {
  const origin = normalizeOrigin(bffOrigin)
  let disposed = false
  let terminated = false

  return {
    did: did as OAuthSession['did'],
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
      // Caller-attached Authorization (e.g. community-feed.ts) must not override BFF auth.
      headers.delete('authorization')

      let res: Response
      if (auth.mode === 'cookie') {
        res = await fetchFn(targetUrl, {
          ...init,
          headers,
          credentials: 'include',
        })
      } else {
        const token = await auth.getToken()
        if (token) {
          headers.set('authorization', `Bearer ${token}`)
        }
        const nextInit: RequestInit = {...init, headers}
        delete nextInit.credentials
        res = await fetchFn(targetUrl, nextInit)
      }

      if (res.status === 401 && !terminated && canEmitTermination()) {
        // Only terminate when the BFF itself flags the session; upstream PDS 401s must not log out.
        const bffAuthError = extractBffAuthError(res)
        if (bffAuthError) {
          terminated = true
          if (auth.mode === 'bearer' && auth.onTerminated) {
            await auth.onTerminated().catch(() => {})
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

export async function fetchBffSessionMetadata({
  did,
  auth,
  bffOrigin,
  signal,
  fetch: fetchFn = defaultBffFetch,
}: {
  did?: string
  auth: {mode: 'cookie'} | {mode: 'bearer'; token: string}
  bffOrigin: string
  signal?: AbortSignal
  fetch?: BffFetch
}): Promise<BffSessionMetadata> {
  const origin = normalizeOrigin(bffOrigin)
  const query = did ? `?did=${encodeURIComponent(did)}` : ''
  const headers = new Headers()
  if (did) {
    headers.set('X-BFF-Did', did)
  }
  const init: RequestInit = {method: 'GET', headers, signal}
  if (auth.mode === 'cookie') {
    init.credentials = 'include'
  } else {
    headers.set('authorization', `Bearer ${auth.token}`)
  }

  const res = await fetchFn(`${origin}/bff/auth/session${query}`, init)
  if (!res.ok) {
    throw await parseBffErrorResponse(res, {fromSessionEndpoint: true})
  }
  return (await res.json()) as BffSessionMetadata
}

export async function postBffLogout({
  origin,
  auth,
  body,
  fetchFn = defaultBffFetch,
  logLabel,
  did,
}: {
  origin: string
  auth: {mode: 'cookie'} | {mode: 'bearer'; token: string}
  body: Record<string, unknown>
  fetchFn?: BffFetch
  logLabel: string
  did?: string
}): Promise<void> {
  const headers: Record<string, string> = {'Content-Type': 'application/json'}
  const init: RequestInit = {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  }
  if (auth.mode === 'cookie') {
    init.credentials = 'include'
    init.keepalive = true
  } else {
    headers.authorization = `Bearer ${auth.token}`
  }

  try {
    const res = await withTimeout(
      fetchFn(`${normalizeOrigin(origin)}/bff/auth/logout`, init),
      BFF_LOGOUT_TIMEOUT_MS,
      'BFF logout timed out',
    )
    if (!res.ok) {
      logger.warn(`${logLabel}: non-2xx logout response`, {
        ...(did ? {did} : {}),
        status: res.status,
      })
    }
  } catch (e) {
    logger.warn(`${logLabel}: logout request failed`, {
      ...(did ? {did} : {}),
      error: e instanceof Error ? e.message : String(e),
    })
  }
}
