import {
  type Client,
  type XrpcRequestParams,
  XrpcResponseError,
} from '@atproto/lex'

import {
  type CommunityFeedConfig,
  fetchCommunityFeedConfigStrict,
  fetchFeedServiceDid,
  isSpaceBackedFeed,
} from '#/lib/api/community-feed'
import {getServiceAuthToken} from '#/lib/api/service-auth'
import {fetchSpaceFeed, signInRequiredError} from '#/lib/api/space-feed'
import {PUBLIC_APPVIEW} from '#/lib/constants'
import {createLexClient} from '#/lib/lexClient'
import {getErrorName} from '#/lib/xrpc-error'
import {
  getAppLanguageAsContentLanguage,
  getContentLanguages,
} from '#/state/preferences/languages'
import {app} from '#/lexicons'
import {type FeedAPI, type FeedAPIResponse} from './types'
import {
  createBskyFeedHeaders,
  createBskyTopicsHeader,
  getProxyOptsForFeed,
  isBlueskyOwnedFeed,
} from './utils'

type GetCustomFeedParams = XrpcRequestParams<typeof app.bsky.feed.getFeed.main>

export class CustomFeedAPI implements FeedAPI {
  client: Client
  params: GetCustomFeedParams
  userInterests?: string
  communityConfig: Promise<CommunityFeedConfig | null>
  /** `getFeed` refused this feed as space-backed; see {@link refusedAsSpaceBacked}. */
  private refusedSpaceFeed = false
  feedServiceDid: Promise<string | null>

  constructor({
    client,
    feedParams,
    userInterests,
  }: {
    client: Client
    feedParams: GetCustomFeedParams
    userInterests?: string
  }) {
    this.client = client
    this.params = feedParams
    this.userInterests = userInterests
    this.communityConfig = fetchCommunityFeedConfigStrict(
      client,
      feedParams.feed,
    )
    this.feedServiceDid = this.communityConfig
      .then(config =>
        config ? fetchFeedServiceDid(client, feedParams.feed) : null,
      )
      .catch(() => null)
  }

  async communityAuthHeaders(): Promise<Record<string, string>> {
    const [config, serviceDid] = await Promise.all([
      this.communityConfig,
      this.feedServiceDid,
    ])
    if (!config || !serviceDid) return {}
    const token = await getServiceAuthToken({
      client: this.client,
      aud: serviceDid,
      lxm: 'app.bsky.feed.getFeedSkeleton',
      exp: Math.floor(Date.now() / 1000) + 60,
    })
    return {Authorization: `Bearer ${token}`}
  }

  /**
   * A space-backed feed never reaches the standard route, in either method.
   * `app.bsky.feed.getFeed` now refuses it outright, so a poller that skipped
   * this branch would error on every tick, and the logged-out fallback below
   * would ask the public appview for private content.
   */
  private async spaceFeed(): Promise<string | null> {
    if (this.refusedSpaceFeed) return this.params.feed
    const config = await this.communityConfig
    return isSpaceBackedFeed(config) ? this.params.feed : null
  }

  /**
   * A space-backed feed whose config this client could not read looks
   * ordinary, and `app.bsky.feed.getFeed` refuses it with `SpaceBackedFeed`.
   * That answer says how to read it, so the feed is read through the private
   * endpoint after all. (A member whose PDS does not host the community
   * account reads the config through an AppView that may not serve it.)
   */
  private refusedAsSpaceBacked(e: unknown): boolean {
    if (getErrorName(e) !== 'SpaceBackedFeed') return false
    if (!this.client.did) throw signInRequiredError()
    // Later pages and polls go straight to the private endpoint.
    this.refusedSpaceFeed = true
    return true
  }

  private async spaceFeedPage(
    spaceFeed: string,
    {cursor, limit}: {cursor?: string; limit: number},
  ): Promise<FeedAPIResponse> {
    const page = await fetchSpaceFeed(this.client, spaceFeed, {cursor, limit})
    return {
      cursor: page.feed.length ? page.cursor : undefined,
      feed: page.feed,
    }
  }

  async peekLatest(): Promise<app.bsky.feed.defs.FeedViewPost> {
    const spaceFeed = await this.spaceFeed()
    if (spaceFeed) {
      if (!this.client.did) throw signInRequiredError()
      const page = await fetchSpaceFeed(this.client, spaceFeed, {limit: 1})
      return page.feed[0]
    }
    const contentLangs = getContentLanguages().join(',')
    const communityAuthHeaders = this.client.did
      ? await this.communityAuthHeaders()
      : {}
    try {
      const data = await this.client.call(
        app.bsky.feed.getFeed,
        {
          ...this.params,
          limit: 1,
        },
        {
          ...getProxyOptsForFeed(this.params.feed),
          headers: {
            ...createBskyFeedHeaders(this.params.feed),
            ...communityAuthHeaders,
            'Accept-Language': contentLangs,
          },
        },
      )
      return data.feed[0]
    } catch (e) {
      if (!this.refusedAsSpaceBacked(e)) throw e
      const page = await this.spaceFeedPage(this.params.feed, {limit: 1})
      return page.feed[0]
    }
  }

  async fetch({
    cursor,
    limit,
    signal,
  }: {
    cursor: string | undefined
    limit: number
    signal?: AbortSignal
  }): Promise<FeedAPIResponse> {
    const spaceFeed = await this.spaceFeed()
    if (spaceFeed) {
      if (!this.client.did) throw signInRequiredError()
      return this.spaceFeedPage(spaceFeed, {cursor, limit})
    }

    const contentLangs = getContentLanguages().join(',')
    const isBlueskyOwned = isBlueskyOwnedFeed(this.params.feed)
    const communityAuthHeaders = this.client.did
      ? await this.communityAuthHeaders()
      : {}

    /*
     * The authed branch rejects on failure, so the error propagates to the
     * query and drives the feed error UI (feedgen offline, misconfigured, rate
     * limited). Only the logged-out branch can resolve without data, and it
     * signals that with a null body.
     */
    let data
    try {
      data = this.client.did
        ? await this.client.call(
            app.bsky.feed.getFeed,
            {
              ...this.params,
              cursor,
              limit,
            },
            {
              ...getProxyOptsForFeed(this.params.feed),
              signal,
              headers: {
                ...createBskyFeedHeaders(this.params.feed),
                ...communityAuthHeaders,
                ...(isBlueskyOwned
                  ? createBskyTopicsHeader(this.userInterests)
                  : {}),
                'Accept-Language': contentLangs,
              },
            },
          )
        : await loggedOutFetch({...this.params, cursor, limit}, signal)
    } catch (e) {
      if (!this.refusedAsSpaceBacked(e)) throw e
      return this.spaceFeedPage(this.params.feed, {cursor, limit})
    }

    if (!data) {
      return {
        feed: [],
      }
    }

    // NOTE
    // some custom feeds fail to enforce the pagination limit
    // so we manually truncate here
    // -prf
    const feed =
      data.feed.length > limit ? data.feed.slice(0, limit) : data.feed
    return {
      cursor: data.cursor,
      feed,
    }
  }
}

let loggedOutAppviewClient: Client | undefined

/**
 * The unauthenticated {@link Client} for logged-out feed reads, pointed at the
 * direct appview ({@link PUBLIC_APPVIEW}, `api.bsky.app`).
 *
 * Deliberately NOT the public appview client (`public.api.bsky.app`): that host
 * fronts a cache which does not vary on `Accept-Language`, so it would answer a
 * language-filtered read from another language's cached body. The direct
 * appview respects the header (verified 2026-08-04), at the cost of not being
 * cached. See {@link loggedOutFetch}.
 *
 * A single module-level instance, because there is no session to scope it to.
 * Like the public chat client, it uses plain `fetch` rather than
 * `networkAwareFetch`, matching the ad-hoc fetch it replaces: this read has its
 * own failure handling and should not move the app-wide network signal.
 */
function getLoggedOutAppviewClient(): Client {
  return (loggedOutAppviewClient ??= createLexClient(
    {service: PUBLIC_APPVIEW},
    {includeDeviceSessionHeaders: true},
  ))
}

/*
 * HACK
 * We want feeds to give language-specific results immediately when a logged-out
 * user changes their language. That comes with two problems:
 * 1. not all languages have content, and
 * 2. our public caching layer does not bust against the `Accept-Language`
 *    header.
 * -prf
 *
 * Problem 2 is why this uses its own client rather than the app's public
 * appview one: it talks to the direct appview, which honors the header, instead
 * of the cached `public.api.bsky.app`, which does not vary on it. That trades
 * CDN caching for language correctness on logged-out feed traffic.
 *
 * Problem 1 is host-independent, so it is still handled here: an empty
 * language-filtered feed is retried once with the language constraint removed.
 */
async function loggedOutFetch(
  params: GetCustomFeedParams,
  signal?: AbortSignal,
): Promise<app.bsky.feed.getFeed.$OutputBody | null> {
  const contentLangs = getAppLanguageAsContentLanguage()

  let data = await getFeedOrNull(params, contentLangs, signal)
  if (data?.feed?.length) {
    return data
  }

  // no data, try again with language headers removed
  data = await getFeedOrNull(params, '', signal)
  return data
}

/**
 * A logged-out `getFeed` read that resolves to null on a response error.
 *
 * The pre-client code only guarded `res.ok`, so a failed RESPONSE fell through
 * to the next attempt while a failed REQUEST rejected. Catching
 * `XrpcResponseError` preserves that split: every other lex error - the fetch
 * and validation ones - still propagates.
 */
async function getFeedOrNull(
  params: GetCustomFeedParams,
  contentLangs: string,
  signal?: AbortSignal,
): Promise<app.bsky.feed.getFeed.$OutputBody | null> {
  try {
    return await getLoggedOutAppviewClient().call(
      app.bsky.feed.getFeed,
      params,
      {
        signal,
        headers: {
          ...createBskyFeedHeaders(params.feed),
          'Accept-Language': contentLangs,
        },
      },
    )
  } catch (e) {
    if (e instanceof XrpcResponseError) {
      return null
    }
    throw e
  }
}
