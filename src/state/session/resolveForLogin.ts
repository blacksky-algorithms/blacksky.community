import {type DidString, type HandleString} from '@atproto/syntax'

import {BSKY_SERVICE, PUBLIC_BSKY_SERVICE} from '#/lib/constants'
import {createServiceClient} from '#/lib/lexClient'
import {isNetworkError} from '#/lib/strings/errors'
import {buildHandleCandidates} from '#/lib/strings/handles'
import {getErrorName, getErrorStatus, matchXrpcError} from '#/lib/xrpc-error'
import {com} from '#/lexicons'

export function isHandleResolutionError(e: unknown): boolean {
  if (e && typeof e === 'object') {
    if ('name' in e) {
      const name = (e as {name?: unknown}).name
      if (name === 'IdentityResolverError' || name === 'HandleResolverError') {
        return true
      }
    }
    if (
      'error' in e &&
      (e as {error?: unknown}).error === 'identity_resolution_failed'
    ) {
      return true
    }
  }
  const s = String(e)
  return (
    s.includes('Unable to resolve handle') ||
    s.includes('does not resolve to a DID') ||
    s.includes('Failed to resolve identity') ||
    s.includes('identity_resolution_failed')
  )
}

export async function resolveBareNameToHandles(
  name: string,
  availableUserDomains?: string[],
): Promise<string[]> {
  const candidates = buildHandleCandidates(name, availableUserDomains)
  const appview = createServiceClient(PUBLIC_BSKY_SERVICE)
  const results = await Promise.allSettled(
    candidates.map(handle =>
      appview.call(com.atproto.identity.resolveHandle, {
        handle: handle as HandleString,
      }),
    ),
  )
  const matches = candidates.filter((_, i) => results[i].status === 'fulfilled')
  // only a definite not-found proves a candidate doesn't exist; a transient
  // failure on the user's real domain must not let a lookalike domain win
  const retryableFailure = results.find(
    r => r.status === 'rejected' && !isHandleResolutionError(r.reason),
  )
  if (retryableFailure?.status === 'rejected') {
    throw retryableFailure.reason
  }
  return matches
}

export class AccountTakendownError extends Error {
  constructor(readonly service: string) {
    super('Account has been taken down')
  }
}

export async function resolveDeactivatedHandle(
  identifier: string,
): Promise<string> {
  if (identifier.startsWith('did:')) {
    return identifier
  }
  const appview = createServiceClient(PUBLIC_BSKY_SERVICE)
  let did: string
  try {
    const res = await appview.call(com.atproto.identity.resolveHandle, {
      handle: identifier as HandleString,
    })
    did = res.did
  } catch (e) {
    if (isNetworkError(e)) throw e
    // A taken-down handle stops resolving, but its PDS still names the takedown.
    if (await isRepoTakendown(identifier)) {
      throw new AccountTakendownError(BSKY_SERVICE)
    }
    throw new Error('Unable to resolve handle')
  }

  const pds = createServiceClient(BSKY_SERVICE)
  let active: boolean | undefined
  let status: string | undefined
  try {
    const res = await pds.call(com.atproto.sync.getRepoStatus, {
      did: did as DidString,
    })
    active = res.active
    status = res.status
  } catch (e) {
    if (
      getErrorStatus(e) === 404 ||
      matchXrpcError(e, com.atproto.sync.getRepoStatus) === 'RepoNotFound'
    ) {
      return did
    }
    if (isNetworkError(e)) throw e
    throw new Error('Unable to verify account status')
  }
  if (active || status === 'deactivated') {
    return did
  }
  if (status === 'takendown') {
    throw new AccountTakendownError(BSKY_SERVICE)
  }
  if (status === 'suspended') {
    throw new Error('Account has been suspended')
  }
  throw new Error('Unable to verify account status')
}

async function isRepoTakendown(handle: string): Promise<boolean> {
  try {
    await createServiceClient(BSKY_SERVICE).call(
      com.atproto.repo.describeRepo,
      {repo: handle as HandleString},
    )
    return false
  } catch (e) {
    return getErrorName(e) === 'RepoTakendown'
  }
}
