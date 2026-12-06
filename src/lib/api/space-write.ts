import {TID} from '@atproto/common-web'
import {type Client, lexStringify, type LexValue} from '@atproto/lex'

import {parseSpaceRecordUri, spaceUriOf} from '#/lib/api/space-uri'

/**
 * Writes into a permissioned space.
 *
 * A space record goes to the account's **own PDS**. The local stack does not
 * implement the 0016 PDS methods yet, so development may point these requests
 * at its same-origin edge instead. That means **no `atproto-proxy` header**:
 * proxying would send the write to the appview, which is not where this
 * content lives. The request remains DPoP-signed by the client, and the space
 * host verifies that token itself.
 *
 * Records are sent as raw JSON rather than through typed builders. A like or a
 * reply inside a space refers to other space records, whose URIs are not valid
 * at-uris, so SDK-side lexicon validation would reject them; the receiving
 * host stores records shape-agnostically and the syncers validate instead.
 */

export const SPACE_CREATE_RECORD = 'com.atproto.space.createRecord'
export const SPACE_DELETE_RECORD = 'com.atproto.space.deleteRecord'
export const SPACE_GET_RECORD = 'com.atproto.space.getRecord'
export const SPACE_PUT_RECORD = 'com.atproto.space.putRecord'
const SPACE_APPLY_WRITES = 'com.atproto.space.applyWrites'
const SPACE_LIST_RECORDS = 'com.atproto.space.listRecords'

export const POST_COLLECTION = 'app.bsky.feed.post'
export const LIKE_COLLECTION = 'app.bsky.feed.like'
export const REPOST_COLLECTION = 'app.bsky.feed.repost'

const LOCAL_SPACE_XRPC_ORIGIN =
  __DEV__ &&
  process.env.NODE_ENV !== 'test' &&
  process.env.EXPO_PUBLIC_SPACE_XRPC_ORIGIN

export type SpaceWriteResult = {
  uri: string
  cid: string
}

/** Raised when the PDS does not serve the space methods at all. */
export class SpaceUnsupportedError extends Error {
  constructor() {
    super('This account’s server does not support private feeds yet')
    this.name = 'SpaceUnsupportedError'
  }
}

export class SpaceRateLimitedError extends Error {
  constructor(message?: string) {
    super(message || 'Too many writes to this space, try again later')
    this.name = 'SpaceRateLimitedError'
  }
}

async function spaceXrpc(
  client: Client,
  method: string,
  body: unknown,
): Promise<Response> {
  const path = `/xrpc/${method}`
  const url = LOCAL_SPACE_XRPC_ORIGIN
    ? `${LOCAL_SPACE_XRPC_ORIGIN}${path}`
    : path
  return client.agent.fetchHandler(url as `/${string}`, {
    method: 'POST',
    // Deliberately no `atproto-proxy`: this write belongs to the account's own
    // PDS, not the appview.
    headers: {'Content-Type': 'application/json'},
    // Blob references are CID objects, which plain JSON does not encode as links.
    body: lexStringify(body as LexValue),
  })
}

async function spaceQuery(
  client: Client,
  method: string,
  params: Record<string, string>,
): Promise<Response> {
  const path = `/xrpc/${method}?${new URLSearchParams(params)}`
  const url = LOCAL_SPACE_XRPC_ORIGIN
    ? `${LOCAL_SPACE_XRPC_ORIGIN}${path}`
    : path
  return client.agent.fetchHandler(url as `/${string}`, {method: 'GET'})
}

function authenticatedRepo(client: Client): string {
  const repo = client.did
  if (!repo) {
    throw new Error('Sign in before writing to a private space')
  }
  return repo
}

type XrpcErrorBody = {message?: string; error?: string}

async function errorBody(response: Response): Promise<XrpcErrorBody> {
  return (await response.json().catch(() => ({}))) as XrpcErrorBody
}

function failure(response: Response, body: XrpcErrorBody): never {
  // A PDS that has never heard of the space methods answers 404 rather than an
  // XRPC error, or 501 from an XRPC server without the route, which is how a
  // foreign-PDS account is recognised.
  if (
    response.status === 404 ||
    response.status === 501 ||
    body.error === 'MethodNotImplemented'
  ) {
    throw new SpaceUnsupportedError()
  }
  if (response.status === 429) {
    throw new SpaceRateLimitedError(body.message)
  }
  throw new Error(body.message || body.error || `HTTP ${response.status}`)
}

async function existingRecord(
  client: Client,
  space: string,
  repo: string,
  collection: string,
  rkey: string,
): Promise<SpaceWriteResult> {
  const response = await spaceQuery(client, SPACE_GET_RECORD, {
    space,
    repo,
    collection,
    rkey,
  })
  if (!response.ok) return failure(response, await errorBody(response))
  const data = (await response.json()) as Partial<SpaceWriteResult>
  if (!data.uri || !data.cid) {
    throw new Error('Space host returned no record reference')
  }
  return {uri: data.uri, cid: data.cid}
}

/** Create a record in the caller's permissioned repo within `space`. */
export async function spaceCreateRecord(
  client: Client,
  space: string,
  collection: string,
  record: Record<string, unknown>,
  rkey?: string,
): Promise<SpaceWriteResult> {
  const repo = authenticatedRepo(client)
  const recordKey = rkey ?? TID.nextStr()
  const response = await spaceXrpc(client, SPACE_CREATE_RECORD, {
    space,
    repo,
    collection,
    record,
    rkey: recordKey,
  })
  if (!response.ok) {
    const body = await errorBody(response)
    if (body.error === 'RecordExists') {
      return existingRecord(client, space, repo, collection, recordKey)
    }
    return failure(response, body)
  }
  const data = (await response.json()) as Partial<SpaceWriteResult>
  if (!data.uri || !data.cid) {
    throw new Error('Space host returned no record reference')
  }
  return {uri: data.uri, cid: data.cid}
}

/** Create or replace one of the caller's records in `space`. */
export async function spacePutRecord(
  client: Client,
  space: string,
  collection: string,
  rkey: string,
  record: Record<string, unknown>,
): Promise<SpaceWriteResult> {
  const repo = authenticatedRepo(client)
  const response = await spaceXrpc(client, SPACE_PUT_RECORD, {
    space,
    repo,
    collection,
    rkey,
    record,
  })
  if (!response.ok) return failure(response, await errorBody(response))
  const data = (await response.json()) as Partial<SpaceWriteResult>
  if (!data.uri || !data.cid) {
    throw new Error('Space host returned no record reference')
  }
  return {uri: data.uri, cid: data.cid}
}

/** The value of a record in `space`, or null if absent. */
export async function spaceGetRecordValue(
  client: Client,
  space: string,
  repo: string,
  collection: string,
  rkey: string,
): Promise<unknown> {
  const response = await spaceQuery(client, SPACE_GET_RECORD, {
    space,
    repo,
    collection,
    rkey,
  })
  if (response.ok) {
    return ((await response.json()) as {value?: unknown}).value ?? null
  }
  const body = await errorBody(response)
  if (body.error === 'RecordNotFound') return null
  return failure(response, body)
}

/** Delete one of the caller's own records from `space`. */
export async function spaceDeleteRecord(
  client: Client,
  space: string,
  collection: string,
  rkey: string,
): Promise<void> {
  const repo = authenticatedRepo(client)
  const response = await spaceXrpc(client, SPACE_DELETE_RECORD, {
    space,
    repo,
    collection,
    rkey,
  })
  if (response.ok) return
  const body = await errorBody(response)
  if (body.error === 'RecordNotFound') return
  return failure(response, body)
}

export type SpaceCreateOp = {
  $type: 'com.atproto.space.applyWrites#create'
  collection: string
  rkey: string
  value: Record<string, unknown>
}

/** Create several records in the caller's repo within `space` in one commit. */
export async function spaceApplyWrites(
  client: Client,
  space: string,
  writes: SpaceCreateOp[],
): Promise<void> {
  const repo = authenticatedRepo(client)
  const response = await spaceXrpc(client, SPACE_APPLY_WRITES, {
    space,
    repo,
    writes,
    validate: false,
  })
  if (!response.ok) return failure(response, await errorBody(response))
}

/** Every rkey of `collection` in the caller's repo within `space`. */
export async function spaceListRecordKeys(
  client: Client,
  space: string,
  collection: string,
): Promise<Set<string>> {
  const repo = authenticatedRepo(client)
  const rkeys = new Set<string>()
  let cursor: string | undefined
  do {
    const params: Record<string, string> = {
      space,
      repo,
      collection,
      limit: '1000',
      excludeValues: 'true',
    }
    if (cursor) params.cursor = cursor
    const response = await spaceQuery(client, SPACE_LIST_RECORDS, params)
    if (!response.ok) {
      const body = await errorBody(response)
      // A repo that has never written to the space has no records in it yet.
      if (body.error === 'SpaceNotFound') return rkeys
      return failure(response, body)
    }
    const data = (await response.json()) as {
      cursor?: string
      records?: {rkey: string}[]
    }
    for (const record of data.records ?? []) rkeys.add(record.rkey)
    cursor = data.records?.length ? data.cursor : undefined
  } while (cursor)
  return rkeys
}

/**
 * Like a post inside a space.
 *
 * The like is written into the **permissioned repo**, never the public one: a
 * public like whose subject is a space URI would announce that the private
 * post exists, and to whom.
 */
export async function spaceLike(
  client: Client,
  space: string,
  subject: {uri: string; cid: string},
): Promise<SpaceWriteResult> {
  return spaceCreateRecord(client, space, LIKE_COLLECTION, {
    $type: LIKE_COLLECTION,
    subject: {uri: subject.uri, cid: subject.cid},
    createdAt: new Date().toISOString(),
  })
}

/** Remove a like previously written into `space`. */
export async function spaceUnlike(
  client: Client,
  space: string,
  likeUri: string,
): Promise<void> {
  const rkey = likeUri.split('/').pop()
  if (!rkey) throw new Error(`Unusable like uri: ${likeUri}`)
  return spaceDeleteRecord(client, space, LIKE_COLLECTION, rkey)
}

/*
 * The interactions below answer `null` for anything that is not a space
 * record, so a caller reads as `spaceX(...) ?? publicX(...)`. The routing lives
 * here rather than in the mutation hooks so it can be tested without them.
 */

/** Like `uri` in its own space, or null if it is not a space record. */
export function spaceLikeIfSpace(
  client: Client,
  uri: string,
  cid: string,
): Promise<SpaceWriteResult> | null {
  const ref = parseSpaceRecordUri(uri)
  return ref ? spaceLike(client, spaceUriOf(ref), {uri, cid}) : null
}

/**
 * Repost `uri` in its own space, or null if it is not a space record. Undoing
 * it is `spaceDeleteIfSpace` on the repost's URI.
 */
export function spaceRepostIfSpace(
  client: Client,
  uri: string,
  cid: string,
): Promise<SpaceWriteResult> | null {
  const ref = parseSpaceRecordUri(uri)
  return ref
    ? spaceCreateRecord(client, spaceUriOf(ref), REPOST_COLLECTION, {
        $type: REPOST_COLLECTION,
        subject: {uri, cid},
        createdAt: new Date().toISOString(),
      })
    : null
}

/** Undo a like held in a space, or null if `likeUri` is not a space record. */
export function spaceUnlikeIfSpace(
  client: Client,
  likeUri: string,
): Promise<void> | null {
  const ref = parseSpaceRecordUri(likeUri)
  return ref ? spaceUnlike(client, spaceUriOf(ref), likeUri) : null
}

/** Delete one's own space record, or null if `uri` is not one. */
export function spaceDeleteIfSpace(
  client: Client,
  uri: string,
): Promise<void> | null {
  const ref = parseSpaceRecordUri(uri)
  return ref
    ? spaceDeleteRecord(client, spaceUriOf(ref), ref.collection, ref.rkey)
    : null
}
