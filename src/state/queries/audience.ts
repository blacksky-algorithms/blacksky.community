import {useEffect, useMemo} from 'react'
import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'

import {
  addCloseFriend,
  AUDIENCE_SPACE_TYPE,
  type AudienceAppRule,
  type AudienceAppsPage,
  type AudienceKind,
  CLOSE_FRIENDS,
  type CloseFriendChoice,
  type CloseFriendsLeftPage,
  closeFriendsOffered,
  type CloseFriendsPage,
  ensureAudienceSpace,
  fetchAudienceAppRule,
  fetchAudienceApps,
  fetchAudienceSpace,
  fetchCloseFriends,
  fetchCloseFriendsLeft,
  fetchMutuals,
  keepAudienceAppRule,
  leaveCloseFriends,
  LISTS,
  MUTUALS,
  type MutualsPage,
  type PostAudience,
  removeCloseFriend,
  revokeAudienceApp,
  SHARED_AUDIENCES,
} from '#/lib/api/audience'
import {
  spaceDeleteSpace,
  spacesPermitted,
  spacesSupported,
} from '#/lib/api/space-write'
import {setCloseFriendsLeft} from '#/state/cache/audience-left'
import {STALE} from '#/state/queries'
import {useAppviewClient, usePdsClient, useSession} from '#/state/session'
import {useAnalytics} from '#/analytics'
import {type app} from '#/lexicons'
import {account, useStorage} from '#/storage'

const PAGE_SIZE = 50
const MUTUALS_ROOT = 'audience-mutuals'
const SPACE_ROOT = 'audience-space'
const APPS_ROOT = 'audience-apps'
const APP_RULE_ROOT = 'audience-app-rule'
const CLOSE_FRIENDS_ROOT = 'audience-close-friends'
const CLOSE_FRIENDS_LEFT_ROOT = 'audience-close-friends-left'
const SUPPORTED_ROOT = 'audience-supported'
const PERMITTED_ROOT = 'audience-permitted'

export const mutualsQueryKey = (did: string, q: string) => [
  MUTUALS_ROOT,
  did,
  q,
]
export const audienceSpaceQueryKey = (did: string, audience: string) => [
  SPACE_ROOT,
  did,
  audience,
]
export const mutualsSpaceQueryKey = (did: string) =>
  audienceSpaceQueryKey(did, MUTUALS)
export const audienceAppsQueryKey = (did: string) => [APPS_ROOT, did]
export const audienceAppRuleQueryKey = (did: string, spaces: string[]) => [
  APP_RULE_ROOT,
  did,
  ...spaces,
]
export const closeFriendsQueryKey = (did: string, q: string) => [
  CLOSE_FRIENDS_ROOT,
  did,
  q,
]
export const audienceSupportedQueryKey = (did: string) => [SUPPORTED_ROOT, did]
export const audiencePermittedQueryKey = (did: string) => [PERMITTED_ROOT, did]
export const closeFriendsLeftQueryKey = (did: string) => [
  CLOSE_FRIENDS_LEFT_ROOT,
  did,
]

/**
 * Whether the signed-in account's PDS can hold posts for an audience.
 * Undefined until that is known, and when it could not be asked.
 */
export function useAudienceSupportedQuery(enabled = true) {
  const client = usePdsClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  return useQuery({
    queryKey: audienceSupportedQueryKey(did),
    queryFn: () => spacesSupported(client),
    staleTime: STALE.HOURS.ONE,
    enabled: enabled && !!did,
  })
}

/**
 * Whether this sign-in was granted the account's audience spaces.
 * Undefined until that is known, and when it could not be asked.
 */
export function useAudiencePermittedQuery(enabled = true) {
  const client = usePdsClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  return useQuery({
    queryKey: audiencePermittedQueryKey(did),
    queryFn: () => spacesPermitted(client, AUDIENCE_SPACE_TYPE),
    // A refusal ends with the next sign-in, which this cache does not hear of.
    staleTime: query => (query.state.data === false ? 0 : STALE.HOURS.ONE),
    enabled: enabled && !!did,
  })
}

/**
 * Who the signed-in account's next post starts out for, and the way to change
 * that. An audience is kept only once the account's PDS is known to hold
 * posts for it, and is forgotten when the PDS says it no longer does.
 */
export function useRememberedAudience(enabled = true) {
  const {currentAccount} = useSession()
  const [stored = 'public', setStored] = useStorage(account, [
    currentAccount?.did ?? 'pwi',
    'lastAudience',
  ])
  const {data: supported} = useAudienceSupportedQuery(enabled)
  const {data: permitted} = useAudiencePermittedQuery(enabled && !!supported)
  const closeFriendsEnabled = useCloseFriendsEnabled()
  const offered = stored !== 'closeFriends' || closeFriendsEnabled

  useEffect(() => {
    if (supported === false && stored !== 'public') setStored('public')
  }, [supported, stored, setStored])

  const remember = (audience: PostAudience) => {
    if (audience === 'public' || supported) setStored(audience)
  }
  // What is kept was chosen on a PDS that held it. A post that waited for the PDS to answer again would start out public.
  const remembered: PostAudience =
    supported === false || permitted === false || !offered ? 'public' : stored
  return {remembered, remember, supported, permitted}
}

/** The signed-in account's mutuals, newest follow first. */
export function useMutualsQuery(q = '') {
  const client = useAppviewClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  return useInfiniteQuery({
    queryKey: mutualsQueryKey(did, q),
    queryFn: ({pageParam}: {pageParam: string | undefined}) =>
      fetchMutuals(client, {q, limit: PAGE_SIZE, cursor: pageParam}),
    initialPageParam: undefined,
    getNextPageParam: (lastPage: MutualsPage) => lastPage.cursor,
    enabled: !!did,
  })
}

/** The signed-in account's space for `audience`, if it has one yet. */
export function useAudienceSpaceQuery(audience: string, enabled = true) {
  const client = useAppviewClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  return useQuery({
    queryKey: audienceSpaceQueryKey(did, audience),
    queryFn: async () =>
      (await fetchAudienceSpace(client, did, audience)) ?? null,
    enabled: enabled && !!did,
  })
}

/** Where the signed-in account posts for its mutuals, if it has yet. */
export const useMutualsSpaceQuery = () => useAudienceSpaceQuery(MUTUALS)

/** Whether this account is offered posts for close friends. */
export function useCloseFriendsEnabled(): boolean {
  return closeFriendsOffered(useAnalytics().features)
}

/**
 * The spaces the signed-in account shares posts in. Undefined until each is known.
 * A space made while Close Friends was offered still counts once it no longer is.
 */
function useSharedSpaces(): string[] | undefined {
  const {data: mutuals} = useAudienceSpaceQuery(MUTUALS)
  const {data: closeFriends} = useAudienceSpaceQuery(CLOSE_FRIENDS)
  return useMemo(
    () =>
      mutuals === undefined || closeFriends === undefined
        ? undefined
        : [mutuals, closeFriends].filter(space => space !== null),
    [mutuals, closeFriends],
  )
}

/** Deletes the space, and with it every post the account made for `audience`. */
export function useDeleteAudienceSpaceMutation(audience: AudienceKind) {
  const appviewClient = useAppviewClient()
  const pdsClient = usePdsClient()
  const queryClient = useQueryClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  return useMutation({
    mutationFn: async (space: string) => {
      const kinds = SHARED_AUDIENCES.filter(kind => kind !== audience)
      const others = await Promise.all(
        kinds.map(kind => fetchAudienceSpace(appviewClient, did, kind)),
      )
      await keepAudienceAppRule(
        pdsClient,
        space,
        others.filter(other => other !== undefined),
      )
      await spaceDeleteSpace(pdsClient, space)
    },
    onSuccess: () => {
      queryClient.setQueryData(audienceSpaceQueryKey(did, audience), null)
      // Their posts may be in any list that is on screen.
      return queryClient.invalidateQueries()
    },
  })
}

export const useDeleteMutualsSpaceMutation = () =>
  useDeleteAudienceSpaceMutation(MUTUALS)

/** The apps that were let read what the signed-in account shares. */
export function useAudienceAppsQuery() {
  const client = useAppviewClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  return useInfiniteQuery({
    queryKey: audienceAppsQueryKey(did),
    queryFn: ({pageParam}: {pageParam: string | undefined}) =>
      fetchAudienceApps(client, {limit: PAGE_SIZE, cursor: pageParam}),
    initialPageParam: undefined,
    getNextPageParam: (lastPage: AudienceAppsPage) => lastPage.cursor,
    enabled: !!did,
  })
}

/** The signed-in account's own rule for apps, read where it is kept. */
export function useAudienceAppRuleQuery() {
  const pdsClient = usePdsClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  const spaces = useSharedSpaces()
  return useQuery({
    queryKey: audienceAppRuleQueryKey(did, spaces ?? []),
    queryFn: () =>
      spaces?.length ? fetchAudienceAppRule(pdsClient, spaces) : null,
    enabled: !!did && !!spaces?.length,
  })
}

/** Stops an app reading what the signed-in account shares. */
export function useRevokeAudienceAppMutation() {
  const pdsClient = usePdsClient()
  const queryClient = useQueryClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  const spaces = useSharedSpaces()
  return useMutation({
    mutationFn: (clientId: string): Promise<AudienceAppRule> => {
      if (!spaces?.length) throw new Error('There are no posts to protect yet')
      return revokeAudienceApp(pdsClient, spaces, clientId)
    },
    onSuccess: rule => {
      queryClient.setQueryData(audienceAppRuleQueryKey(did, spaces ?? []), rule)
    },
  })
}

/** The signed-in account's mutuals, and which of them are its close friends. */
export function useCloseFriendsQuery(q = '') {
  const client = useAppviewClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  return useInfiniteQuery({
    queryKey: closeFriendsQueryKey(did, q),
    queryFn: ({pageParam}: {pageParam: string | undefined}) =>
      fetchCloseFriends(client, {q, limit: PAGE_SIZE, cursor: pageParam}),
    initialPageParam: undefined,
    getNextPageParam: (lastPage: CloseFriendsPage) => lastPage.cursor,
    enabled: !!did,
  })
}

/** How many more records the account keeps once `choice` is made, or unmade. */
const recordsAdded = (choice: CloseFriendChoice, closeFriend: boolean) => {
  const kept = choice.closeFriend || !!choice.record
  if (closeFriend) return kept ? 0 : 1
  return kept ? -1 : 0
}

const withChoice = (
  data: InfiniteData<CloseFriendsPage> | undefined,
  choice: CloseFriendChoice,
  closeFriend: boolean,
): InfiniteData<CloseFriendsPage> | undefined =>
  data && {
    ...data,
    pages: data.pages.map(page => ({
      ...page,
      count:
        page.count === undefined
          ? undefined
          : page.count + recordsAdded(choice, closeFriend),
      mutuals: page.mutuals.map(one =>
        one.actor.did === choice.actor.did
          ? {...one, closeFriend, record: closeFriend ? one.record : undefined}
          : one,
      ),
    })),
  }

/** Chooses mutuals as close friends, or stops choosing them. The lists are made on first use. */
export function useChooseCloseFriendsMutation() {
  const appviewClient = useAppviewClient()
  const pdsClient = usePdsClient()
  const queryClient = useQueryClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  const show = (choices: CloseFriendChoice[], closeFriend: boolean) => {
    for (const choice of choices) {
      queryClient.setQueriesData<InfiniteData<CloseFriendsPage>>(
        {queryKey: [CLOSE_FRIENDS_ROOT, did]},
        data => withChoice(data, choice, closeFriend),
      )
    }
  }
  return useMutation({
    // Saves run one after another, so a quick change of mind is stored in the order it was made.
    scope: {id: `${CLOSE_FRIENDS_ROOT}:${did}`},
    mutationFn: async ({
      choices,
      closeFriend,
    }: {
      choices: CloseFriendChoice[]
      closeFriend: boolean
    }) => {
      const lists = await ensureAudienceSpace(appviewClient, pdsClient, LISTS)
      for (const {actor} of choices) {
        if (closeFriend) await addCloseFriend(pdsClient, lists, actor)
        else await removeCloseFriend(pdsClient, lists, actor.did)
      }
    },
    // What is stored takes a moment to be read back, so a success is shown as chosen and not fetched again.
    onMutate: ({choices, closeFriend}) => show(choices, closeFriend),
    onError: () =>
      queryClient.invalidateQueries({queryKey: [CLOSE_FRIENDS_ROOT, did]}),
  })
}

/** Whose close friends the signed-in account left. */
export function useCloseFriendsLeftQuery(enabled = true) {
  const client = useAppviewClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  return useInfiniteQuery({
    queryKey: closeFriendsLeftQueryKey(did),
    queryFn: ({pageParam}: {pageParam: string | undefined}) =>
      fetchCloseFriendsLeft(client, {limit: PAGE_SIZE, cursor: pageParam}),
    initialPageParam: undefined,
    getNextPageParam: (lastPage: CloseFriendsLeftPage) => lastPage.cursor,
    enabled: enabled && !!did,
  })
}

/** Takes the signed-in account off someone's close friends, or lets them choose it again. */
export function useLeaveCloseFriendsMutation() {
  const client = useAppviewClient()
  const queryClient = useQueryClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  return useMutation({
    mutationFn: ({owner, left}: {owner: string; left: boolean}) =>
      leaveCloseFriends(client, owner, left),
    onSuccess: (_data, {owner, left}) => {
      setCloseFriendsLeft(did, owner, left)
      return queryClient.invalidateQueries({
        queryKey: closeFriendsLeftQueryKey(did),
      })
    },
  })
}

export function* findAllProfilesInQueryData(
  queryClient: QueryClient,
  did: string,
): Generator<app.bsky.actor.defs.ProfileView, void> {
  const queries = queryClient.getQueriesData<InfiniteData<MutualsPage>>({
    queryKey: [MUTUALS_ROOT],
  })
  for (const [, data] of queries) {
    for (const page of data?.pages ?? []) {
      for (const mutual of page.mutuals) {
        if (mutual.did === did) yield mutual
      }
    }
  }
  const choices = queryClient.getQueriesData<InfiniteData<CloseFriendsPage>>({
    queryKey: [CLOSE_FRIENDS_ROOT],
  })
  for (const [, data] of choices) {
    for (const page of data?.pages ?? []) {
      for (const {actor} of page.mutuals) {
        if (actor.did === did) yield actor
      }
    }
  }
  const left = queryClient.getQueriesData<InfiniteData<CloseFriendsLeftPage>>({
    queryKey: [CLOSE_FRIENDS_LEFT_ROOT],
  })
  for (const [, data] of left) {
    for (const page of data?.pages ?? []) {
      for (const actor of page.actors) {
        if (actor.did === did) yield actor
      }
    }
  }
}
