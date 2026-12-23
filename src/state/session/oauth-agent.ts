import {Platform} from 'react-native'
import {type Agent, type Client} from '@atproto/lex'
import {type OAuthSession} from '@atproto/oauth-client'
import {type DidString} from '@atproto/syntax'

import {BSKY_SERVICE} from '#/lib/constants'
import {unregisterPushToken} from '#/lib/notifications/notifications'
import {logger} from '#/logger'
import {reportProxiedFetch} from '#/state/appview-health'
import {com} from '#/lexicons'
import {getOAuthKind, isOAuthAccount, type OAuthKind} from './auth-kind'
import {
  createDegradedBffHandle,
  logoutBffAccount,
  logoutEveryBffAccount,
  restoreBffSession,
  startBffSignIn,
} from './bff-client'
import {getBffOrigin, isBffOAuthEnabled} from './bff-config'
import {
  type BffAuthSession,
  isTerminalBffAuthFailure,
  isTransientBffError,
  withTimeout,
} from './bff-transport'
import {buildAppviewClient, buildChatClient, buildPdsClient} from './clients'
import {configureModerationForAccount} from './moderation'
import {
  getOAuthClient,
  signInNativeAndroid,
  TERMINAL_OAUTH_ERRORS,
} from './oauth-client'
import {
  categorizeOauthError,
  emitOauthTelemetry,
  truncateOauthMessage,
} from './oauth-telemetry'
import {
  isHandleResolutionError,
  resolveDeactivatedHandle,
} from './resolveForLogin'
import {
  disposeBundle,
  OAuthCore,
  type OAuthSessionBundle,
  registerBundleKillSwitch,
} from './session-core'
import {type SessionAccount} from './types'

export {
  getOAuthKind,
  isBffOAuthEnabled,
  isOAuthAccount,
  type OAuthKind,
  withTimeout,
}

export type OAuthSessionHandle = Pick<OAuthSession, 'did' | 'fetchHandler'> & {
  dispose?: () => void
}

export type OAuthSessionInput =
  {kind: 'public'; session: OAuthSession} | BffAuthSession

export type OAuthBundleResult = {
  account: SessionAccount
  bundle: OAuthSessionBundle
  extraAccounts?: SessionAccount[]
}

const OAUTH_RESTORE_TIMEOUT_MS = 10_000
const SECONDARY_ACCOUNT_HYDRATE_TIMEOUT_MS = 3_000
const OAUTH_RESUME_RETRY_DELAY_MS = 500

const TRANSIENT_RESUME_ERRORS = new Set([
  'network',
  'timeout',
  'serverError',
  'dpopNonce',
  'dpopStale',
  'dpopReplayed',
])

/*
 * app.bsky.actor.getPreferences / putPreferences and the space record methods
 * are served by the account's own PDS. An appview proxy header must not reach
 * them on a PDS whose home appview differs from ours: that PDS honors the
 * header and forwards the call to our appview, which answers 501.
 */
const PDS_LOCAL_PROXY_EXEMPT_METHODS = [
  'app.bsky.actor.getPreferences',
  'app.bsky.actor.putPreferences',
  'com.atproto.space.createRecord',
  'com.atproto.space.deleteRecord',
  'com.atproto.space.getRecord',
  'com.atproto.space.putRecord',
  'com.atproto.simplespace.createSpace',
  'com.atproto.simplespace.deleteSpace',
]

// Retains the undisposed handle for public OAuth push-token unregistration on logout.
const bundleRawHandles = new WeakMap<OAuthSessionBundle, OAuthSessionHandle>()

export function stripAppviewProxyForPdsLocalMethods(
  input: string | URL | Request,
  init: RequestInit | undefined,
): RequestInit | undefined {
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url
  if (
    !url ||
    !PDS_LOCAL_PROXY_EXEMPT_METHODS.some(method => url.includes(method))
  ) {
    return init
  }
  const headers = new Headers(init?.headers)
  headers.delete('atproto-proxy')
  return {...init, headers}
}

export function buildOAuthAgent(
  session: OAuthSessionHandle,
  isDisposed?: () => boolean,
): Agent {
  return {
    get did() {
      return session.did
    },
    fetchHandler(path, init) {
      if (isDisposed?.()) {
        return Promise.reject(new Error('session disposed'))
      }
      const finalInit = stripAppviewProxyForPdsLocalMethods(path, init) ?? init
      return session.fetchHandler(path, finalInit).then(
        res => {
          reportProxiedFetch(finalInit, res.status)
          return res
        },
        (err: unknown) => {
          reportProxiedFetch(finalInit, null)
          throw err
        },
      )
    },
  }
}

export function buildOAuthBundle(
  session: OAuthSessionHandle,
  issuer: string,
): OAuthSessionBundle {
  let disposed = false
  const agent = buildOAuthAgent(session, () => disposed)
  const bundle: OAuthSessionBundle = {
    session: new OAuthCore(session.did, issuer),
    appviewClient: buildAppviewClient(agent),
    pdsClient: buildPdsClient(agent),
    chatClient: buildChatClient(agent),
    service: new URL(issuer),
  }
  bundleRawHandles.set(bundle, session)
  registerBundleKillSwitch(bundle, () => {
    disposed = true
    session.dispose?.()
  })
  return bundle
}

async function hydrateOAuthAccount(
  pdsClient: Client,
  meta: {
    did: DidString
    issuer: string
    pdsUrl: string
    authKind: OAuthKind
    communitySlug?: string
    timeoutMs?: number
  },
): Promise<SessionAccount> {
  let data: com.atproto.server.getSession.$OutputBody
  try {
    data = await withTimeout(
      pdsClient.call(com.atproto.server.getSession, {}),
      meta.timeoutMs ?? OAUTH_RESTORE_TIMEOUT_MS,
      'getSession timed out',
    )
  } catch (e) {
    logger.error('hydrateOAuthAccount: getSession failed', {
      error: e instanceof Error ? e.message : String(e),
    })
    throw e
  }

  return {
    service: meta.issuer,
    did: meta.did,
    handle: data.handle,
    email: data.email,
    emailConfirmed: data.emailConfirmed,
    emailAuthFactor: data.emailAuthFactor,
    active: data.active,
    status: data.status,
    pdsUrl: meta.pdsUrl,
    isSelfHosted: !meta.issuer.startsWith(BSKY_SERVICE),
    authKind: meta.authKind,
    ...(meta.authKind === 'oauth' ? {isOauthSession: true} : {}),
    ...(meta.communitySlug ? {communitySlug: meta.communitySlug} : {}),
  }
}

export async function createOAuthSessionBundle(
  input: OAuthSessionInput,
  options?: {
    signal?: AbortSignal
    communitySlug?: string
  },
): Promise<OAuthBundleResult | null> {
  if (input.kind === 'public') {
    const {session} = input
    const issuer = session.serverMetadata.issuer
    const bundle = buildOAuthBundle(session, issuer)
    let account: SessionAccount
    try {
      let aud: string
      try {
        const tokenInfo = await withTimeout(
          session.getTokenInfo(false),
          OAUTH_RESTORE_TIMEOUT_MS,
          'getTokenInfo timed out',
        )
        aud = tokenInfo.aud
      } catch (e) {
        logger.error('createOAuthSessionBundle: getTokenInfo failed', {
          error: e instanceof Error ? e.message : String(e),
        })
        throw e
      }
      account = await hydrateOAuthAccount(bundle.pdsClient, {
        did: session.did,
        issuer,
        pdsUrl: aud,
        authKind: 'oauth',
        communitySlug: options?.communitySlug,
      })
    } catch (e) {
      disposeBundle(bundle)
      throw e
    }
    if (options?.signal?.aborted) {
      disposeBundle(bundle)
      return null
    }
    configureModerationForAccount(bundle, account)
    return {account, bundle}
  }

  const bundle = buildOAuthBundle(input.handle, input.issuer)
  let account: SessionAccount
  let extraAccounts: SessionAccount[] | undefined
  try {
    const primaryPromise = hydrateOAuthAccount(bundle.pdsClient, {
      did: input.did,
      issuer: input.issuer,
      pdsUrl: input.pdsUrl,
      authKind: 'bff',
      communitySlug: options?.communitySlug,
    })

    const extraPromise =
      input.extraAccounts && input.extraAccounts.length > 0
        ? Promise.allSettled(
            input.extraAccounts.map(async linked => {
              // Hydrate secondary accounts with a bare PDS client so we never overwrite global moderation.
              const pdsClient = buildPdsClient(buildOAuthAgent(linked.handle))
              try {
                return await hydrateOAuthAccount(pdsClient, {
                  did: linked.did,
                  issuer: linked.issuer,
                  pdsUrl: linked.pdsUrl,
                  authKind: 'bff',
                  timeoutMs: SECONDARY_ACCOUNT_HYDRATE_TIMEOUT_MS,
                })
              } finally {
                linked.handle.dispose()
              }
            }),
          )
        : Promise.resolve(undefined)

    const [primaryAccount, settledExtras] = await Promise.all([
      primaryPromise,
      extraPromise,
    ])
    account = primaryAccount
    if (settledExtras) {
      extraAccounts = settledExtras
        .filter(
          (r): r is PromiseFulfilledResult<SessionAccount> =>
            r.status === 'fulfilled',
        )
        .map(r => r.value)
    }

    if (options?.signal?.aborted) {
      disposeBundle(bundle)
      await input.rollback?.()
      return null
    }

    await input.commit?.()
  } catch (e) {
    disposeBundle(bundle)
    await input.rollback?.()
    throw e
  }

  configureModerationForAccount(bundle, account)
  return {
    account,
    bundle,
    ...(extraAccounts && extraAccounts.length > 0 ? {extraAccounts} : {}),
  }
}

export async function signInWithOAuth(
  identifier: string,
  {signal}: {signal?: AbortSignal} = {},
): Promise<OAuthSessionInput | null> {
  const doSignIn = async (id: string): Promise<OAuthSessionInput | null> => {
    if (isBffOAuthEnabled()) {
      return await startBffSignIn({handle: id, signal})
    }
    const client = getOAuthClient()
    /* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- Expo OAuth types do not resolve in Linux CI */
    const session: OAuthSession | undefined =
      Platform.OS === 'android'
        ? await signInNativeAndroid(client, id, {signal})
        : await client.signIn(id)
    /* eslint-enable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
    if (Platform.OS === 'web' || !session) {
      return null
    }
    return {kind: 'public', session}
  }

  try {
    return await doSignIn(identifier)
  } catch (e) {
    if (!isHandleResolutionError(e)) throw e
    if (signal?.aborted) throw new Error('OAUTH_CANCELLED')
    const did = await resolveDeactivatedHandle(identifier)
    if (signal?.aborted) throw new Error('OAUTH_CANCELLED')
    return await doSignIn(did)
  }
}

type OAuthRestoreClient = {
  restore(did: string): Promise<OAuthSession>
}

function restorePublicOAuthSession(did: string) {
  const client: OAuthRestoreClient = getOAuthClient()
  return client.restore(did)
}

function isTerminalPublicOAuthError(e: unknown, depth = 0): boolean {
  if (!e || typeof e !== 'object' || depth > 5) return false
  if (TERMINAL_OAUTH_ERRORS.some(ErrorClass => e instanceof ErrorClass)) {
    return true
  }
  if ('errors' in e && Array.isArray(e.errors)) {
    return e.errors.some(err => isTerminalPublicOAuthError(err, depth + 1))
  }
  return 'cause' in e && isTerminalPublicOAuthError(e.cause, depth + 1)
}

type OAuthModeHandler = {
  restore: (account: SessionAccount) => Promise<OAuthBundleResult>
  isTerminalResumeError: (error: unknown) => boolean
  isTransientResumeError: (
    error: unknown,
    errorCategory: ReturnType<typeof categorizeOauthError>,
  ) => boolean
  createDegradedHandle: (did: DidString) => OAuthSessionHandle
  logoutAccount: (
    account: SessionAccount,
    activeBundle?: OAuthSessionBundle,
  ) => void
  logoutAccounts: (
    accounts: SessionAccount[],
    activeAccount?: SessionAccount,
    activeBundle?: OAuthSessionBundle,
  ) => void
}

async function restorePublicOAuthBundle(
  account: SessionAccount,
): Promise<OAuthBundleResult> {
  let session: OAuthSession
  try {
    session = await withTimeout(
      restorePublicOAuthSession(account.did),
      OAUTH_RESTORE_TIMEOUT_MS,
      'OAuth session restore timed out',
    )
  } catch (e) {
    logger.error('oauthResumeSession: restore failed', {
      did: account.did,
      error: e instanceof Error ? e.message : String(e),
    })
    throw e
  }
  const result = await createOAuthSessionBundle(
    {kind: 'public', session},
    {communitySlug: account.communitySlug},
  )
  if (!result) {
    throw new Error('OAuth resume aborted')
  }
  return result
}

async function restoreBffOAuthBundle(
  account: SessionAccount,
): Promise<OAuthBundleResult> {
  const bffSession = await restoreBffSession(account.did)
  const result = await createOAuthSessionBundle(bffSession, {
    communitySlug: account.communitySlug,
  })
  if (!result) {
    throw new Error('OAuth resume aborted')
  }
  return result
}

function unregisterPublicOAuthPush(
  account: SessionAccount,
  activeBundle?: OAuthSessionBundle,
): void {
  const rawHandle = activeBundle ? bundleRawHandles.get(activeBundle) : null
  if (rawHandle) {
    void unregisterPushForHandle(rawHandle, account)
  }
}

const OAUTH_MODE_HANDLERS: Record<OAuthKind, OAuthModeHandler> = {
  oauth: {
    restore: restorePublicOAuthBundle,
    isTerminalResumeError: () => false,
    isTransientResumeError: (error, errorCategory) =>
      !isTerminalPublicOAuthError(error) &&
      TRANSIENT_RESUME_ERRORS.has(errorCategory),
    createDegradedHandle: did => lazyOAuthSession(did),
    logoutAccount: unregisterPublicOAuthPush,
    logoutAccounts: (_accounts, activeAccount, activeBundle) => {
      if (activeAccount && getOAuthKind(activeAccount) === 'oauth') {
        unregisterPublicOAuthPush(activeAccount, activeBundle)
      }
    },
  },
  bff: {
    restore: restoreBffOAuthBundle,
    isTerminalResumeError: isTerminalBffAuthFailure,
    isTransientResumeError: error =>
      !isTerminalBffAuthFailure(error) && isTransientBffError(error),
    createDegradedHandle: did => createDegradedBffHandle(did),
    logoutAccount: account => {
      void logoutBffAccount(account.did, {
        beforeRevoke: pushHandle =>
          unregisterPushForHandle(pushHandle, account),
      })
    },
    logoutAccounts: accounts => {
      if (accounts.length === 0) return
      const byDid = new Map<string, SessionAccount>(
        accounts.map(a => [a.did, a]),
      )
      void logoutEveryBffAccount([...byDid.keys()], {
        beforeRevoke: (did, pushHandle) => {
          const account = byDid.get(did)
          return account
            ? unregisterPushForHandle(pushHandle, account)
            : Promise.resolve()
        },
      })
    },
  },
}

export function isTerminalOAuthResumeError(
  account: Pick<SessionAccount, 'authKind' | 'isOauthSession'>,
  error: unknown,
): boolean {
  const kind = getOAuthKind(account)
  return kind ? OAUTH_MODE_HANDLERS[kind].isTerminalResumeError(error) : false
}

export async function resumeOAuthSessionBundleWithRetry(
  account: SessionAccount,
  keepOnTransientFailure = false,
): Promise<OAuthBundleResult> {
  const handler = OAUTH_MODE_HANDLERS[getOAuthKind(account) ?? 'oauth']
  let error: unknown
  let errorCategory: ReturnType<typeof categorizeOauthError> = 'unknown'

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await handler.restore(account)
    } catch (e) {
      error = e
    }
    errorCategory = categorizeOauthError(error)
    if (!handler.isTransientResumeError(error, errorCategory)) throw error
    // A timeout has already held the splash screen for the full budget.
    if (errorCategory === 'timeout') break
    if (attempt === 0) {
      await new Promise(r => setTimeout(r, OAUTH_RESUME_RETRY_DELAY_MS))
    }
  }

  if (!keepOnTransientFailure) throw error

  const degradedHandle = handler.createDegradedHandle(account.did)
  logger.warn('oauthResumeSession: keeping stored account after failure', {
    did: account.did,
    errorCategory,
  })
  emitOauthTelemetry({
    type: 'oauth:sessionResumeDegraded',
    payload: {errorCategory, message: truncateOauthMessage(error)},
  })
  const bundle = buildOAuthBundle(
    degradedHandle,
    account.service || account.pdsUrl || getBffOrigin(),
  )
  configureModerationForAccount(bundle, account)
  return {account, bundle}
}

function lazyOAuthSession(did: string): OAuthSessionHandle {
  let pending: Promise<OAuthSession> | undefined
  return {
    did: did as OAuthSession['did'],
    fetchHandler(url, init) {
      const restoring = (pending ??= restorePublicOAuthSession(did).catch(
        (e: unknown) => {
          pending = undefined
          throw e
        },
      ))
      return restoring.then(session => session.fetchHandler(url, init))
    },
  }
}

function unregisterPushForHandle(
  handle: OAuthSessionHandle,
  account: SessionAccount,
): Promise<void> {
  return unregisterPushToken([
    {
      client: buildAppviewClient(buildOAuthAgent(handle)),
      service: account.service,
      handle: account.handle,
    },
  ]).catch(() => {})
}

export function logoutOAuthAccount(
  account: SessionAccount,
  activeBundle?: OAuthSessionBundle,
): void {
  const kind = getOAuthKind(account)
  if (!kind) return
  OAUTH_MODE_HANDLERS[kind].logoutAccount(account, activeBundle)
}

export function logoutEveryOAuthAccount(
  accounts: SessionAccount[],
  activeAccount?: SessionAccount,
  activeBundle?: OAuthSessionBundle,
): void {
  const byKind: Record<OAuthKind, SessionAccount[]> = {oauth: [], bff: []}
  for (const account of accounts) {
    const kind = getOAuthKind(account)
    if (kind) byKind[kind].push(account)
  }
  for (const kind of Object.keys(OAUTH_MODE_HANDLERS) as OAuthKind[]) {
    OAUTH_MODE_HANDLERS[kind].logoutAccounts(
      byKind[kind],
      activeAccount,
      activeBundle,
    )
  }
}
