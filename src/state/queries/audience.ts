import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'

import {
  fetchAudienceSpace,
  fetchMutuals,
  type MutualsPage,
} from '#/lib/api/audience'
import {spaceDeleteSpace} from '#/lib/api/space-write'
import {useAppviewClient, usePdsClient, useSession} from '#/state/session'
import {type app} from '#/lexicons'

const PAGE_SIZE = 50
const MUTUALS_ROOT = 'audience-mutuals'
const SPACE_ROOT = 'audience-space'

export const mutualsQueryKey = (did: string, q: string) => [
  MUTUALS_ROOT,
  did,
  q,
]
export const mutualsSpaceQueryKey = (did: string) => [SPACE_ROOT, did]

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
