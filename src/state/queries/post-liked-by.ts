import {type Client} from '@atproto/lex'
import {type AtUriString} from '@atproto/syntax'
import {
  type InfiniteData,
  type QueryClient,
  type QueryKey,
  useInfiniteQuery,
} from '@tanstack/react-query'

import {isAudienceRecordUri} from '#/lib/api/audience'
import {getSpacePostLikes} from '#/lib/api/community'
import {isSpaceRecordUri} from '#/lib/api/space-uri'
import {HOME_APPVIEW_PINNED_OPTS} from '#/lib/constants'
import {useAppviewClient} from '#/state/session'
import {app} from '#/lexicons'

const PAGE_SIZE = 30
type RQPageParam = string | undefined

// TODO refactor invalidate on mutate?
const RQKEY_ROOT = 'liked-by'
export const RQKEY = (resolvedUri: string) => [RQKEY_ROOT, resolvedUri]

export async function fetchLikedByPage(
  client: Client,
  resolvedUri: string,
  cursor?: string,
): Promise<app.bsky.feed.getLikes.$OutputBody> {
  const isAudience = isAudienceRecordUri(resolvedUri)
  if (isSpaceRecordUri(resolvedUri) && !isAudience) {
    return getSpacePostLikes(client, {
      uri: resolvedUri,
      limit: PAGE_SIZE,
      cursor,
    })
  }
  return await client.call(
    app.bsky.feed.getLikes,
    {uri: resolvedUri as AtUriString, limit: PAGE_SIZE, cursor},
    isAudience ? HOME_APPVIEW_PINNED_OPTS : undefined,
  )
}

export function useLikedByQuery(resolvedUri: string | undefined) {
  const client = useAppviewClient()
  return useInfiniteQuery<
    app.bsky.feed.getLikes.$OutputBody,
    Error,
    InfiniteData<app.bsky.feed.getLikes.$OutputBody>,
    QueryKey,
    RQPageParam
  >({
    queryKey: RQKEY(resolvedUri || ''),
    async queryFn({pageParam}: {pageParam: RQPageParam}) {
      return fetchLikedByPage(client, resolvedUri || '', pageParam)
    },
    initialPageParam: undefined,
    getNextPageParam: lastPage => lastPage.cursor,
    enabled: !!resolvedUri,
  })
}

export function* findAllProfilesInQueryData(
  queryClient: QueryClient,
  did: string,
): Generator<app.bsky.actor.defs.ProfileView, void> {
  const queryDatas = queryClient.getQueriesData<
    InfiniteData<app.bsky.feed.getLikes.$OutputBody>
  >({
    queryKey: [RQKEY_ROOT],
  })
  for (const [_queryKey, queryData] of queryDatas) {
    if (!queryData?.pages) {
      continue
    }
    for (const page of queryData?.pages) {
      for (const like of page.likes) {
        if (like.actor.did === did) {
          yield like.actor
        }
      }
    }
  }
}
