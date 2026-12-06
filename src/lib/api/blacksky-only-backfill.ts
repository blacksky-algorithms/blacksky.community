import {type Client, jsonToLex} from '@atproto/lex'
import {AtUri} from '@atproto/syntax'

import {
  BLACKSKY_SPACE_URI,
  LEGACY_POST_COLLECTION,
} from '#/lib/api/blacksky-only'
import {communityXrpc} from '#/lib/api/community'
import {isSpaceRecordUri} from '#/lib/api/space-uri'
import {toSpaceFeedPage} from '#/lib/api/space-views'
import {
  POST_COLLECTION,
  spaceApplyWrites,
  type SpaceCreateOp,
  spaceListRecordKeys,
  SpaceRateLimitedError,
} from '#/lib/api/space-write'
import {type app} from '#/lexicons'
import {account} from '#/storage'

const BACKFILL_PAGE_SIZE = 30

const COPIED_FIELDS = [
  'text',
  'facets',
  'langs',
  'embed',
  'reply',
  'labels',
  'tags',
  'createdAt',
] as const

export type BackfillResult = 'done' | 'rateLimited'

function legacyRkey(item: app.bsky.feed.defs.FeedViewPost, did: string) {
  if (item.reason || isSpaceRecordUri(item.post.uri)) return null
  const uri = new AtUri(item.post.uri)
  return uri.host === did && uri.collection === LEGACY_POST_COLLECTION
    ? uri.rkey
    : null
}

/**
 * The space copy of a legacy post. Embeds keep their original blob refs, which
 * the public stub still holds on the PDS, so nothing is re-uploaded.
 */
function toSpaceCopy(record: unknown): Record<string, unknown> {
  const source = record as Record<string, unknown>
  const copy: Record<string, unknown> = {$type: POST_COLLECTION}
  for (const field of COPIED_FIELDS) {
    if (source[field] !== undefined) copy[field] = source[field]
  }
  return copy
}

async function fetchOwnPage(
  appviewClient: Client,
  did: string,
  cursor?: string,
) {
  const res = await communityXrpc(
    appviewClient,
    'community.blacksky.feed.getCommunityFeed',
    {params: {actor: did, limit: BACKFILL_PAGE_SIZE, cursor}},
  )
  if (!res.ok) throw new Error(`getCommunityFeed failed: ${res.status}`)
  return toSpaceFeedPage(jsonToLex(await res.json()))
}

const running = new Map<string, Promise<BackfillResult>>()

/**
 * Copy the account's legacy Blacksky Only posts into the Blacksky space, one
 * feed page per commit. Records already in the space are skipped, so an
 * interrupted run resumes without duplicates. A 429 stops the run with the
 * unfinished page saved, leaving the remaining write budget for new posts.
 */
export function backfillLegacyPosts(opts: {
  appviewClient: Client
  pdsClient: Client
  did: string
}): Promise<BackfillResult> {
  let run = running.get(opts.did)
  if (!run) {
    run = runBackfill(opts).finally(() => running.delete(opts.did))
    running.set(opts.did, run)
  }
  return run
}

async function runBackfill({
  appviewClient,
  pdsClient,
  did,
}: {
  appviewClient: Client
  pdsClient: Client
  did: string
}): Promise<BackfillResult> {
  let state = account.get([did, 'blackskyOnlyBackfill']) ?? {}
  if (state.done) return 'done'
  const existing = await spaceListRecordKeys(
    pdsClient,
    BLACKSKY_SPACE_URI,
    POST_COLLECTION,
  )
  for (;;) {
    const page = await fetchOwnPage(appviewClient, did, state.cursor)
    const writes: SpaceCreateOp[] = []
    for (const item of page.feed) {
      const rkey = legacyRkey(item, did)
      if (!rkey || existing.has(rkey)) continue
      writes.push({
        $type: 'com.atproto.space.applyWrites#create',
        collection: POST_COLLECTION,
        rkey,
        value: toSpaceCopy(item.post.record),
      })
    }
    if (writes.length) {
      try {
        await spaceApplyWrites(pdsClient, BLACKSKY_SPACE_URI, writes)
      } catch (e) {
        if (e instanceof SpaceRateLimitedError) return 'rateLimited'
        throw e
      }
      for (const write of writes) existing.add(write.rkey)
    }
    // A page can filter down to nothing, so only a missing or repeated cursor
    // marks the end.
    state =
      page.cursor && page.cursor !== state.cursor
        ? {cursor: page.cursor}
        : {done: true}
    account.set([did, 'blackskyOnlyBackfill'], state)
    if (state.done) return 'done'
  }
}
