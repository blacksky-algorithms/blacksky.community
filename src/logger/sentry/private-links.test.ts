import {describe, expect, it} from '@jest/globals'

import {
  dropPrivateBreadcrumbs,
  withoutPrivateContext,
  withoutPrivateLinks,
} from '#/logger/sentry/private-links'

const SPACE = 'at:space/did:plc:alice/community.blacksky.audience/mutuals'
const POST = `${SPACE}/did:plc:alice/app.bsky.feed.post/3kpost`
const PRIVATE: [string, string][] = [
  [
    'a video',
    `https://video.test/vid/did%3Aplc%3Aalice/bafk/playlist.m3u8?space=${encodeURIComponent(SPACE)}&exp=1&sig=abc`,
  ],
  [
    'an image',
    `https://api.test/audience/img/feed_fullsize/1/sig/bafk/${encodeURIComponent(POST)}`,
  ],
  [
    'a read of a post',
    `https://pds.test/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(POST)}`,
  ],
  [
    'a read of a post by its older address',
    'https://pds.test/xrpc/app.bsky.feed.getPosts?uris=at%3A%2F%2Fdid%3Aplc%3Aalice%2Fspace%2Fcommunity.blacksky.audience%2Fmutuals%2Fdid%3Aplc%3Aalice%2Fapp.bsky.feed.post%2F3k',
  ],
  ['an address that cannot be decoded', `${POST}?q=%E0%A4%A`],
]
const PUBLIC =
  'https://pds.test/xrpc/app.bsky.feed.getPostThread?uri=at%3A%2F%2Fdid%3Aplc%3Aalice%2Fapp.bsky.feed.post%2F3k'

describe('dropPrivateBreadcrumbs', () => {
  it.each(PRIVATE)('leaves out a request for %s', (_name, url) => {
    expect(
      dropPrivateBreadcrumbs({category: 'xhr', data: {method: 'GET', url}}),
    ).toBeNull()
    expect(
      dropPrivateBreadcrumbs({category: 'navigation', data: {to: url}}),
    ).toBeNull()
    expect(dropPrivateBreadcrumbs({message: `failed ${url}`})).toBeNull()
  })

  it('keeps every other breadcrumb as it is', () => {
    const request = {
      category: 'fetch',
      data: {url: PUBLIC, status_code: 200},
    }
    const click = {category: 'ui.click', message: 'button'}

    expect(dropPrivateBreadcrumbs(request)).toBe(request)
    expect(dropPrivateBreadcrumbs(click)).toBe(click)
  })
})

describe('withoutPrivateLinks', () => {
  it.each(PRIVATE)('keeps only the timing of a span for %s', (_name, url) => {
    const timing = {span_id: 'a', start_timestamp: 1, timestamp: 2}

    expect(
      withoutPrivateLinks({
        ...timing,
        description: `GET ${url}`,
        data: {'http.method': 'GET'},
      }),
    ).toEqual({...timing, description: undefined, data: {}})
    expect(
      withoutPrivateLinks({
        ...timing,
        description: 'GET',
        data: {'url.full': url, 'server.address': 'video.test'},
      }),
    ).toEqual({...timing, description: undefined, data: {}})
  })

  it('keeps every other span as it is', () => {
    const span = {description: `GET ${PUBLIC}`, data: {url: PUBLIC}}

    expect(withoutPrivateLinks(span)).toBe(span)
    expect(withoutPrivateLinks({data: {}})).toEqual({data: {}})
  })
})

describe('withoutPrivateContext', () => {
  it.each(PRIVATE)('sends an event without what names %s', (_name, url) => {
    const kept = {category: 'http', data: {url: PUBLIC}}
    const event = {
      message: 'unrelated',
      breadcrumbs: [{category: 'http', data: {url}}, kept],
      request: {
        url,
        query_string: 'space=x',
        method: 'GET',
        headers: {Referer: url, 'User-Agent': 'app'},
      },
    }

    expect(withoutPrivateContext(event)).toEqual({
      message: 'unrelated',
      breadcrumbs: [kept],
      request: {method: 'GET', headers: {'User-Agent': 'app'}},
    })
  })

  it('reads the space from the query of the page as well', () => {
    const event = {
      request: {
        url: 'https://app.test/profile/alice.test/post/3kpost',
        query_string: `space=${encodeURIComponent(SPACE)}`,
      },
    }

    expect(withoutPrivateContext(event).request).toEqual({})
  })

  it('leaves every other event as it was', () => {
    const event = {
      message: 'unrelated',
      breadcrumbs: [{category: 'http', data: {url: PUBLIC}}],
      request: {url: PUBLIC, query_string: 'a=1', headers: {Referer: PUBLIC}},
    }
    const bare = {message: 'bare', breadcrumbs: undefined}

    expect(withoutPrivateContext(event)).toEqual(event)
    expect(withoutPrivateContext(bare)).toEqual(bare)
  })
})
