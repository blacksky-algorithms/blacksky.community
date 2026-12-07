import {type Client, XrpcResponseError} from '@atproto/lex'

import {CustomFeedAPI} from '#/lib/api/feed/custom'
import {toPostView, toSpaceFeedPage} from '#/lib/api/space-views'
import {app, com} from '#/lexicons'

const FEED = 'at://did:plc:community/app.bsky.feed.generator/private'
const SPACE = 'at://did:plc:community/space/community.blacksky.feed/private'
const POST = `${SPACE}/did:plc:alice/app.bsky.feed.post/3kaaa`

const config = {
  $type: 'community.blacksky.feed.config',
  contentType: 'communityRecord',
  visibility: 'gated',
  group: 'at://did:plc:community/app.bsky.graph.list/members',
  createdAt: '2026-08-18T00:00:00.000Z',
  space: SPACE,
}

type FakeClient = {
  did?: string
  fetchHandler: jest.Mock
  getFeed: jest.Mock
  agent: {fetchHandler: jest.Mock}
  call: jest.Mock
  labelers: Set<string>
  xrpcDefaults: {appLabelers: null}
}

function client({did}: {did?: string}): FakeClient {
  const getFeed = jest.fn()
  const fetchHandler = jest.fn((path: string) => {
    if (path.includes('community.blacksky.feed.getSpaceFeed')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            cursor: '2026-08-18T00:00:00.000Z::bafyone',
            feed: [
              {
                post: {
                  $type: 'community.blacksky.feed.defs#spacePostView',
                  uri: POST,
                  cid: 'bafyone',
                  author: {did: 'did:plc:alice', handle: 'alice.test'},
                  record: {$type: 'app.bsky.feed.post', text: 'hi'},
                  indexedAt: '2026-08-18T00:00:00.000Z',
                  communitySpace: SPACE,
                },
              },
            ],
          }),
          {status: 200, headers: {'content-type': 'application/json'}},
        ),
      )
    }
    throw new Error(`unexpected request: ${path}`)
  })
  return {
    did,
    fetchHandler,
    getFeed,
    agent: {fetchHandler},
    labelers: new Set(),
    xrpcDefaults: {appLabelers: null},
    call: jest.fn((method: unknown, params: unknown) =>
      method === com.atproto.repo.getRecord
        ? Promise.resolve({value: config})
        : getFeed(params),
    ),
  }
}

// The feed APIs take a real `Client`; only the members above are reachable on
// this path, so the fake is narrowed rather than filled in.
const asClient = (a: FakeClient) => a as unknown as Client

describe('space-backed feed routing', () => {
  it('reads a space feed through the private endpoint and never the standard one', async () => {
    const a = client({did: 'did:plc:alice'})
    const api = new CustomFeedAPI({
      client: asClient(a),
      feedParams: {feed: FEED},
    })

    const page = await api.fetch({cursor: undefined, limit: 30})

    expect(a.getFeed).not.toHaveBeenCalled()
    expect(page.feed).toHaveLength(1)
    // The real space record URI survives: every later interaction (like,
    // delete, permalink, thread) targets it.
    expect(page.feed[0].post.uri).toBe(POST)
    expect(page.feed[0].post.$type).toBe('app.bsky.feed.defs#postView')
  })

  it('peekLatest uses the same endpoint, so polling agrees with pagination', async () => {
    const a = client({did: 'did:plc:alice'})
    const api = new CustomFeedAPI({
      client: asClient(a),
      feedParams: {feed: FEED},
    })

    await api.peekLatest()

    expect(a.getFeed).not.toHaveBeenCalled()
    expect(a.fetchHandler).toHaveBeenCalled()
  })

  // A member whose PDS does not host the community account can find the
  // config unreadable: that PDS forwards the read to the AppView, which may
  // not serve it. The feed then looks ordinary, and getFeed refuses it with
  // SpaceBackedFeed, which names the way to read it.
  function configUnreadable(a: FakeClient) {
    const refusal = (method: unknown, status: number, error: string) =>
      new XrpcResponseError(
        method as typeof com.atproto.repo.getRecord.main,
        new Response(null, {status}),
        {encoding: 'application/json', body: {error, message: error}},
      )
    a.call.mockImplementation((method: unknown) =>
      Promise.reject(
        method === com.atproto.repo.getRecord
          ? refusal(com.atproto.repo.getRecord.main, 400, 'RecordNotFound')
          : refusal(app.bsky.feed.getFeed.main, 400, 'SpaceBackedFeed'),
      ),
    )
  }

  it('reads a feed getFeed refuses as space-backed through the private endpoint', async () => {
    const a = client({did: 'did:plc:alice'})
    configUnreadable(a)
    const api = new CustomFeedAPI({
      client: asClient(a),
      feedParams: {feed: FEED},
    })

    const page = await api.fetch({cursor: undefined, limit: 30})

    expect(page.feed).toHaveLength(1)
    expect(page.feed[0].post.uri).toBe(POST)
    expect(a.fetchHandler).toHaveBeenCalled()
  })

  it('peekLatest does the same', async () => {
    const a = client({did: 'did:plc:alice'})
    configUnreadable(a)
    const api = new CustomFeedAPI({
      client: asClient(a),
      feedParams: {feed: FEED},
    })

    const latest = await api.peekLatest()

    expect(latest.post.uri).toBe(POST)
  })

  // Once refused, the feed is known to be space-backed: later pages and
  // polls go straight to the private endpoint instead of asking getFeed again.
  it.failing(
    'asks getFeed once, then reads the refused feed privately',
    async () => {
      const a = client({did: 'did:plc:alice'})
      configUnreadable(a)
      const api = new CustomFeedAPI({
        client: asClient(a),
        feedParams: {feed: FEED},
      })

      await api.fetch({cursor: undefined, limit: 30})
      await api.fetch({cursor: 'next', limit: 30})
      await api.peekLatest()

      const getFeedCalls = a.call.mock.calls.filter(
        ([method]) => method === app.bsky.feed.getFeed,
      )
      expect(getFeedCalls).toHaveLength(1)
    },
  )

  it('refuses logged out rather than falling back to the public appview', async () => {
    const a = client({})
    const api = new CustomFeedAPI({
      client: asClient(a),
      feedParams: {feed: FEED},
    })

    await expect(api.fetch({cursor: undefined, limit: 30})).rejects.toThrow(
      'FeedSignedInOnly',
    )
    await expect(api.peekLatest()).rejects.toThrow('FeedSignedInOnly')
    expect(a.fetchHandler).not.toHaveBeenCalled()
  })
})

describe('private view type mapping', () => {
  it('renames the whole tree, quote embeds included', () => {
    const page = toSpaceFeedPage({
      feed: [
        {
          post: {
            $type: 'community.blacksky.feed.defs#spacePostView',
            uri: POST,
            cid: 'bafyone',
            author: {did: 'did:plc:alice'},
            record: {},
            indexedAt: '2026-08-18T00:00:00.000Z',
            embed: {
              $type: 'community.blacksky.feed.defs#spaceRecordView',
              record: {
                $type: 'community.blacksky.feed.defs#spaceViewRecord',
                uri: POST,
              },
            },
          },
        },
      ],
    })
    const embed = page.feed[0].post.embed as unknown as Record<
      string,
      Record<string, string>
    >
    expect(embed.$type).toBe('app.bsky.embed.record#view')
    expect(embed.record.$type).toBe('app.bsky.embed.record#viewRecord')
    // A space URI is carried through untouched; nothing parses it.
    expect(embed.record.uri).toBe(POST)
  })

  it('drops a structurally invalid row instead of the whole page', () => {
    const page = toSpaceFeedPage({feed: [{post: {}}, {nope: true}]})
    expect(page.feed).toEqual([])
    expect(toPostView({uri: 42})).toBeUndefined()
  })
})
