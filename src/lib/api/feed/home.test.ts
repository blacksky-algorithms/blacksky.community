import {type Client} from '@atproto/lex'

import {app} from '#/lexicons'
import {FALLBACK_MARKER_POST, HomeFeedAPI} from './home'

// The custom feed API first asks whether a feed is community-gated; Discover is not.
jest.mock('#/lib/api/community-feed', () => ({
  ...jest.requireActual<typeof import('#/lib/api/community-feed')>(
    '#/lib/api/community-feed',
  ),
  fetchCommunityFeedConfigStrict: jest.fn(() => Promise.resolve(null)),
}))
jest.mock('#/state/preferences/languages', () => ({
  getAppLanguageAsContentLanguage: () => '',
  getContentLanguages: () => [],
}))

/** `__DEV__` decides whether Home's fallback goes on to fetch Discover. */
function setDev(value: boolean) {
  Object.assign(globalThis, {__DEV__: value})
}

function post(name: string) {
  return {post: {uri: name}} as unknown as app.bsky.feed.defs.FeedViewPost
}

function createHomeApi({discoverFails}: {discoverFails?: boolean} = {}) {
  const call = jest.fn((method: unknown) => {
    if (method === app.bsky.feed.getTimeline) {
      return {feed: [post('timeline')]}
    }
    if (method === app.bsky.feed.getFeed) {
      if (discoverFails) throw new Error('400 Bad Request')
      return {cursor: 'next', feed: [post('discover')]}
    }
    throw new Error('Unexpected request')
  })
  return new HomeFeedAPI({
    client: {did: 'did:plc:viewer', call} as unknown as Client,
  })
}

describe('HomeFeedAPI', () => {
  const dev = __DEV__
  beforeEach(() => {
    setDev(false)
  })
  afterEach(() => {
    setDev(dev)
  })

  it('carries on into Discover once Following runs out', async () => {
    const res = await createHomeApi().fetch({cursor: undefined, limit: 30})

    expect(res).toEqual({
      cursor: 'next',
      feed: [post('timeline'), FALLBACK_MARKER_POST, post('discover')],
    })
  })

  it('ends with Following when Discover fails', async () => {
    const api = createHomeApi({discoverFails: true})

    const res = await api.fetch({cursor: undefined, limit: 30})

    expect(res).toEqual({cursor: undefined, feed: [post('timeline')]})
  })
})
