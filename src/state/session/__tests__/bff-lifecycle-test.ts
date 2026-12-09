import {type DidString} from '@atproto/syntax'
import {beforeEach, describe, expect, it, jest} from '@jest/globals'

import {
  bffLogoutAccount,
  bffLogoutEveryAccount,
  bffResumeSessionBundle,
  bffStartWebSignIn,
  completeBffWebCallback,
  consumePendingBffWebLogin,
  createBffPkceChallenge,
  createBffSessionHandle,
  hasPendingBffWebLogin,
  parseNativeBffHandoffUrl,
  recoverBffWebSessionFromCookie,
  resolveBffOrigin,
  signInBffNative,
} from '#/state/session/bff-session'
import {createMemoryBffTokenStore} from '#/state/session/bff-token-store'
import {setOauthLifecycleSink} from '../oauth-lifecycle'
import {categorizeOauthError} from '../oauth-telemetry'
import {getInitialState, reducer} from '../reducer'
import {isHandleResolutionError} from '../resolveForLogin'
import {type SessionAccount} from '../types'

const ALICE_DID = 'did:plc:aliceaaaaaaaaaaaaaaaaaaa' as DidString
const BOB_DID = 'did:plc:bobaaaaaaaaaaaaaaaaaaaaa' as DidString
const BFF_ORIGIN = 'https://blacksky.community'

function jsonResp(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json'},
  })
}

function inputToUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function parseJsonBody(body: RequestInit['body']): Record<string, unknown> {
  if (typeof body !== 'string') return {}
  return JSON.parse(body) as Record<string, unknown>
}

describe('BffTokenStore & BFF auth lifecycle (Web + Native + Dual-stack)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('isolates per-DID opaque Bearer tokens in BffTokenStore (deleting Alice keeps Bob intact)', async () => {
    const store = createMemoryBffTokenStore()
    await store.set(ALICE_DID, 'token-alice')
    await store.set(BOB_DID, 'token-bob')

    expect(await store.get(ALICE_DID)).toBe('token-alice')
    expect(await store.get(BOB_DID)).toBe('token-bob')

    await store.delete(ALICE_DID)
    expect(await store.get(ALICE_DID)).toBeNull()
    expect(await store.get(BOB_DID)).toBe('token-bob')

    await store.clear()
    expect(await store.get(BOB_DID)).toBeNull()
  })

  it('generates RFC 7636 S256 PKCE verifier/challenge pairs and parses both single- and double-slash native handoff URLs', async () => {
    const {codeVerifier, codeChallenge} = await createBffPkceChallenge()
    expect(codeVerifier.length).toBeGreaterThanOrEqual(43)
    expect(codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(codeChallenge).not.toBe(codeVerifier)

    expect(
      parseNativeBffHandoffUrl(
        'community.blacksky:/auth/handoff?code=one-time-code-1',
      ),
    ).toEqual({code: 'one-time-code-1'})
    expect(
      parseNativeBffHandoffUrl(
        'community.blacksky://auth/handoff?code=one-time-code-2',
      ),
    ).toEqual({code: 'one-time-code-2'})
    expect(
      parseNativeBffHandoffUrl(
        'community.blacksky:/auth/handoff?error=access_denied',
      ),
    ).toEqual({error: 'access_denied'})
    expect(
      parseNativeBffHandoffUrl('community.blacksky:/profile/alice'),
    ).toBeNull()
  })

  it('completes Web start -> callback -> SessionAccount with isBffSession=true and REAL pdsUrl', async () => {
    const calls: Array<{url: string; init?: RequestInit}> = []
    const mockFetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = inputToUrl(input)
      calls.push({url, init})
      if (url.endsWith('/bff/auth/start')) {
        return Promise.resolve(
          jsonResp({
            authorize_url:
              'https://blacksky.app/oauth/authorize?request_uri=urn:1',
            expires_in: 300,
          }),
        )
      }
      if (url.includes('/bff/auth/session')) {
        return Promise.resolve(
          jsonResp({
            did: ALICE_DID,
            device_id: 'dev-1',
            hostname: 'blacksky.community',
            pds_endpoint: 'https://blacksky.app',
            auth_server_issuer: 'https://blacksky.app',
            generation: 1,
            expires_at: '2026-12-09T00:00:00Z',
            accounts: [
              {
                did: ALICE_DID,
                pds_endpoint: 'https://blacksky.app',
                auth_server_issuer: 'https://blacksky.app',
              },
            ],
          }),
        )
      }
      if (url.endsWith('/bff/xrpc/com.atproto.server.getSession')) {
        return Promise.resolve(
          jsonResp({
            did: ALICE_DID,
            handle: 'alice.blacksky.app',
            active: true,
          }),
        )
      }
      return Promise.resolve(jsonResp({}, 404))
    }

    const start = await bffStartWebSignIn({
      handle: 'alice.blacksky.app',
      returnTo: '/auth/bff/callback',
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    expect(start.authorizeUrl).toContain('request_uri=urn:1')
    expect(calls[0].init?.credentials).toBe('include')

    const {account} = await completeBffWebCallback({
      did: ALICE_DID,
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    expect(account.did).toBe(ALICE_DID)
    expect(account.handle).toBe('alice.blacksky.app')
    expect(account.pdsUrl).toBe('https://blacksky.app')
    expect(account.service).toBe('https://blacksky.app')
    expect(account.isOauthSession).toBe(true)
    expect(account.isBffSession).toBe(true)
  })

  it('completes Native PKCE sign-in, ignores Android phantom dismiss, and persists opaque Bearer token in BffTokenStore', async () => {
    const tokenStore = createMemoryBffTokenStore()
    let capturedChallenge: string | undefined
    let capturedVerifier: string | undefined
    let openBrowserOpts: Record<string, unknown> | undefined
    let triggerDeepLink: ((url: string) => void) | undefined

    const mockFetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = inputToUrl(input)
      const body = parseJsonBody(init?.body)
      if (url.endsWith('/bff/auth/start')) {
        capturedChallenge =
          typeof body.native_code_challenge === 'string'
            ? body.native_code_challenge
            : undefined
        expect(body.surface).toBe('native')
        expect(body.native_redirect_uri).toBe(
          'community.blacksky:/auth/handoff',
        )
        return Promise.resolve(
          jsonResp({
            authorize_url:
              'https://blacksky.app/oauth/authorize?request_uri=urn:2',
            expires_in: 300,
          }),
        )
      }
      if (url.endsWith('/bff/auth/exchange')) {
        capturedVerifier =
          typeof body.code_verifier === 'string'
            ? body.code_verifier
            : undefined
        expect(body.code).toBe('handoff-xyz')
        return Promise.resolve(
          jsonResp({
            session_token: 'opaque-native-token-123',
            token_type: 'Bearer',
            did: ALICE_DID,
            device_id: 'dev-android',
            pds_endpoint: 'https://blacksky.app',
            expires_at: '2027-03-08T00:00:00Z',
          }),
        )
      }
      if (url.includes('/bff/auth/session')) {
        expect(new Headers(init?.headers).get('authorization')).toBe(
          'Bearer opaque-native-token-123',
        )
        return Promise.resolve(
          jsonResp({
            did: ALICE_DID,
            device_id: 'dev-android',
            hostname: 'blacksky.community',
            pds_endpoint: 'https://blacksky.app',
            auth_server_issuer: 'https://blacksky.app',
            generation: 1,
            expires_at: '2026-12-09T00:00:00Z',
          }),
        )
      }
      if (url.endsWith('/bff/xrpc/com.atproto.server.getSession')) {
        return Promise.resolve(
          jsonResp({
            did: ALICE_DID,
            handle: 'alice.blacksky.app',
            active: true,
          }),
        )
      }
      return Promise.resolve(jsonResp({}, 404))
    }

    const resultPromise = signInBffNative({
      handle: 'alice.blacksky.app',
      bffOrigin: BFF_ORIGIN,
      tokenStore,
      platform: 'android',
      fetch: mockFetch,
      addUrlListener(cb) {
        triggerDeepLink = cb
        return {remove: jest.fn()}
      },
      openAuthSession(_url, _redirectUri, opts) {
        openBrowserOpts = opts
        // Simulate Android Custom Tab phantom `dismiss` when user switches to 2FA email app!
        return Promise.resolve({type: 'dismiss'})
      },
    })

    // Wait a tick for start + openAuthSession to settle with phantom dismiss;
    // the promise must STILL be pending awaiting the real deep-link!
    await new Promise(r => setTimeout(r, 20))
    expect(openBrowserOpts?.showInRecents).toBe(true)
    expect(triggerDeepLink).toBeDefined()

    triggerDeepLink!('community.blacksky://auth/handoff?code=handoff-xyz')
    const {account} = await resultPromise

    expect(capturedChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(capturedVerifier).toBeTruthy()
    expect(await tokenStore.get(ALICE_DID)).toBe('opaque-native-token-123')
    expect(account.did).toBe(ALICE_DID)
    expect(account.isBffSession).toBe(true)
  })

  it('preserves BFF session on transient 503 during app-launch resume, and fails terminally on 401', async () => {
    const tokenStore = createMemoryBffTokenStore()
    await tokenStore.set(ALICE_DID, 'opaque-native-token-123')

    const storedAccount: SessionAccount = {
      service: 'https://blacksky.app',
      did: ALICE_DID,
      handle: 'alice.blacksky.app',
      active: true,
      pdsUrl: 'https://blacksky.app',
      isSelfHosted: true,
      isOauthSession: true,
      isBffSession: true,
    }

    // Transient 503 during app launch: keeps account + preserves MMKV token!
    const degraded = await bffResumeSessionBundle({
      account: storedAccount,
      surface: 'native',
      bffOrigin: BFF_ORIGIN,
      tokenStore,
      keepOnTransientFailure: true,
      fetch: () =>
        Promise.resolve(jsonResp({error: 'database_unavailable'}, 503)),
    })
    expect(degraded.account.did).toBe(ALICE_DID)
    expect(await tokenStore.get(ALICE_DID)).toBe('opaque-native-token-123')

    // Terminal 401: throws and clears the dead native token!
    await expect(
      bffResumeSessionBundle({
        account: storedAccount,
        surface: 'native',
        bffOrigin: BFF_ORIGIN,
        tokenStore,
        keepOnTransientFailure: true,
        fetch: () => Promise.resolve(jsonResp({error: 'session_revoked'}, 401)),
      }),
    ).rejects.toThrow()
    expect(await tokenStore.get(ALICE_DID)).toBeNull()
  })

  it('calls POST /bff/auth/logout cleanly for single-account and every-account logout without deleting other DIDs', async () => {
    const tokenStore = createMemoryBffTokenStore()
    await tokenStore.set(ALICE_DID, 'token-alice')
    await tokenStore.set(BOB_DID, 'token-bob')

    const calls: Array<{url: string; body: unknown; auth: string | null}> = []
    const mockFetch = (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: inputToUrl(input),
        body: init?.body ? parseJsonBody(init.body) : null,
        auth: new Headers(init?.headers).get('authorization'),
      })
      return Promise.resolve(jsonResp({revoked: true}))
    }

    await bffLogoutAccount({
      did: ALICE_DID,
      surface: 'native',
      bffOrigin: BFF_ORIGIN,
      tokenStore,
      fetch: mockFetch,
    })
    expect(calls[0].url).toBe(`${BFF_ORIGIN}/bff/auth/logout`)
    expect(calls[0].auth).toBe('Bearer token-alice')
    expect(calls[0].body).toEqual({did: ALICE_DID})
    expect(await tokenStore.get(ALICE_DID)).toBeNull()
    expect(await tokenStore.get(BOB_DID)).toBe('token-bob')

    await bffLogoutEveryAccount({
      dids: [BOB_DID],
      surface: 'native',
      bffOrigin: BFF_ORIGIN,
      tokenStore,
      fetch: mockFetch,
    })
    expect(calls[1].body).toEqual({scope: 'every'})
    expect(await tokenStore.get(BOB_DID)).toBeNull()
  })

  it('falls back to ExpoAtprotoOAuthClient native CSPRNG when globalThis.crypto is unavailable and fails closed if neither exists', async () => {
    const cryptoDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
    const expoDesc = Object.getOwnPropertyDescriptor(globalThis, 'expo')
    try {
      Object.defineProperty(globalThis, 'crypto', {
        value: undefined,
        configurable: true,
        writable: true,
      })

      const deterministicBytes = new Uint8Array(32).fill(0x42)
      const getRandomValues = jest.fn((_byteLength: number) =>
        Promise.resolve(deterministicBytes),
      )
      Object.defineProperty(globalThis, 'expo', {
        value: {modules: {ExpoAtprotoOAuthClient: {getRandomValues}}},
        configurable: true,
        writable: true,
      })

      const pair = await createBffPkceChallenge()
      expect(getRandomValues).toHaveBeenCalledWith(32)
      expect(pair.codeVerifier.length).toBe(43)
      expect(pair.codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(pair.codeChallenge).not.toBe(pair.codeVerifier)

      // Neither Web Crypto nor native CSPRNG available: must throw, never Math.random().
      Object.defineProperty(globalThis, 'expo', {
        value: {modules: {}},
        configurable: true,
        writable: true,
      })
      await expect(createBffPkceChallenge()).rejects.toThrow(
        /No cryptographic random number generator/,
      )
    } finally {
      if (cryptoDesc) {
        Object.defineProperty(globalThis, 'crypto', cryptoDesc)
      }
      if (expoDesc) {
        Object.defineProperty(globalThis, 'expo', expoDesc)
      } else {
        delete (globalThis as {expo?: unknown}).expo
      }
    }
  })

  it('never deletes native Bearer token on proxied upstream PDS 401, but terminates once on X-BFF-Auth-Error 401', async () => {
    const tokenStore = createMemoryBffTokenStore()
    await tokenStore.set(ALICE_DID, 'opaque-native-token-123')

    const storedAccount: SessionAccount = {
      service: 'https://blacksky.app',
      did: ALICE_DID,
      handle: 'alice.blacksky.app',
      active: true,
      pdsUrl: 'https://blacksky.app',
      isSelfHosted: true,
      isOauthSession: true,
      isBffSession: true,
      communitySlug: 'blacksky',
    }

    // 1. Proxied PDS getSession returns 401 WITHOUT X-BFF-Auth-Error: keep native token!
    await expect(
      bffResumeSessionBundle({
        account: storedAccount,
        surface: 'native',
        bffOrigin: BFF_ORIGIN,
        tokenStore,
        keepOnTransientFailure: true,
        fetch: input => {
          const url = inputToUrl(input)
          if (url.includes('/bff/auth/session')) {
            return Promise.resolve(
              jsonResp({
                did: ALICE_DID,
                device_id: 'dev-1',
                hostname: 'blacksky.community',
                pds_endpoint: 'https://blacksky.app',
                auth_server_issuer: 'https://blacksky.app',
                generation: 1,
                expires_at: '2026-12-09T00:00:00Z',
              }),
            )
          }
          return Promise.resolve(
            jsonResp({error: 'ExpiredToken', message: 'Upstream PDS 401'}, 401),
          )
        },
      }),
    ).rejects.toThrow()
    expect(await tokenStore.get(ALICE_DID)).toBe('opaque-native-token-123')

    // 2. Mid-session fetchHandler: 401 without X-BFF-Auth-Error does NOT terminate;
    //    401 WITH X-BFF-Auth-Error deletes native token & emits `deleted` once.
    const lifecycleEvents: Array<{type: string; did: string}> = []
    setOauthLifecycleSink(e => lifecycleEvents.push(e))
    try {
      let respondWithBffHeader = false
      const handle = createBffSessionHandle({
        did: ALICE_DID,
        surface: 'native',
        bffOrigin: BFF_ORIGIN,
        tokenStore,
        fetch: () =>
          Promise.resolve(
            new Response(JSON.stringify({error: 'session_revoked'}), {
              status: 401,
              headers: {
                'content-type': 'application/json',
                ...(respondWithBffHeader
                  ? {'X-BFF-Auth-Error': 'session_revoked'}
                  : {}),
              },
            }),
          ),
      })

      await handle.fetchHandler('/xrpc/com.atproto.server.getSession')
      expect(lifecycleEvents).toHaveLength(0)
      expect(await tokenStore.get(ALICE_DID)).toBe('opaque-native-token-123')

      respondWithBffHeader = true
      await handle.fetchHandler('/xrpc/com.atproto.server.getSession')
      await handle.fetchHandler('/xrpc/com.atproto.server.getSession')
      expect(lifecycleEvents).toEqual([{type: 'deleted', did: ALICE_DID}])
      expect(await tokenStore.get(ALICE_DID)).toBeNull()
    } finally {
      setOauthLifecycleSink(null)
    }
  })

  it('deletes native token BEFORE logout POST resolves so re-login cannot be wiped, skips POST when missing, and sets keepalive on web', async () => {
    const tokenStore = createMemoryBffTokenStore()
    await tokenStore.set(ALICE_DID, 'old-token-alice')

    let resolveLogoutPost!: () => void
    const logoutPromise = bffLogoutAccount({
      did: ALICE_DID,
      surface: 'native',
      bffOrigin: BFF_ORIGIN,
      tokenStore,
      fetch: () =>
        new Promise<Response>(resolve => {
          resolveLogoutPost = () => resolve(jsonResp({revoked: true}))
        }),
    })

    // Yield microtasks so delete + fetch start.
    await new Promise(r => setTimeout(r, 10))
    expect(await tokenStore.get(ALICE_DID)).toBeNull()

    // Simulate a fast re-login while the old logout POST is still in flight.
    await tokenStore.set(ALICE_DID, 'fresh-relogin-token')
    resolveLogoutPost()
    await logoutPromise
    expect(await tokenStore.get(ALICE_DID)).toBe('fresh-relogin-token')

    // Native logout for a DID with no stored token sends 0 HTTP requests.
    const noTokenFetch = jest.fn(() => Promise.resolve(jsonResp({})))
    await bffLogoutAccount({
      did: BOB_DID,
      surface: 'native',
      bffOrigin: BFF_ORIGIN,
      tokenStore,
      fetch: noTokenFetch,
    })
    expect(noTokenFetch).not.toHaveBeenCalled()

    // Web logout passes keepalive: true.
    let capturedInit: RequestInit | undefined
    await bffLogoutAccount({
      did: ALICE_DID,
      surface: 'web',
      bffOrigin: BFF_ORIGIN,
      fetch: (_input, init) => {
        capturedInit = init
        return Promise.resolve(jsonResp({revoked: true}))
      },
    })
    expect(capturedInit?.keepalive).toBe(true)
    expect(capturedInit?.credentials).toBe('include')
  })

  it('rolls back newly exchanged native token on getSession failure and revokes displaced prior token on re-login', async () => {
    const tokenStore = createMemoryBffTokenStore()
    await tokenStore.set(ALICE_DID, 'prior-token-1')

    const revokedTokens: string[] = []
    let failGetSession = true

    const mockFetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = inputToUrl(input)
      if (url.endsWith('/bff/auth/start')) {
        return Promise.resolve(
          jsonResp({authorize_url: 'https://blacksky.app/oauth/authorize?1'}),
        )
      }
      if (url.endsWith('/bff/auth/exchange')) {
        return Promise.resolve(
          jsonResp({
            session_token: failGetSession
              ? 'aborted-new-token'
              : 'good-new-token',
            did: ALICE_DID,
          }),
        )
      }
      if (url.includes('/bff/auth/session')) {
        return Promise.resolve(
          jsonResp({
            did: ALICE_DID,
            device_id: 'dev-1',
            hostname: 'blacksky.community',
            pds_endpoint: 'https://blacksky.app',
            auth_server_issuer: 'https://blacksky.app',
            generation: 1,
            expires_at: '2026-12-09T00:00:00Z',
          }),
        )
      }
      if (url.endsWith('/bff/xrpc/com.atproto.server.getSession')) {
        if (failGetSession) {
          return Promise.resolve(jsonResp({error: 'InternalError'}, 500))
        }
        return Promise.resolve(
          jsonResp({
            did: ALICE_DID,
            handle: 'alice.blacksky.app',
            active: true,
          }),
        )
      }
      if (url.endsWith('/bff/auth/logout')) {
        const auth = new Headers(init?.headers).get('authorization')
        if (auth) revokedTokens.push(auth)
        return Promise.resolve(jsonResp({revoked: true}))
      }
      return Promise.resolve(jsonResp({}, 404))
    }

    const commonOpts = {
      handle: 'alice.blacksky.app',
      bffOrigin: BFF_ORIGIN,
      tokenStore,
      platform: 'ios',
      fetch: mockFetch,
      addUrlListener: () => ({remove: () => {}}),
      openAuthSession: () =>
        Promise.resolve({
          type: 'success',
          url: 'community.blacksky:/auth/handoff?code=code-1',
        }),
    }

    // 1. Failure after exchange keeps prior token intact and revokes the new token.
    await expect(signInBffNative(commonOpts)).rejects.toThrow()
    expect(await tokenStore.get(ALICE_DID)).toBe('prior-token-1')
    expect(revokedTokens).toContain('Bearer aborted-new-token')

    // 2. Successful re-login commits good-new-token and revokes prior-token-1.
    failGetSession = false
    await signInBffNative(commonOpts)
    await new Promise(r => setTimeout(r, 10))
    expect(await tokenStore.get(ALICE_DID)).toBe('good-new-token')
    expect(revokedTokens).toContain('Bearer prior-token-1')
  })

  it('guards unsolicited web callbacks with a one-time sessionStorage marker', async () => {
    const store = new Map<string, string>()
    const prevStorage = Object.getOwnPropertyDescriptor(
      globalThis,
      'sessionStorage',
    )
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v)
        },
        removeItem: (k: string) => {
          store.delete(k)
        },
      },
    })

    try {
      expect(hasPendingBffWebLogin()).toBe(false)
      expect(consumePendingBffWebLogin()).toBe(false)

      await bffStartWebSignIn({
        handle: 'alice.blacksky.app',
        bffOrigin: BFF_ORIGIN,
        fetch: () =>
          Promise.resolve(
            jsonResp({authorize_url: 'https://blacksky.app/oauth/authorize?1'}),
          ),
      })

      expect(hasPendingBffWebLogin()).toBe(true)
      expect(consumePendingBffWebLogin()).toBe(true)
      expect(hasPendingBffWebLogin()).toBe(false)
      expect(consumePendingBffWebLogin()).toBe(false)
    } finally {
      if (prevStorage) {
        Object.defineProperty(globalThis, 'sessionStorage', prevStorage)
      } else {
        delete (globalThis as {sessionStorage?: unknown}).sessionStorage
      }
    }
  })

  it('handles 408/429 transient resume, preserves communitySlug, recognizes identity_resolution_failed and lowercase session errors, and clears OAuth/BFF flags on logout', async () => {
    const tokenStore = createMemoryBffTokenStore()
    await tokenStore.set(ALICE_DID, 'token-alice')

    const storedAccount: SessionAccount = {
      service: 'https://blacksky.app',
      did: ALICE_DID,
      handle: 'alice.blacksky.app',
      active: true,
      pdsUrl: 'https://blacksky.app',
      isSelfHosted: true,
      isOauthSession: true,
      isBffSession: true,
      communitySlug: 'blacksky',
    }

    for (const status of [408, 429]) {
      const degraded = await bffResumeSessionBundle({
        account: storedAccount,
        surface: 'native',
        bffOrigin: BFF_ORIGIN,
        tokenStore,
        keepOnTransientFailure: true,
        fetch: () => Promise.resolve(jsonResp({error: 'transient'}, status)),
      })
      expect(degraded.account.communitySlug).toBe('blacksky')
      expect(await tokenStore.get(ALICE_DID)).toBe('token-alice')
    }

    expect(isHandleResolutionError({error: 'identity_resolution_failed'})).toBe(
      true,
    )
    expect(categorizeOauthError('session_revoked')).toBe('sessionDeleted')
    expect(categorizeOauthError('session_expired')).toBe('sessionExpired')

    // Native iOS / Android Expo fetch offline errors must classify as 'network'
    // and keep the session alive on offline cold launch.
    for (const msg of [
      'fetch failed: The network connection was lost.',
      'fetch failed: The Internet connection appears to be offline.',
      'fetch failed: Could not connect to the server.',
      'UnknownHostException: Unable to resolve host',
    ]) {
      const err = new Error(msg)
      expect(categorizeOauthError(err)).toBe('network')
      const degraded = await bffResumeSessionBundle({
        account: storedAccount,
        surface: 'native',
        bffOrigin: BFF_ORIGIN,
        tokenStore,
        keepOnTransientFailure: true,
        fetch: () => Promise.reject(err),
      })
      expect(degraded.account.did).toBe(ALICE_DID)
      expect(await tokenStore.get(ALICE_DID)).toBe('token-alice')
    }

    // Reducer clears isOauthSession & isBffSession on logout and termination.
    const signedIn = reducer(getInitialState([]), {
      type: 'switched-to-account',
      newAccount: storedAccount,
      newBundle: {service: new URL('https://blacksky.app')},
    })
    const loggedOut = reducer(signedIn, {type: 'logged-out-current-account'})
    expect(loggedOut.accounts[0].isOauthSession).toBeUndefined()
    expect(loggedOut.accounts[0].isBffSession).toBeUndefined()

    const terminated = reducer(signedIn, {
      type: 'oauth-session-terminated',
      accountDid: ALICE_DID,
    })
    expect(terminated.accounts[0].isOauthSession).toBeUndefined()
    expect(terminated.accounts[0].isBffSession).toBeUndefined()
  })

  it('derives same-site BFF origins across staging, prod, Acorn custom domains, local dev, and native', () => {
    // Explicit EXPO_PUBLIC_BFF_ORIGIN overrides everything.
    expect(
      resolveBffOrigin({
        configuredOrigin: 'https://custom-bff.example/',
        brandBffOrigin: 'https://brand-bff.example',
        webLocation: {
          origin: 'https://blacksky.community',
          hostname: 'blacksky.community',
        },
      }),
    ).toBe('https://custom-bff.example')

    // Brand config bffOrigin wins over hostname derivation when env override is unset.
    expect(
      resolveBffOrigin({
        brandBffOrigin: 'https://auth.coolplace.org/',
        webLocation: {
          origin: 'https://coolplace.org',
          hostname: 'coolplace.org',
        },
      }),
    ).toBe('https://auth.coolplace.org')

    // Staging, prod, www, and Acorn custom domains derive same-site subdomains.
    expect(
      resolveBffOrigin({
        webLocation: {
          origin: 'https://staging.blacksky.community',
          hostname: 'staging.blacksky.community',
        },
      }),
    ).toBe('https://staging-backend.blacksky.community')

    expect(
      resolveBffOrigin({
        webLocation: {
          origin: 'https://blacksky.community',
          hostname: 'blacksky.community',
        },
      }),
    ).toBe('https://backend.blacksky.community')

    expect(
      resolveBffOrigin({
        webLocation: {
          origin: 'https://www.blacksky.community',
          hostname: 'www.blacksky.community',
        },
      }),
    ).toBe('https://backend.blacksky.community')

    expect(
      resolveBffOrigin({
        webLocation: {
          origin: 'https://coolplace.org',
          hostname: 'coolplace.org',
        },
      }),
    ).toBe('https://backend.coolplace.org')

    // Loopback and dev tunnels stay same-origin for local reverse proxies.
    expect(
      resolveBffOrigin({
        webLocation: {
          origin: 'http://127.0.0.1:8080',
          hostname: '127.0.0.1',
        },
      }),
    ).toBe('http://127.0.0.1:8080')

    expect(
      resolveBffOrigin({
        webLocation: {
          origin: 'https://demo.ngrok-free.dev',
          hostname: 'demo.ngrok-free.dev',
        },
      }),
    ).toBe('https://demo.ngrok-free.dev')

    // Native (no webLocation) defaults to backend.blacksky.community or derives from staging OAUTH_BASE_URL.
    expect(
      resolveBffOrigin({
        webLocation: null,
        oauthBaseUrl: 'https://blacksky.community',
      }),
    ).toBe('https://backend.blacksky.community')

    expect(
      resolveBffOrigin({
        webLocation: null,
        oauthBaseUrl: 'https://staging.blacksky.community',
      }),
    ).toBe('https://staging-backend.blacksky.community')
  })

  it('recovers primary and linked multi-account sessions from surviving HttpOnly cookie after localStorage eviction', async () => {
    const mockFetch = jest.fn(
      (input: RequestInfo | URL, init?: RequestInit) => {
        const url = inputToUrl(input)
        const headers = new Headers(init?.headers)
        if (url === `${BFF_ORIGIN}/bff/auth/session`) {
          expect(init?.credentials).toBe('include')
          return Promise.resolve(
            jsonResp({
              did: ALICE_DID,
              device_id: 'dev-1',
              hostname: 'blacksky.community',
              pds_endpoint: 'https://pds.example.com',
              auth_server_issuer: 'https://pds.example.com',
              generation: 2,
              expires_at: '2026-12-09T00:00:00Z',
              accounts: [
                {
                  did: ALICE_DID,
                  pds_endpoint: 'https://pds.example.com',
                  auth_server_issuer: 'https://pds.example.com',
                },
                {
                  did: BOB_DID,
                  pds_endpoint: 'https://pds.example.com',
                  auth_server_issuer: 'https://pds.example.com',
                },
              ],
            }),
          )
        }
        if (url === `${BFF_ORIGIN}/bff/xrpc/com.atproto.server.getSession`) {
          const reqDid = headers.get('x-bff-did')
          if (reqDid === ALICE_DID) {
            return Promise.resolve(
              jsonResp({
                did: ALICE_DID,
                handle: 'alice.sim.test',
                active: true,
              }),
            )
          }
          if (reqDid === BOB_DID) {
            return Promise.resolve(
              jsonResp({
                did: BOB_DID,
                handle: 'bob.sim.test',
                active: true,
              }),
            )
          }
        }
        return Promise.resolve(jsonResp({error: 'not_found'}, 404))
      },
    )

    const recovered = await recoverBffWebSessionFromCookie({
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    expect(recovered).not.toBeNull()
    expect(recovered!.primary.account.did).toBe(ALICE_DID)
    expect(recovered!.primary.account.handle).toBe('alice.sim.test')
    expect(recovered!.primary.account.isBffSession).toBe(true)
    expect(recovered!.extraAccounts).toHaveLength(1)
    expect(recovered!.extraAccounts[0].did).toBe(BOB_DID)
    expect(recovered!.extraAccounts[0].handle).toBe('bob.sim.test')

    // Merging into empty reducer state restores both accounts into accounts[].
    const nextState = reducer(getInitialState([]), {
      type: 'switched-to-account',
      newBundle: recovered!.primary.bundle,
      newAccount: recovered!.primary.account,
      extraAccounts: recovered!.extraAccounts,
    })
    expect(nextState.currentBundleState.did).toBe(ALICE_DID)
    expect(nextState.accounts.map(a => a.did)).toEqual([ALICE_DID, BOB_DID])

    // When no cookie is present (401), recovery returns null cleanly.
    const unauthFetch = jest.fn(() =>
      Promise.resolve(jsonResp({error: 'missing_session'}, 401)),
    )
    expect(
      await recoverBffWebSessionFromCookie({
        bffOrigin: BFF_ORIGIN,
        fetch: unauthFetch,
      }),
    ).toBeNull()
  })
})
