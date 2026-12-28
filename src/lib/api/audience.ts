import {TID} from '@atproto/common-web'
import {type Client, jsonToLex} from '@atproto/lex'
import {type AtUriString} from '@atproto/syntax'

import {HOME_APPVIEW_PINNED_OPTS} from '#/lib/constants'
import {Features} from '#/analytics/features/types'
import {BLUESKY_PROXY_DID} from '#/env'
import {app} from '#/lexicons'
import {communityXrpc} from './community'
import {parseSpaceRecordUri, parseSpaceUri} from './space-uri'
import {
  MANAGED_SPACE_POLICY,
  spaceCreateSpace,
  spaceDeleteRecord,
  spaceGetRecord,
  spacePutRecord,
  SpaceSwapError,
} from './space-write'

export const AUDIENCE_SPACE_TYPE = 'community.blacksky.audience'
export const MUTUALS = 'mutuals'
export const CLOSE_FRIENDS = 'close-friends'
/** The space where an account keeps who its close friends are. Only they read it. */
export const LISTS = 'lists'
/** Who the posts in an audience space are shared with. */
export type AudienceKind = typeof MUTUALS | typeof CLOSE_FRIENDS
export const SHARED_AUDIENCES: AudienceKind[] = [MUTUALS, CLOSE_FRIENDS]
/** Who a post is for, as the composer offers it. */
export type PostAudience = 'public' | 'mutuals' | 'closeFriends'

/** Whether posts for close friends are offered: they are read and written as posts for mutuals are, so both must be on. */
export const closeFriendsOffered = (features: {
  enabled(feature: Features): boolean
}): boolean =>
  features.enabled(Features.AudienceMutualsEnable) &&
  features.enabled(Features.AudienceCloseFriendsEnable)
/** The most close friends one account's list keeps. */
export const MAX_CLOSE_FRIENDS = 1000
const GET_SPACE = 'community.blacksky.audience.getSpace'
const ENSURE = 'community.blacksky.audience.ensure'
const DETACH_QUOTE = 'community.blacksky.audience.detachQuote'
const GET_MUTUALS = 'community.blacksky.audience.getMutuals'
const LIST_APPS = 'community.blacksky.audience.listApps'
const GET_CLOSE_FRIENDS = 'community.blacksky.audience.getCloseFriends'
const LEAVE_CLOSE_FRIENDS = 'community.blacksky.audience.leaveCloseFriends'
const LIST_CLOSE_FRIENDS_LEFT =
  'community.blacksky.audience.listCloseFriendsLeft'
const CLOSE_FRIEND_COLLECTION = 'community.blacksky.audience.closeFriend'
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

/** Whose audience a record in an audience space is for. */
export const audienceOwnerOf = (uri: unknown): string | undefined =>
  isAudienceRecordUri(uri) ? parseSpaceRecordUri(uri)?.spaceDid : undefined

/** Who a space, or a record in one, is shared with. A space made after one was deleted has the audience, then a key of its own. */
export const audienceKindOf = (uri: unknown): AudienceKind | undefined => {
  if (!inSpaceForm(uri)) return undefined
  const ref = parseSpaceRecordUri(uri) ?? parseSpaceUri(uri)
  if (ref?.spaceType !== AUDIENCE_SPACE_TYPE) return undefined
  return SHARED_AUDIENCES.find(
    kind => ref.skey === kind || ref.skey.startsWith(`${kind}-`),
  )
}

export const isCloseFriendsUri = (uri: unknown): boolean =>
  audienceKindOf(uri) === CLOSE_FRIENDS

/** Whose close friends `viewer` can take themselves out of, seeing `post`: its owner, when that is someone else who chose them. */
export const closeFriendsToLeave = (
  post: {uri: unknown; viewer?: unknown},
  viewer: string | undefined,
): string | undefined => {
  if (isLimitedView(post)) return undefined
  const owner = isCloseFriendsUri(post.uri)
    ? audienceOwnerOf(post.uri)
    : undefined
  return viewer && owner !== viewer ? owner : undefined
}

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

/** The space `actor` now uses for `audience`, if the caller may read it. */
export async function fetchAudienceSpace(
  client: Client,
  actor: string,
  audience: string = MUTUALS,
): Promise<string | undefined> {
  const response = await communityXrpc(client, GET_SPACE, {
    params: {actor, audience},
  })
  if (response.ok) {
    const {space} = (await response.json()) as {space?: unknown}
    return isAudienceSpaceUri(space) ? (space as string) : undefined
  }
  const {error, message} = await refusal(response)
  if (error === 'NotFound') return undefined
  throw new Error(message || error || `HTTP ${response.status}`)
}

type Registered = {space: string} | (XrpcError & {response: Response})

/** Makes a space of the caller's under `skey` and has the appview use it for its audience. */
async function registerAudienceSpace(
  appviewClient: Client,
  pdsClient: Client,
  skey: string,
): Promise<Registered> {
  const managingApp = audienceManagingApp()
  await spaceCreateSpace(pdsClient, AUDIENCE_SPACE_TYPE, skey, {
    $type: MANAGED_SPACE_POLICY,
    managingApp,
  })
  const space = audienceSpaceUri(pdsClient.assertDid, skey)
  const response = await communityXrpc(appviewClient, ENSURE, {
    body: {space, managingApp},
  })
  return response.ok ? {space} : {...(await refusal(response)), response}
}

function registeredSpace(registered: Registered): string {
  if ('space' in registered) return registered.space
  const {error, message, response} = registered
  throw new Error(message || error || `HTTP ${response.status}`)
}

const keyOfItsOwn = (audience: string) => `${audience}-${TID.nextStr()}`

/**
 * The caller's space for `audience`, made on first use. A space that was
 * deleted is never used again, so the one after it gets a key of its own.
 */
export async function ensureAudienceSpace(
  appviewClient: Client,
  pdsClient: Client,
  audience: string,
): Promise<string> {
  const current = await fetchAudienceSpace(
    appviewClient,
    pdsClient.assertDid,
    audience,
  )
  if (current) return current
  let registered = await registerAudienceSpace(
    appviewClient,
    pdsClient,
    audience,
  )
  if ('error' in registered && registered.error === 'RetiredSpace') {
    registered = await registerAudienceSpace(
      appviewClient,
      pdsClient,
      keyOfItsOwn(audience),
    )
  }
  return registeredSpace(registered)
}

/** A new space for `audience`, for when the PDS no longer has the one in use. */
export async function replaceAudienceSpace(
  appviewClient: Client,
  pdsClient: Client,
  audience: string,
): Promise<string> {
  return registeredSpace(
    await registerAudienceSpace(
      appviewClient,
      pdsClient,
      keyOfItsOwn(audience),
    ),
  )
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

export type CloseFriendChoice = {
  actor: app.bsky.actor.defs.ProfileView
  closeFriend: boolean
  /** The caller's record that chose them, which may no longer stand. */
  record?: string
}

export type CloseFriendsPage = {
  cursor?: string
  /** How many the caller has chosen, given with the first page only. */
  count?: number
  mutuals: CloseFriendChoice[]
}

/** The caller's mutuals, newest follow first, and which of them are close friends. */
export async function fetchCloseFriends(
  client: Client,
  params: {q?: string; limit: number; cursor?: string},
): Promise<CloseFriendsPage> {
  const response = await communityXrpc(client, GET_CLOSE_FRIENDS, {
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
  return jsonToLex(await response.json()) as CloseFriendsPage
}

/**
 * Chooses a mutual as a close friend. The record names the follow each way,
 * so the choice ends when either follow does.
 */
export async function addCloseFriend(
  pdsClient: Client,
  lists: string,
  actor: {did: string; viewer?: {following?: string; followedBy?: string}},
): Promise<string> {
  const {following, followedBy} = actor.viewer ?? {}
  if (!following || !followedBy) {
    throw new Error('Only a mutual can be a close friend')
  }
  const {uri} = await spacePutRecord(
    pdsClient,
    lists,
    CLOSE_FRIEND_COLLECTION,
    actor.did,
    {
      $type: CLOSE_FRIEND_COLLECTION,
      subject: actor.did,
      follow: following,
      followedBy,
      createdAt: new Date().toISOString(),
    },
  )
  return uri
}

export async function removeCloseFriend(
  pdsClient: Client,
  lists: string,
  did: string,
): Promise<void> {
  await spaceDeleteRecord(pdsClient, lists, CLOSE_FRIEND_COLLECTION, did)
}

/** Takes the caller off `actor`'s close friends until they undo it, whatever `actor` chooses. */
export async function leaveCloseFriends(
  client: Client,
  actor: string,
  left: boolean,
): Promise<void> {
  const response = await communityXrpc(client, LEAVE_CLOSE_FRIENDS, {
    body: {actor, left},
  })
  if (response.ok) return
  const {error, message} = await refusal(response)
  throw new Error(message || error || `HTTP ${response.status}`)
}

export type CloseFriendsLeftPage = {
  cursor?: string
  actors: app.bsky.actor.defs.ProfileView[]
}

/** Whose close friends the caller left, most recent first. */
export async function fetchCloseFriendsLeft(
  client: Client,
  params: {limit: number; cursor?: string},
): Promise<CloseFriendsLeftPage> {
  const response = await communityXrpc(client, LIST_CLOSE_FRIENDS_LEFT, {
    params: {limit: params.limit, cursor: params.cursor},
  })
  if (!response.ok) {
    const {error, message} = await refusal(response)
    throw new Error(message || error || `HTTP ${response.status}`)
  }
  return jsonToLex(await response.json()) as CloseFriendsLeftPage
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

/** Which apps the owner of audience spaces lets read them. One rule covers every space they own. */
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

/**
 * The rule with one more app blocked, and everything else as it was. The newest
 * rule is the one that counts, so it is dated now.
 */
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
    createdAt: now,
  }
}

const asRule = (value: unknown): AudienceAppRule | null =>
  value && typeof value === 'object' ? (value as AudienceAppRule) : null

type StoredRule = {space: string; cid?: string; rule: AudienceAppRule | null}

const storedRules = (
  pdsClient: Client,
  spaces: string[],
): Promise<StoredRule[]> =>
  Promise.all(
    spaces.map(async space => {
      const record = await spaceGetRecord(
        pdsClient,
        space,
        APPS_COLLECTION,
        APPS_RKEY,
      )
      return {space, cid: record?.cid, rule: asRule(record?.value)}
    }),
  )

// A date that cannot be read counts as the oldest.
const writtenAt = ({rule}: StoredRule): number => {
  const at = Date.parse(String(rule?.createdAt))
  return Number.isNaN(at) ? -Infinity : at
}

/** The rule in force: the one dated latest, and of two dated alike the one in the space that sorts last. */
const newestRule = (stored: StoredRule[]): AudienceAppRule | null =>
  stored
    .filter(({rule}) => rule)
    .reduce<StoredRule | null>((newest, one) => {
      if (!newest) return one
      const [a, b] = [writtenAt(one), writtenAt(newest)]
      return a > b || (a === b && `${one.space}/` > `${newest.space}/`)
        ? one
        : newest
    }, null)?.rule ?? null

/** The owner's own rule, if they have written one: the newest in the spaces they own. */
export async function fetchAudienceAppRule(
  pdsClient: Client,
  spaces: string[],
): Promise<AudienceAppRule | null> {
  return newestRule(await storedRules(pdsClient, spaces))
}

/**
 * Stops an app reading the owner's spaces, and gives the rule as it now
 * stands. It is written to each space, so deleting one leaves the rule in force.
 */
export async function revokeAudienceApp(
  pdsClient: Client,
  spaces: string[],
  clientId: string,
): Promise<AudienceAppRule> {
  const write = async () => {
    const stored = await storedRules(pdsClient, spaces)
    const rule = ruleBlocking(
      newestRule(stored),
      clientId,
      new Date().toISOString(),
    )
    for (const {space, cid} of stored) {
      await spacePutRecord(
        pdsClient,
        space,
        APPS_COLLECTION,
        APPS_RKEY,
        rule,
        cid,
      )
    }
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

/**
 * Gives the spaces that stay the rule in force before `leaving` is deleted, so
 * the rule outlives the space it was kept in.
 */
export async function keepAudienceAppRule(
  pdsClient: Client,
  leaving: string,
  staying: string[],
): Promise<void> {
  if (!staying.length) return
  const stored = await storedRules(pdsClient, [leaving, ...staying])
  const rule = newestRule(stored)
  if (!rule) return
  for (const {space, cid, rule: held} of stored) {
    if (space === leaving || held?.createdAt === rule.createdAt) continue
    await spacePutRecord(
      pdsClient,
      space,
      APPS_COLLECTION,
      APPS_RKEY,
      {...rule, $type: APPS_COLLECTION},
      cid,
    )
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
