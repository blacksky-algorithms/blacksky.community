import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'

import {
  type AudienceAppRule,
  type AudienceAppsPage,
  fetchAudienceAppRule,
  fetchAudienceApps,
  fetchAudienceSpace,
  fetchMutuals,
  type MutualsPage,
  revokeAudienceApp,
} from '#/lib/api/audience'
import {spaceDeleteSpace} from '#/lib/api/space-write'
import {useAppviewClient, usePdsClient, useSession} from '#/state/session'
import {type app} from '#/lexicons'

const PAGE_SIZE = 50
const MUTUALS_ROOT = 'audience-mutuals'
const SPACE_ROOT = 'audience-space'
const APPS_ROOT = 'audience-apps'
const APP_RULE_ROOT = 'audience-app-rule'

export const mutualsQueryKey = (did: string, q: string) => [
  MUTUALS_ROOT,
  did,
  q,
]
export const mutualsSpaceQueryKey = (did: string) => [SPACE_ROOT, did]
export const audienceAppsQueryKey = (did: string) => [APPS_ROOT, did]
export const audienceAppRuleQueryKey = (did: string, space: string) => [
  APP_RULE_ROOT,
  did,
  space,
]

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

/** Where the signed-in account posts for its mutuals, if it has yet. */
export function useMutualsSpaceQuery() {
  const client = useAppviewClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  return useQuery({
    queryKey: mutualsSpaceQueryKey(did),
    queryFn: async () => (await fetchAudienceSpace(client, did)) ?? null,
    enabled: !!did,
  })
}

/** Deletes the space, and with it every post the account made for mutuals. */
export function useDeleteMutualsSpaceMutation() {
  const pdsClient = usePdsClient()
  const queryClient = useQueryClient()
  const {currentAccount} = useSession()
  return useMutation({
    mutationFn: (space: string) => spaceDeleteSpace(pdsClient, space),
    onSuccess: () => {
      queryClient.setQueryData(
        mutualsSpaceQueryKey(currentAccount?.did ?? ''),
        null,
      )
      // Their posts may be in any list that is on screen.
      return queryClient.invalidateQueries()
    },
  })
}

/** The apps that were let read the signed-in account's Mutuals posts. */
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
  const {data: space} = useMutualsSpaceQuery()
  return useQuery({
    queryKey: audienceAppRuleQueryKey(did, space ?? ''),
    queryFn: () => (space ? fetchAudienceAppRule(pdsClient, space) : null),
    enabled: !!did && !!space,
  })
}

/** Stops an app reading the signed-in account's Mutuals posts. */
export function useRevokeAudienceAppMutation() {
  const pdsClient = usePdsClient()
  const queryClient = useQueryClient()
  const {currentAccount} = useSession()
  const did = currentAccount?.did ?? ''
  const {data: space} = useMutualsSpaceQuery()
  return useMutation({
    mutationFn: (clientId: string): Promise<AudienceAppRule> => {
      if (!space) throw new Error('There are no Mutuals posts to protect yet')
      return revokeAudienceApp(pdsClient, space, clientId)
    },
    onSuccess: rule => {
      queryClient.setQueryData(audienceAppRuleQueryKey(did, space ?? ''), rule)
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
}
