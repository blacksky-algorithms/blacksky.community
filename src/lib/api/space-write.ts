import {TID} from '@atproto/common-web'
import {type Client, lexStringify, type LexValue} from '@atproto/lex'

import {parseSpaceRecordUri, spaceOfRecordUri} from '#/lib/api/space-uri'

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
export const SPACE_LIST_SPACES = 'com.atproto.space.listSpaces'
export const SPACE_PUT_RECORD = 'com.atproto.space.putRecord'
export const SPACE_CREATE_SPACE = 'com.atproto.space.createSpace'
export const SPACE_DELETE_SPACE = 'com.atproto.space.deleteSpace'
export const MANAGED_SPACE_POLICY = 'com.atproto.managedspace.policy'
export const SERVICE_DESCRIBE = 'community.lexicon.service.describe'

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

/** Raised when the session was never granted access to this space. */
export class SpacePermissionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SpacePermissionError'
  }
}

/** Raised when the PDS answers that it has no such space. A write answers a deleted space this way too. */
export class SpaceMissingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SpaceMissingError'
  }
}

/** Raised when a record changed between being read and being replaced. */
export class SpaceSwapError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SpaceSwapError'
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

/**
 * How a PDS answers for a method it does not serve: 404 when it has never
 * heard of it, and 501 when it passed the call on to a service that has not.
 */
const unserved = (response: Response, body: XrpcErrorBody): boolean =>
  response.status === 404 ||
  response.status === 501 ||
  body.error === 'MethodNotImplemented'

/** How a PDS answers a sign-in that was not granted what the call needs. */
const unpermitted = (response: Response, body: XrpcErrorBody): boolean =>
  response.status === 403 &&
  (body.error === 'ScopeMissingError' || body.error === 'InsufficientScope')

function failure(response: Response, body: XrpcErrorBody): never {
  // This is how an account on a PDS without spaces is recognised.
  if (unserved(response, body)) {
    throw new SpaceUnsupportedError()
  }
  const message = body.message || body.error || `HTTP ${response.status}`
  if (unpermitted(response, body)) {
    throw new SpacePermissionError(message)
  }
  if (body.error === 'SpaceNotFound' || body.error === 'SpaceDeleted') {
    throw new SpaceMissingError(message)
  }
  throw new Error(message)
}

/**
 * Whether the account's PDS can make a space and write to it. A PDS that
 * describes itself is taken at its word. Any other is asked for the method
 * that makes a space, in a way that can make none.
 */
export async function spacesSupported(client: Client): Promise<boolean> {
  const described = await spaceQuery(client, SERVICE_DESCRIBE, {})
  if (described.ok) {
    const {methods} = (await described.json().catch(() => ({}))) as {
      methods?: {value?: string}[]
    }
    if (Array.isArray(methods)) {
      const served = new Set(methods.map(method => method.value))
      return served.has(SPACE_CREATE_SPACE) && served.has(SPACE_CREATE_RECORD)
    }
  }
  const response = await spaceQuery(client, SPACE_CREATE_SPACE, {})
  if (unserved(response, await errorBody(response))) return false
  // A PDS that is busy or failing has said nothing about the method.
  if (response.status === 429 || response.status >= 500) {
    throw new Error(`HTTP ${response.status}`)
  }
  return true
}

/**
 * Whether this sign-in was granted the account's own spaces of `spaceType`.
 * Asked by listing them, which changes nothing. Any answer but a refusal for
 * the missing permission leaves the question to the write itself.
 */
export async function spacesPermitted(
  client: Client,
  spaceType: string,
): Promise<boolean> {
  const response = await spaceQuery(client, SPACE_LIST_SPACES, {
    spaceType,
    spaceDid: authenticatedRepo(client),
    limit: '1',
  })
  if (response.ok) return true
  const body = await errorBody(response)
  if (unpermitted(response, body)) return false
  if (unserved(response, body)) return true
  if (response.status === 429 || response.status >= 500) {
    throw new Error(`HTTP ${response.status}`)
  }
  return true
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

/**
 * Makes a space of the caller's that `managingApp` decides access to, unless
 * it is already there.
 */
export async function spaceCreateSpace(
  client: Client,
  spaceType: string,
  skey: string,
  managingApp: string,
): Promise<void> {
  const response = await spaceXrpc(client, SPACE_CREATE_SPACE, {
    spaceType,
    skey,
    policy: {$type: MANAGED_SPACE_POLICY, managingApp},
  })
  if (response.ok) return
  const body = await errorBody(response)
  if (body.error === 'SpaceAlreadyExists') return
  failure(response, body)
}

/** Deletes a space of the caller's, and with it what they wrote there. */
export async function spaceDeleteSpace(
  client: Client,
  space: string,
): Promise<void> {
  const response = await spaceXrpc(client, SPACE_DELETE_SPACE, {space})
  if (response.ok) return
  const body = await errorBody(response)
  if (body.error === 'SpaceNotFound') return
  failure(response, body)
}

// Older rsky-pds builds answer RecordExists.
const EXISTS = new Set(['RecordAlreadyExists', 'RecordExists'])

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
    if (EXISTS.has(body.error ?? '')) {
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

export type SpaceRecord = {cid: string; value: unknown}

const ABSENT = new Set(['RecordNotFound', 'RepoNotFound'])

/** One of the caller's own records in `space`, if it is there. */
export async function spaceGetRecord(
  client: Client,
  space: string,
  collection: string,
  rkey: string,
): Promise<SpaceRecord | undefined> {
  const repo = authenticatedRepo(client)
  const response = await spaceQuery(client, SPACE_GET_RECORD, {
    space,
    repo,
    collection,
    rkey,
  })
  if (!response.ok) {
    const body = await errorBody(response)
    if (body.error && ABSENT.has(body.error)) return undefined
    return failure(response, body)
  }
  const data = (await response.json()) as Partial<SpaceRecord>
  if (!data.cid) {
    throw new Error('Space host returned no record reference')
  }
  return {cid: data.cid, value: data.value}
}

/**
 * Writes one of the caller's own records in `space` under a key that is
 * known. With `swapRecord`, only the version that was read is replaced.
 */
export async function spacePutRecord(
  client: Client,
  space: string,
  collection: string,
  rkey: string,
  record: Record<string, unknown>,
  swapRecord?: string,
): Promise<SpaceWriteResult> {
  const repo = authenticatedRepo(client)
  const response = await spaceXrpc(client, SPACE_PUT_RECORD, {
    space,
    repo,
    collection,
    rkey,
    record,
    ...(swapRecord ? {swapRecord} : {}),
  })
  if (!response.ok) {
    const body = await errorBody(response)
    if (body.error === 'InvalidSwap') {
      throw new SpaceSwapError(body.message || body.error)
    }
    return failure(response, body)
  }
  const data = (await response.json()) as Partial<SpaceWriteResult>
  if (!data.uri || !data.cid) {
    throw new Error('Space host returned no record reference')
  }
  return {uri: data.uri, cid: data.cid}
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
  if (!response.ok) return failure(response, await errorBody(response))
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
 * The three interactions below answer `null` for anything that is not a space
 * record, so a caller reads as `spaceX(...) ?? publicX(...)`. The routing lives
 * here rather than in the mutation hooks so it can be tested without them.
 */

/** Like `uri` in its own space, or null if it is not a space record. */
export function spaceLikeIfSpace(
  client: Client,
  uri: string,
  cid: string,
): Promise<SpaceWriteResult> | null {
  const space = spaceOfRecordUri(uri)
  return space ? spaceLike(client, space, {uri, cid}) : null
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
  const space = spaceOfRecordUri(uri)
  return space
    ? spaceCreateRecord(client, space, REPOST_COLLECTION, {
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
  const space = spaceOfRecordUri(likeUri)
  return space ? spaceUnlike(client, space, likeUri) : null
}

/** Delete one's own space record, or null if `uri` is not one. */
export function spaceDeleteIfSpace(
  client: Client,
  uri: string,
): Promise<void> | null {
  const ref = parseSpaceRecordUri(uri)
  return ref
    ? spaceDeleteRecord(
        client,
        spaceOfRecordUri(uri)!,
        ref.collection,
        ref.rkey,
      )
    : null
}
