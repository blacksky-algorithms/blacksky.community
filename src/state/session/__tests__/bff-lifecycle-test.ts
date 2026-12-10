import {type OAuthSession} from '@atproto/oauth-client'
import {type DidString} from '@atproto/syntax'
import {beforeEach, describe, expect, it, jest} from '@jest/globals'

import {
  clearOAuthKind,
  getOAuthKind,
  isOAuthAccount,
} from '#/state/session/auth-kind'
import {
  createBffPkceChallenge,
  logoutBffAccount,
  logoutEveryBffAccount,
  parseNativeBffHandoffUrl,
  restoreBffSession,
  startBffSignIn,
} from '#/state/session/bff-client'
import {
  completeBffWebCallback,
  consumePendingBffWebLogin,
  getBffSessionHintCookieName,
  hasBffSessionHintCookie,
  hasPendingBffWebLogin,
  logoutBffAccount as logoutBffWebAccount,
  recoverBffWebSessionFromCookie,
  startBffWebSignInRequest,
} from '#/state/session/bff-client.web'
import {resolveBffOrigin} from '#/state/session/bff-config'
import {createMemoryBffTokenStore} from '#/state/session/bff-token-store'
import {
  BffHttpError,
  createBffSessionHandle,
  isTerminalBffAuthFailure,
  isTransientBffError,
  validateBffAuthorizeUrl,
} from '#/state/session/bff-transport'
import {configureModerationForAccount} from '../moderation'
import {
  createOAuthSessionBundle,
  resumeOAuthSessionBundleWithRetry,
} from '../oauth-agent'
import {setOauthLifecycleSink} from '../oauth-lifecycle'
import {categorizeOauthError} from '../oauth-telemetry'
import {getInitialState, reducer} from '../reducer'
import {isHandleResolutionError} from '../resolveForLogin'
import {disposeBundle} from '../session-core'
import {type SessionAccount} from '../types'

jest.mock('../moderation', () => ({
  configureModerationForAccount: jest.fn(() => Promise.resolve()),
  configureModerationForGuest: jest.fn(),
}))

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

describe('BffTokenStore & BFF auth lifecycle (Web + Native + Facade)', () => {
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

  it('completes Web start -> callback -> SessionAccount with authKind=bff and REAL pdsUrl', async () => {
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

    const start = await startBffWebSignInRequest({
      handle: 'alice.blacksky.app',
      returnTo: '/auth/bff/callback',
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    expect(start.authorizeUrl).toContain('request_uri=urn:1')
    expect(calls[0].init?.credentials).toBe('include')

    const bffSession = await completeBffWebCallback({
      did: ALICE_DID,
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    const created = await createOAuthSessionBundle(bffSession)
    expect(created).not.toBeNull()
    const {account} = created!
    expect(account.did).toBe(ALICE_DID)
    expect(account.handle).toBe('alice.blacksky.app')
    expect(account.pdsUrl).toBe('https://blacksky.app')
    expect(account.service).toBe('https://blacksky.app')
    expect(account.authKind).toBe('bff')
    expect(account.isOauthSession).toBeUndefined()
  })

  it('completes Native PKCE sign-in, ignores Android phantom dismiss, and commits token only through createOAuthSessionBundle', async () => {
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

    const resultPromise = startBffSignIn({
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
        return Promise.resolve({type: 'dismiss'})
      },
    })

    await new Promise(r => setTimeout(r, 20))
    expect(openBrowserOpts?.showInRecents).toBe(true)
    expect(triggerDeepLink).toBeDefined()

    triggerDeepLink!('community.blacksky://auth/handoff?code=handoff-xyz')
    const bffSession = await resultPromise
    expect(bffSession).not.toBeNull()
    // Token is not persisted until createOAuthSessionBundle hydrates & commits.
    expect(await tokenStore.get(ALICE_DID)).toBeNull()

    const created = await createOAuthSessionBundle(bffSession!)
    expect(created).not.toBeNull()
    const {account} = created!

    expect(capturedChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(capturedVerifier).toBeTruthy()
    expect(await tokenStore.get(ALICE_DID)).toBe('opaque-native-token-123')
    expect(account.did).toBe(ALICE_DID)
    expect(account.authKind).toBe('bff')
  })

  it('preserves BFF session on transient 503 during restore, and fails terminally + clears token on 401', async () => {
    const tokenStore = createMemoryBffTokenStore()
    await tokenStore.set(ALICE_DID, 'opaque-native-token-123')

    let transientErr: unknown
    try {
      await restoreBffSession(ALICE_DID, {
        bffOrigin: BFF_ORIGIN,
        tokenStore,
        fetch: () =>
          Promise.resolve(jsonResp({error: 'database_unavailable'}, 503)),
      })
    } catch (e) {
      transientErr = e
    }
    expect(isTransientBffError(transientErr)).toBe(true)
    expect(isTerminalBffAuthFailure(transientErr)).toBe(false)
    expect(await tokenStore.get(ALICE_DID)).toBe('opaque-native-token-123')

    let terminalErr: unknown
    try {
      await restoreBffSession(ALICE_DID, {
        bffOrigin: BFF_ORIGIN,
        tokenStore,
        fetch: () => Promise.resolve(jsonResp({error: 'session_revoked'}, 401)),
      })
    } catch (e) {
      terminalErr = e
    }
    expect(isTerminalBffAuthFailure(terminalErr)).toBe(true)
    expect(await tokenStore.get(ALICE_DID)).toBeNull()
  })

  it('retries once and degrades at app launch via unified resumeOAuthSessionBundleWithRetry', async () => {
    const originalFetch = globalThis.fetch
    const mockFetch = jest.fn<typeof fetch>()
    globalThis.fetch = mockFetch

    const storedAccount: SessionAccount = {
      service: 'https://blacksky.app',
      did: ALICE_DID,
      handle: 'alice.blacksky.app',
      active: true,
      pdsUrl: 'https://blacksky.app',
      isSelfHosted: true,
      authKind: 'bff',
      communitySlug: 'blacksky',
    }

    // Seed native MMKV mock via getNativeBffTokenStore so restoreBffSession reads it.
    const {getNativeBffTokenStore} = await import('../bff-token-store')
    await getNativeBffTokenStore().set(ALICE_DID, 'token-for-unified-resume')

    try {
      mockFetch.mockResolvedValue(
        jsonResp({error: 'database_unavailable'}, 503),
      )
      const degraded = await resumeOAuthSessionBundleWithRetry(
        storedAccount,
        true,
      )
      expect(degraded.account).toEqual(storedAccount)
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(await getNativeBffTokenStore().get(ALICE_DID)).toBe(
        'token-for-unified-resume',
      )

      // Terminal 401 fails fast without retrying and clears stored native token.
      mockFetch.mockReset()
      mockFetch.mockResolvedValue(jsonResp({error: 'session_revoked'}, 401))
      await expect(
        resumeOAuthSessionBundleWithRetry(storedAccount, true),
      ).rejects.toThrow()
      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(await getNativeBffTokenStore().get(ALICE_DID)).toBeNull()
    } finally {
      globalThis.fetch = originalFetch
      await getNativeBffTokenStore().clear()
    }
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

    await logoutBffAccount(ALICE_DID, {
      bffOrigin: BFF_ORIGIN,
      tokenStore,
      fetch: mockFetch,
    })
    expect(calls[0].url).toBe(`${BFF_ORIGIN}/bff/auth/logout`)
    expect(calls[0].auth).toBe('Bearer token-alice')
    expect(calls[0].body).toEqual({did: ALICE_DID})
    expect(await tokenStore.get(ALICE_DID)).toBeNull()
    expect(await tokenStore.get(BOB_DID)).toBe('token-bob')

    await logoutEveryBffAccount([BOB_DID], {
      bffOrigin: BFF_ORIGIN,
      tokenStore,
      fetch: mockFetch,
    })
    expect(calls[1].body).toEqual({scope: 'every'})
    expect(await tokenStore.get(BOB_DID)).toBeNull()
  })

  it('runs beforeRevoke push-token cleanup on an undisposed handle even if the active bundle is disposed synchronously', async () => {
    const tokenStore = createMemoryBffTokenStore()
    await tokenStore.set(ALICE_DID, 'token-alice-push')

    const order: string[] = []
    const mockFetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = inputToUrl(input)
      if (url.endsWith('/bff/xrpc/app.bsky.notification.unregisterPush')) {
        order.push('unregisterPush')
        expect(new Headers(init?.headers).get('authorization')).toBe(
          'Bearer token-alice-push',
        )
        return Promise.resolve(jsonResp({}))
      }
      if (url.endsWith('/bff/auth/logout')) {
        order.push('logout')
        return Promise.resolve(jsonResp({revoked: true}))
      }
      return Promise.resolve(jsonResp({}, 404))
    }

    const activeHandle = createBffSessionHandle({
      did: ALICE_DID,
      auth: {mode: 'bearer', getToken: () => tokenStore.get(ALICE_DID)},
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })

    const logoutPromise = logoutBffAccount(ALICE_DID, {
      bffOrigin: BFF_ORIGIN,
      tokenStore,
      fetch: mockFetch,
      beforeRevoke: async pushHandle => {
        // Simulate async getPushToken() resolving AFTER React disposes activeHandle.
        await new Promise(r => setTimeout(r, 15))
        await pushHandle.fetchHandler(
          '/xrpc/app.bsky.notification.unregisterPush',
          {method: 'POST'},
        )
      },
    })

    // Immediately dispose the active handle (simulating React commit after store.dispatch).
    activeHandle.dispose()
    await logoutPromise

    expect(order).toEqual(['unregisterPush', 'logout'])
    expect(await tokenStore.get(ALICE_DID)).toBeNull()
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

    const bffSession = await restoreBffSession(ALICE_DID, {
      bffOrigin: BFF_ORIGIN,
      tokenStore,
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
    })
    await expect(createOAuthSessionBundle(bffSession)).rejects.toThrow()
    expect(await tokenStore.get(ALICE_DID)).toBe('opaque-native-token-123')

    const lifecycleEvents: Array<{type: string; did: string}> = []
    setOauthLifecycleSink(e => lifecycleEvents.push(e))
    try {
      let respondWithBffHeader = false
      const handle = createBffSessionHandle({
        did: ALICE_DID,
        auth: {
          mode: 'bearer',
          getToken: () => tokenStore.get(ALICE_DID),
          onTerminated: () => tokenStore.delete(ALICE_DID),
        },
        bffOrigin: BFF_ORIGIN,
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
    const logoutPromise = logoutBffAccount(ALICE_DID, {
      bffOrigin: BFF_ORIGIN,
      tokenStore,
      fetch: () =>
        new Promise<Response>(resolve => {
          resolveLogoutPost = () => resolve(jsonResp({revoked: true}))
        }),
    })

    await new Promise(r => setTimeout(r, 10))
    expect(await tokenStore.get(ALICE_DID)).toBeNull()

    await tokenStore.set(ALICE_DID, 'fresh-relogin-token')
    resolveLogoutPost()
    await logoutPromise
    expect(await tokenStore.get(ALICE_DID)).toBe('fresh-relogin-token')

    const noTokenFetch = jest.fn(() => Promise.resolve(jsonResp({})))
    await logoutBffAccount(BOB_DID, {
      bffOrigin: BFF_ORIGIN,
      tokenStore,
      fetch: noTokenFetch,
    })
    expect(noTokenFetch).not.toHaveBeenCalled()

    let capturedInit: RequestInit | undefined
    await logoutBffWebAccount(ALICE_DID, {
      bffOrigin: BFF_ORIGIN,
      fetch: (_input, init) => {
        capturedInit = init
        return Promise.resolve(jsonResp({revoked: true}))
      },
    })
    expect(capturedInit?.keepalive).toBe(true)
    expect(capturedInit?.credentials).toBe('include')
  })

  it('rolls back newly exchanged native token on getSession failure or abort, and revokes displaced prior token on commit', async () => {
    const tokenStore = createMemoryBffTokenStore()
    await tokenStore.set(ALICE_DID, 'prior-token-1')

    const revokedTokens: string[] = []
    let failGetSession = true
    let tokenCounter = 0

    const mockFetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = inputToUrl(input)
      if (url.endsWith('/bff/auth/start')) {
        return Promise.resolve(
          jsonResp({authorize_url: 'https://blacksky.app/oauth/authorize?1'}),
        )
      }
      if (url.endsWith('/bff/auth/exchange')) {
        tokenCounter += 1
        return Promise.resolve(
          jsonResp({
            session_token: `new-token-${tokenCounter}`,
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

    // 1. Pre-commit 401 with X-BFF-Auth-Error during getSession must NOT delete priorToken or emit deleted.
    const lifecycleEvents: Array<{type: string; did: string}> = []
    setOauthLifecycleSink(e => lifecycleEvents.push(e))
    try {
      const preCommitAuthErrSession = await startBffSignIn({
        ...commonOpts,
        fetch: (input, init) => {
          const url = inputToUrl(input)
          if (url.endsWith('/bff/xrpc/com.atproto.server.getSession')) {
            return Promise.resolve(
              new Response(JSON.stringify({error: 'session_revoked'}), {
                status: 401,
                headers: {
                  'content-type': 'application/json',
                  'X-BFF-Auth-Error': 'session_revoked',
                },
              }),
            )
          }
          return mockFetch(input, init)
        },
      })
      await expect(
        createOAuthSessionBundle(preCommitAuthErrSession!),
      ).rejects.toThrow()
      expect(await tokenStore.get(ALICE_DID)).toBe('prior-token-1')
      expect(lifecycleEvents).toHaveLength(0)
      expect(revokedTokens).toContain('Bearer new-token-1')
    } finally {
      setOauthLifecycleSink(null)
    }

    // 2. getSession 500 keeps prior token intact and rolls back new-token-2.
    const failedSession = await startBffSignIn(commonOpts)
    await expect(createOAuthSessionBundle(failedSession!)).rejects.toThrow()
    expect(await tokenStore.get(ALICE_DID)).toBe('prior-token-1')
    expect(revokedTokens).toContain('Bearer new-token-2')

    // 3. Aborted signal during bundle creation rolls back new-token-3 without mutating tokenStore.
    failGetSession = false
    const abortedController = new AbortController()
    abortedController.abort()
    const abortedSession = await startBffSignIn(commonOpts)
    const abortedResult = await createOAuthSessionBundle(abortedSession!, {
      signal: abortedController.signal,
    })
    expect(abortedResult).toBeNull()
    expect(await tokenStore.get(ALICE_DID)).toBe('prior-token-1')
    expect(revokedTokens).toContain('Bearer new-token-3')

    // 4. Successful commit persists new-token-4 and revokes prior-token-1.
    const okSession = await startBffSignIn(commonOpts)
    const okResult = await createOAuthSessionBundle(okSession!)
    expect(okResult).not.toBeNull()
    await new Promise(r => setTimeout(r, 10))
    expect(await tokenStore.get(ALICE_DID)).toBe('new-token-4')
    expect(revokedTokens).toContain('Bearer prior-token-1')
    disposeBundle(okResult!.bundle)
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

      await startBffWebSignInRequest({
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

  it('classifies transient HTTP/network errors, identity_resolution_failed, lowercase session errors, and clears OAuth/BFF flags on logout', () => {
    expect(isTransientBffError({status: 408})).toBe(true)
    expect(isTransientBffError({status: 429})).toBe(true)
    expect(isTransientBffError({status: 503})).toBe(true)
    expect(isTransientBffError({status: 401})).toBe(false)

    expect(isHandleResolutionError({error: 'identity_resolution_failed'})).toBe(
      true,
    )
    expect(categorizeOauthError('session_revoked')).toBe('sessionDeleted')
    expect(categorizeOauthError('session_expired')).toBe('sessionExpired')

    for (const msg of [
      'fetch failed: The network connection was lost.',
      'fetch failed: The Internet connection appears to be offline.',
      'fetch failed: Could not connect to the server.',
      'UnknownHostException: Unable to resolve host',
    ]) {
      const err = new Error(msg)
      expect(categorizeOauthError(err)).toBe('network')
      expect(isTransientBffError(err)).toBe(true)
    }

    const storedAccount: SessionAccount = {
      service: 'https://blacksky.app',
      did: ALICE_DID,
      handle: 'alice.blacksky.app',
      active: true,
      pdsUrl: 'https://blacksky.app',
      isSelfHosted: true,
      authKind: 'bff',
      communitySlug: 'blacksky',
    }
    const signedIn = reducer(getInitialState([]), {
      type: 'switched-to-account',
      newAccount: storedAccount,
      newBundle: {service: new URL('https://blacksky.app')},
    })
    const loggedOut = reducer(signedIn, {type: 'logged-out-current-account'})
    expect(loggedOut.accounts[0].authKind).toBeUndefined()
    expect(loggedOut.accounts[0].isOauthSession).toBeUndefined()

    const terminated = reducer(signedIn, {
      type: 'oauth-session-terminated',
      accountDid: ALICE_DID,
    })
    expect(terminated.accounts[0].authKind).toBeUndefined()
    expect(terminated.accounts[0].isOauthSession).toBeUndefined()

    // Cold-boot resume termination clears stored OAuth/BFF flags even before a bundle is active.
    const coldBootTerminated = reducer(getInitialState([storedAccount]), {
      type: 'oauth-session-terminated',
      accountDid: ALICE_DID,
      fromResume: true,
    })
    expect(coldBootTerminated.accounts[0].authKind).toBeUndefined()
    expect(coldBootTerminated.accounts[0].isOauthSession).toBeUndefined()
    expect(coldBootTerminated.needsPersist).toBe(true)

    // XRPC 401 errors are terminal only when X-BFF-Auth-Error is present.
    expect(
      isTerminalBffAuthFailure({
        status: 401,
        response: new Response(null, {
          status: 401,
          headers: {'X-BFF-Auth-Error': 'session_revoked'},
        }),
      }),
    ).toBe(true)
    expect(
      isTerminalBffAuthFailure({
        status: 401,
        response: new Response(null, {status: 401}),
      }),
    ).toBe(false)
  })

  it('derives same-site BFF origins across staging, prod, Acorn custom domains, local dev, and native', () => {
    expect(
      resolveBffOrigin({
        configuredOrigin: 'https://custom-bff.example/',
        webLocation: {
          origin: 'https://blacksky.community',
          hostname: 'blacksky.community',
        },
      }),
    ).toBe('https://custom-bff.example')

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

    expect(
      resolveBffOrigin({
        webLocation: {
          origin: 'https://mycommunity.blacksky.community',
          hostname: 'mycommunity.blacksky.community',
        },
      }),
    ).toBe('https://backend.blacksky.community')

    expect(() => validateBffAuthorizeUrl('javascript:alert(1)')).toThrow(
      /unsupported protocol/,
    )
    expect(
      validateBffAuthorizeUrl('https://blacksky.app/oauth/authorize?req=1'),
    ).toBe('https://blacksky.app/oauth/authorize?req=1')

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

  it('recovers primary and linked multi-account sessions from surviving HttpOnly cookie without overwriting moderation for secondary accounts', async () => {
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

    const recoveredSession = await recoverBffWebSessionFromCookie({
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    expect(recoveredSession).not.toBeNull()

    const created = await createOAuthSessionBundle(recoveredSession!)
    expect(created).not.toBeNull()
    expect(created!.account.did).toBe(ALICE_DID)
    expect(created!.account.handle).toBe('alice.sim.test')
    expect(created!.account.authKind).toBe('bff')
    expect(created!.account.isOauthSession).toBeUndefined()
    expect(created!.extraAccounts).toHaveLength(1)
    expect(created!.extraAccounts![0].did).toBe(BOB_DID)
    expect(created!.extraAccounts![0].handle).toBe('bob.sim.test')
    expect(created!.extraAccounts![0].authKind).toBe('bff')
    expect(created!.extraAccounts![0].isOauthSession).toBeUndefined()

    // Only the primary account configures global moderation; secondary hydration must not overwrite it.
    expect(jest.mocked(configureModerationForAccount)).toHaveBeenCalledTimes(1)
    expect(
      jest.mocked(configureModerationForAccount).mock.calls[0]?.[1].did,
    ).toBe(ALICE_DID)

    const nextState = reducer(getInitialState([]), {
      type: 'switched-to-account',
      newBundle: created!.bundle,
      newAccount: created!.account,
      extraAccounts: created!.extraAccounts,
    })
    expect(nextState.currentBundleState.did).toBe(ALICE_DID)
    expect(nextState.accounts.map(a => a.did)).toEqual([ALICE_DID, BOB_DID])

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

  it('scopes session hint cookie names per BFF hostname so staging and prod do not collide', () => {
    expect(
      getBffSessionHintCookieName('https://backend.blacksky.community'),
    ).toBe('bff_logged_in_backend_blacksky_community')
    expect(
      getBffSessionHintCookieName('https://staging-backend.blacksky.community'),
    ).toBe('bff_logged_in_staging-backend_blacksky_community')
    expect(getBffSessionHintCookieName('http://127.0.0.1:8080')).toBe(
      'bff_logged_in_127_0_0_1',
    )

    const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
    try {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        writable: true,
        value: {
          cookie: 'bff_logged_in_staging-backend_blacksky_community=1',
        },
      })
      expect(
        hasBffSessionHintCookie('https://staging-backend.blacksky.community'),
      ).toBe(true)
      expect(
        hasBffSessionHintCookie('https://backend.blacksky.community'),
      ).toBe(false)
    } finally {
      if (prevDocument) {
        Object.defineProperty(globalThis, 'document', prevDocument)
      } else {
        delete (globalThis as {document?: unknown}).document
      }
    }
  })

  it('normalizes and clears single authKind alongside legacy isOauthSession', () => {
    const base: SessionAccount = {
      service: 'https://blacksky.app',
      did: ALICE_DID,
      handle: 'alice.blacksky.app',
    }
    expect(getOAuthKind(undefined)).toBeUndefined()
    expect(getOAuthKind(base)).toBeUndefined()
    expect(isOAuthAccount(base)).toBe(false)

    expect(getOAuthKind({...base, authKind: 'oauth'})).toBe('oauth')
    expect(isOAuthAccount({...base, authKind: 'oauth'})).toBe(true)

    expect(getOAuthKind({...base, authKind: 'bff'})).toBe('bff')
    expect(isOAuthAccount({...base, authKind: 'bff'})).toBe(true)

    // Backwards compatibility for persisted accounts created before authKind.
    expect(getOAuthKind({...base, isOauthSession: true})).toBe('oauth')
    expect(isOAuthAccount({...base, isOauthSession: true})).toBe(true)

    expect(clearOAuthKind(base)).toBe(base)
    const clearedOAuth = clearOAuthKind({
      ...base,
      authKind: 'oauth',
      isOauthSession: true,
    })
    expect(clearedOAuth).toEqual(base)
    expect(clearedOAuth.authKind).toBeUndefined()
    expect(clearedOAuth.isOauthSession).toBeUndefined()

    const clearedBff = clearOAuthKind({
      ...base,
      authKind: 'bff',
      isOauthSession: true,
    })
    expect(clearedBff).toEqual(base)
    expect(clearedBff.authKind).toBeUndefined()
    expect(clearedBff.isOauthSession).toBeUndefined()

    expect(clearOAuthKind({...base, isOauthSession: true})).toEqual(base)
  })

  it('writes both authKind and isOauthSession when hydrating a public OAuth account', async () => {
    const publicSession = {
      did: ALICE_DID,
      serverMetadata: {issuer: 'https://blacksky.app'},
      getTokenInfo: () => Promise.resolve({aud: 'https://blacksky.app'}),
      fetchHandler: () =>
        Promise.resolve(
          jsonResp({
            did: ALICE_DID,
            handle: 'alice.blacksky.app',
            active: true,
          }),
        ),
    } as unknown as OAuthSession

    const created = await createOAuthSessionBundle({
      kind: 'public',
      session: publicSession,
    })
    expect(created).not.toBeNull()
    expect(created!.account.authKind).toBe('oauth')
    expect(created!.account.isOauthSession).toBe(true)
  })

  it('throws structured BffHttpError when native handoff callback returns an error', async () => {
    const tokenStore = createMemoryBffTokenStore()
    let thrown: unknown
    try {
      await startBffSignIn({
        handle: 'alice.blacksky.app',
        bffOrigin: BFF_ORIGIN,
        tokenStore,
        platform: 'ios',
        fetch: () =>
          Promise.resolve(
            jsonResp({authorize_url: 'https://pds.example/oauth/authorize'}),
          ),
        addUrlListener: () => ({remove: () => {}}),
        openAuthSession: () =>
          Promise.resolve({
            type: 'success',
            url: 'community.blacksky:/auth/handoff?error=access_denied&error_description=User+cancelled',
          }),
      })
    } catch (e) {
      thrown = e
    }
    expect(thrown).toBeInstanceOf(BffHttpError)
    expect((thrown as BffHttpError).error).toBe('access_denied')
    expect((thrown as BffHttpError).message).toBe('User cancelled')
  })
})
