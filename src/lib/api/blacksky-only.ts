import {type Client} from '@atproto/lex'
import {AtUri} from '@atproto/syntax'
import {t} from '@lingui/core/macro'

import {communityXrpc} from '#/lib/api/community'
import {spaceUriOf} from '#/lib/api/space-uri'
import {
  POST_COLLECTION,
  spaceDeleteRecord,
  SpaceUnsupportedError,
} from '#/lib/api/space-write'
import {BLACKSKY_COMMUNITY_DID} from '#/lib/constants'
import {type SessionAccount} from '#/state/session/types'
import {com} from '#/lexicons'

const BLACKSKY_SPACE_TYPE = 'community.blacksky.feed'
export const BLACKSKY_SPACE_URI = spaceUriOf({
  spaceDid: BLACKSKY_COMMUNITY_DID,
  spaceType: BLACKSKY_SPACE_TYPE,
  skey: 'blacksky',
})

export const LEGACY_POST_COLLECTION = 'community.blacksky.feed.post'

type ScopedAccount = Pick<SessionAccount, 'isOauthSession' | 'oauthScope'>

/**
 * Whether the session may write posts into the Blacksky space.
 *
 * A bare `space:` grant names no collections because the PDS fills in the
 * space type's declared defaults; it may hand the scope back either bare or
 * with those collections spelled out.
 */
export function hasBlackskySpaceScope(account?: ScopedAccount): boolean {
  if (!account?.isOauthSession || !account.oauthScope) return false
  return account.oauthScope.split(' ').some(scope => {
    const [resource, query = ''] = scope.split('?')
    if (resource !== `space:${BLACKSKY_SPACE_TYPE}`) return false
    const params = new URLSearchParams(query)
    const authority = params.get('authority')
    const actions = params.getAll('action')
    const collections = params.getAll('collection')
    return (
      (authority === '*' || authority === BLACKSKY_COMMUNITY_DID) &&
      (actions.length === 0 || actions.includes('create')) &&
      (collections.length === 0 ||
        collections.includes('*') ||
        collections.includes(POST_COLLECTION))
    )
  })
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
  const res = await communityXrpc(
    pdsClient,
    'community.blacksky.feed.deletePost',
    {body: {uri}},
  )
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {error?: string}
    if (err.error !== 'PostNotFound') {
      throw new Error(err.error || `deletePost failed: ${res.status}`)
    }
  }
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
