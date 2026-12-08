import {type Client} from '@atproto/lex'
import {AtUri} from '@atproto/syntax'
import {t} from '@lingui/core/macro'

import {communityXrpc} from '#/lib/api/community'
import {
  isSpaceRecordUri,
  spaceOfRecordUri,
  spaceUriOf,
} from '#/lib/api/space-uri'
import {
  POST_COLLECTION,
  spaceDeleteRecord,
  SpaceUnsupportedError,
} from '#/lib/api/space-write'
import {BLACKSKY_COMMUNITY_DID} from '#/lib/constants'
import {type SessionAccount} from '#/state/session/types'
import {com} from '#/lexicons'

const BLACKSKY_SPACE_TYPE = 'community.blacksky.feed'
const BLACKSKY_SPACE_KEY = 'blacksky'
export const BLACKSKY_SPACE_URI = spaceUriOf({
  spaceDid: BLACKSKY_COMMUNITY_DID,
  spaceType: BLACKSKY_SPACE_TYPE,
  skey: BLACKSKY_SPACE_KEY,
})

export const LEGACY_POST_COLLECTION = 'community.blacksky.feed.post'

export const isBlackskySpaceRecordUri = (uri: unknown): boolean =>
  spaceOfRecordUri(uri) === BLACKSKY_SPACE_URI

// Only the Blacksky space declares the repost collection.
export const isRepostableUri = (uri: string): boolean =>
  !isSpaceRecordUri(uri) || isBlackskySpaceRecordUri(uri)

type ScopedAccount = Pick<SessionAccount, 'isOauthSession' | 'oauthScope'>

// Single-valued params follow the oauth-scopes grammar: a repeated one makes
// the whole scope invalid, and an absent one takes its default.
function singleParamIn(
  params: URLSearchParams,
  key: string,
  allowed: string[],
  fallback?: string,
): boolean {
  const values = params.getAll(key)
  if (values.length > 1) return false
  const value = values[0] ?? fallback
  return value !== undefined && allowed.includes(value)
}

function grantsBlackskySpace(scope: string): boolean {
  const [resource, query = ''] = scope.split('?')
  if (resource !== `space:${BLACKSKY_SPACE_TYPE}`) return false
  const params = new URLSearchParams(query)
  const actions = params.getAll('action')
  const collections = params.getAll('collection')
  const allows = (action: string) =>
    actions.length === 0 || actions.includes(action)
  return (
    singleParamIn(params, 'authority', ['*', BLACKSKY_COMMUNITY_DID]) &&
    singleParamIn(params, 'skey', ['*', BLACKSKY_SPACE_KEY], '*') &&
    (allows('read') || actions.includes('read_self')) &&
    allows('create') &&
    allows('delete') &&
    (collections.length === 0 ||
      collections.includes('*') ||
      collections.includes(POST_COLLECTION))
  )
}

/**
 * Whether the session may post, backfill and delete in the Blacksky space.
 *
 * A bare `space:` grant names no collections because the PDS fills in the
 * space type's declared defaults; it may hand the scope back either bare or
 * with those collections spelled out.
 */
export function hasBlackskySpaceScope(account?: ScopedAccount): boolean {
  if (!account?.isOauthSession || !account.oauthScope) return false
  return account.oauthScope.split(' ').some(grantsBlackskySpace)
}

/**
 * Whether resuming this saved account would bring back a session that cannot
 * post Blacksky Only. Only a fresh sign-in is granted the space scope, so
 * resuming it would send the user straight back to the re-auth prompt.
 */
export function needsBlackskySpaceReauth(
  account: ScopedAccount,
  migrated: boolean,
): boolean {
  return migrated && !!account.isOauthSession && !hasBlackskySpaceScope(account)
}

export class BlackskyOnlyAccessError extends Error {
  constructor(public readonly reason: 'reauth' | 'appPassword') {
    super(
      reason === 'reauth'
        ? t`Sign in again to keep posting Blacksky Only.`
        : t`Blacksky Only posts can't be made with an app password. Sign in with your account to post. You can still read Blacksky Only posts.`,
    )
    this.name = 'BlackskyOnlyAccessError'
  }
}

export function assertBlackskySpaceWrite(account?: ScopedAccount) {
  if (!account?.isOauthSession) {
    throw new BlackskyOnlyAccessError('appPassword')
  }
  if (!hasBlackskySpaceScope(account)) {
    throw new BlackskyOnlyAccessError('reauth')
  }
}

/**
 * Delete a legacy Blacksky Only post: the public stub, the AppView row and,
 * for a session that can reach the space, its backfilled copy there. Every
 * step is idempotent, so a retry after a partial failure converges.
 */
export async function deleteLegacyBlackskyOnlyPost(
  pdsClient: Client,
  uri: string,
  account?: ScopedAccount,
) {
  const {host, rkey} = new AtUri(uri)
  await pdsClient.call(com.atproto.repo.deleteRecord, {
    repo: host,
    collection: LEGACY_POST_COLLECTION,
    rkey,
  })
  await deleteAppviewPost(pdsClient, uri)
  if (!hasBlackskySpaceScope(account)) return
  try {
    await spaceDeleteRecord(
      pdsClient,
      BLACKSKY_SPACE_URI,
      POST_COLLECTION,
      rkey,
    )
  } catch (e) {
    // A PDS without spaces can hold no copy.
    if (!(e instanceof SpaceUnsupportedError)) throw e
  }
}

// A removed member's delete never syncs to the AppView, so its row is removed
// directly; when the sync wins there is nothing left to find.
export async function deleteBlackskySpacePostRow(
  pdsClient: Client,
  uri: string,
) {
  if (!isBlackskySpaceRecordUri(uri)) return
  await deleteAppviewPost(pdsClient, uri)
}

async function deleteAppviewPost(pdsClient: Client, uri: string) {
  const res = await communityXrpc(
    pdsClient,
    'community.blacksky.feed.deletePost',
    {body: {uri}},
  )
  if (res.ok) return
  const err = (await res.json().catch(() => ({}))) as {error?: string}
  if (err.error !== 'PostNotFound') {
    throw new Error(err.error || `deletePost failed: ${res.status}`)
  }
}
