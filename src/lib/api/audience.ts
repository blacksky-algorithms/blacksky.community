import {TID} from '@atproto/common-web'
import {type Client, jsonToLex} from '@atproto/lex'
import {type AtUriString} from '@atproto/syntax'

import {HOME_APPVIEW_PINNED_OPTS} from '#/lib/constants'
import {BLUESKY_PROXY_DID} from '#/env'
import {app} from '#/lexicons'
import {communityXrpc} from './community'
import {parseSpaceRecordUri, parseSpaceUri} from './space-uri'
import {
  spaceCreateSpace,
  spaceGetRecord,
  spacePutRecord,
  SpaceSwapError,
} from './space-write'

export const AUDIENCE_SPACE_TYPE = 'community.blacksky.audience'
export const MUTUALS = 'mutuals'
const GET_SPACE = 'community.blacksky.audience.getSpace'
const ENSURE = 'community.blacksky.audience.ensure'
const DETACH_QUOTE = 'community.blacksky.audience.detachQuote'
const GET_MUTUALS = 'community.blacksky.audience.getMutuals'
const LIST_APPS = 'community.blacksky.audience.listApps'
export const APPS_COLLECTION = 'community.blacksky.audience.apps'
const APPS_RKEY = 'self'
// The most apps the record may name in either list.
const MAX_APPS = 100

// An audience space is named in the `at:space/` form and no other.
const SPACE_PREFIX = 'at:space/'
const inSpaceForm = (uri: unknown): boolean =>
  typeof uri === 'string' && uri.startsWith(SPACE_PREFIX)

export const audienceSpaceUri = (did: string, skey: string): string =>
  `${SPACE_PREFIX}${did}/${AUDIENCE_SPACE_TYPE}/${skey}`

export const isAudienceSpaceUri = (space: unknown): boolean =>
  inSpaceForm(space) && parseSpaceUri(space)?.spaceType === AUDIENCE_SPACE_TYPE

export const isAudienceRecordUri = (uri: unknown): boolean =>
  inSpaceForm(uri) &&
  parseSpaceRecordUri(uri)?.spaceType === AUDIENCE_SPACE_TYPE

/** Whose mutuals a record in an audience space is for. */
export const audienceOwnerOf = (uri: unknown): string | undefined =>
  isAudienceRecordUri(uri) ? parseSpaceRecordUri(uri)?.spaceDid : undefined

/** A post for an audience is never reposted; a repost made before that rule can still be undone. */
export const audienceRepostOff = (post: {
  uri: string
  viewer?: {repost?: string}
}): boolean => isAudienceRecordUri(post.uri) && !post.viewer?.repost

/** Whether the viewer sees `post` only because it quotes theirs: they can read it and nothing more. */
export const isLimitedView = (post: {viewer?: unknown}): boolean =>
  !!(post.viewer as {limitedView?: boolean} | undefined)?.limitedView

export const audienceManagingApp = (): string =>
  `${BLUESKY_PROXY_DID}#blacksky_audience`

/**
 * Audience posts as the caller may see them, in the order asked for, less
 * any they may not.
 */
export async function fetchAudiencePosts(
  client: Client,
  uris: string[],
): Promise<app.bsky.feed.defs.PostView[]> {
  if (!uris.length) return []
  const {posts} = await client.call(
    app.bsky.feed.getPosts,
    {uris: uris as AtUriString[]},
    HOME_APPVIEW_PINNED_OPTS,
  )
  return posts
}

type XrpcError = {error?: string; message?: string}

async function refusal(response: Response): Promise<XrpcError> {
  return (await response.json().catch(() => ({}))) as XrpcError
}

/** The Mutuals space `actor` now posts to, if the caller may read it. */
export async function fetchAudienceSpace(
  client: Client,
  actor: string,
): Promise<string | undefined> {
  const response = await communityXrpc(client, GET_SPACE, {
    params: {actor, audience: MUTUALS},
  })
  if (response.ok) {
    const {space} = (await response.json()) as {space?: unknown}
    return isAudienceSpaceUri(space) ? (space as string) : undefined
  }
  const {error, message} = await refusal(response)
  if (error === 'NotFound') return undefined
  throw new Error(message || error || `HTTP ${response.status}`)
}

/**
 * The caller's Mutuals space, made on first use. A space that was deleted is
 * never used again, so the one after it gets a key of its own.
 */
export async function ensureMutualsSpace(
  appviewClient: Client,
  pdsClient: Client,
): Promise<string> {
  const spaceDid = pdsClient.assertDid
  const current = await fetchAudienceSpace(appviewClient, spaceDid)
  if (current) return current
  const managingApp = audienceManagingApp()
  const register = async (skey: string) => {
    await spaceCreateSpace(pdsClient, AUDIENCE_SPACE_TYPE, skey, {
      policy: 'managing-app',
      managingApp,
    })
    const space = audienceSpaceUri(spaceDid, skey)
    const response = await communityXrpc(appviewClient, ENSURE, {
      body: {space, managingApp},
    })
    return response.ok ? {space} : {...(await refusal(response)), response}
  }
  let registered = await register(MUTUALS)
  if ('error' in registered && registered.error === 'RetiredSpace') {
    registered = await register(`${MUTUALS}-${TID.nextStr()}`)
  }
  if ('space' in registered && registered.space) return registered.space
  const {error, message, response} = registered as XrpcError & {
    response: Response
  }
  throw new Error(message || error || `HTTP ${response.status}`)
}

/**
 * Takes the caller's post out of an audience post that quotes it, or puts it
 * back. The quoting post is not the caller's to change, so the appview keeps
 * the choice.
 */
export async function detachAudienceQuote(
  client: Client,
  post: string,
  detached: boolean,
): Promise<void> {
  const response = await communityXrpc(client, DETACH_QUOTE, {
    body: {post, detached},
  })
  if (response.ok) return
  const {error, message} = await refusal(response)
  throw new Error(message || error || `HTTP ${response.status}`)
}

export type MutualsPage = {
  cursor?: string
  /** How many mutuals the caller has, given with the first page only. */
  count?: number
  mutuals: app.bsky.actor.defs.ProfileView[]
}

/** The caller's mutuals, newest follow first. */
export async function fetchMutuals(
  client: Client,
  params: {q?: string; limit: number; cursor?: string},
): Promise<MutualsPage> {
  const response = await communityXrpc(client, GET_MUTUALS, {
    params: {
      q: params.q || undefined,
      limit: params.limit,
      cursor: params.cursor,
    },
  })
  if (!response.ok) {
    const {error, message} = await refusal(response)
    throw new Error(message || error || `HTTP ${response.status}`)
  }
  return jsonToLex(await response.json()) as MutualsPage
}

export type AudienceApp = {
  /** The app's OAuth client ID. */
  clientId: string
  grantedAt: string
}

export type AudienceAppsPage = {cursor?: string; apps: AudienceApp[]}

/** The apps that were let read the caller's audience posts and still may. */
export async function fetchAudienceApps(
  client: Client,
  params: {limit: number; cursor?: string},
): Promise<AudienceAppsPage> {
  const response = await communityXrpc(client, LIST_APPS, {
    params: {limit: params.limit, cursor: params.cursor},
  })
  if (!response.ok) {
    const {error, message} = await refusal(response)
    throw new Error(message || error || `HTTP ${response.status}`)
  }
  return (await response.json()) as AudienceAppsPage
}

/** What an app is called on screen. */
export const audienceAppName = (clientId: string): string => {
  try {
    return new URL(clientId).hostname || clientId
  } catch {
    return clientId
  }
}

/** Which apps the owner of an audience space lets read it. */
export type AudienceAppRule = {
  onlyAllowed?: boolean
  allow?: string[]
  block?: string[]
  createdAt: string
}

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []

/** The apps a rule blocks. */
export const blockedApps = (
  rule: AudienceAppRule | null | undefined,
): string[] => strings(rule?.block)

/** The rule with one more app blocked, and everything else as it was. */
export function ruleBlocking(
  rule: AudienceAppRule | null | undefined,
  clientId: string,
  now: string,
): AudienceAppRule & {$type: string} {
  const block = [...new Set([...blockedApps(rule), clientId])]
  if (block.length > MAX_APPS) {
    throw new Error(`No more than ${MAX_APPS} apps can be blocked`)
  }
  return {
    ...rule,
    $type: APPS_COLLECTION,
    ...(rule?.allow
      ? {allow: strings(rule.allow).filter(app => app !== clientId)}
      : {}),
    block,
    createdAt:
      typeof rule?.createdAt === 'string' && rule.createdAt
        ? rule.createdAt
        : now,
  }
}

const asRule = (value: unknown): AudienceAppRule | null =>
  value && typeof value === 'object' ? (value as AudienceAppRule) : null

/** The owner's own rule for `space`, if they have written one. */
export async function fetchAudienceAppRule(
  pdsClient: Client,
  space: string,
): Promise<AudienceAppRule | null> {
  const record = await spaceGetRecord(
    pdsClient,
    space,
    APPS_COLLECTION,
    APPS_RKEY,
  )
  return asRule(record?.value)
}

/** Stops an app reading `space`, and gives the rule as it now stands. */
export async function revokeAudienceApp(
  pdsClient: Client,
  space: string,
  clientId: string,
): Promise<AudienceAppRule> {
  const write = async () => {
    const record = await spaceGetRecord(
      pdsClient,
      space,
      APPS_COLLECTION,
      APPS_RKEY,
    )
    const rule = ruleBlocking(
      asRule(record?.value),
      clientId,
      new Date().toISOString(),
    )
    await spacePutRecord(
      pdsClient,
      space,
      APPS_COLLECTION,
      APPS_RKEY,
      rule,
      record?.cid,
    )
    return rule
  }
  try {
    return await write()
  } catch (error) {
    // The rule was changed elsewhere in between; the change is made to that one.
    if (error instanceof SpaceSwapError) return write()
    throw error
  }
}

/** The apps to show: each once, less those the owner's own rule blocks. */
export function appsNotBlocked(
  pages: AudienceAppsPage[],
  rule: AudienceAppRule | null | undefined,
): AudienceApp[] {
  const left = new Set(blockedApps(rule))
  const shown: AudienceApp[] = []
  for (const app of pages.flatMap(page => page.apps)) {
    if (left.has(app.clientId)) continue
    left.add(app.clientId)
    shown.push(app)
  }
  return shown
}
