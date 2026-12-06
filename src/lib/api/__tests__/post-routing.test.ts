import {type Client} from '@atproto/lex'
import {type QueryClient} from '@tanstack/react-query'

import {fetchResolveLinkQuery} from '#/state/queries/resolve-link'
import {BLACKSKY_SPACE_URI, BlackskyOnlyAccessError} from '../blacksky-only'
import {post, quotedSpace, resolveReply} from '../index'
import {postToSpace} from '../space-post'

// `post()`'s module graph reaches the image picker, which pulls in native UI
// modules that cannot load under jest. Only the write routing is under test.
jest.mock('react-native-uuid', () => ({
  __esModule: true,
  default: {v4: () => 'test-device-id'},
}))
jest.mock('#/state/gallery', () => ({compressImage: jest.fn()}))
jest.mock('#/state/queries/resolve-link', () => ({
  fetchResolveGifQuery: jest.fn(),
  fetchResolveLinkQuery: jest.fn(),
}))
jest.mock('#/state/queries/threadgate', () => ({
  createThreadgateRecord: jest.fn(),
  threadgateAllowUISettingToAllowRecordValue: jest.fn(() => []),
}))

// The public write path hashes the record through ESM-only IPLD packages
// that jest cannot load; the CID value is not under test here.
jest.mock(
  '@ipld/dag-cbor',
  () => ({encode: (v: unknown) => Buffer.from(JSON.stringify(v))}),
  {virtual: true},
)
jest.mock('multiformats/cid', () => ({
  CID: {createV1: () => ({toString: () => 'bafyreifake'})},
}))

const mockIsOn = jest.fn((_feature: string) => false)
jest.mock('#/analytics/features', () => ({
  Features: {BlackskyOnlyMigration: 'blacksky_only_migration'},
  features: {isOn: (feature: string) => mockIsOn(feature)},
}))

jest.mock('../space-post', () => ({
  postToSpace: jest.fn(() => Promise.resolve({uris: ['at://space/post']})),
}))

const SPACE = 'at:space/did:plc:community/community.blacksky.feed/private'

const feedConfig = (space?: string) => ({
  $type: 'community.blacksky.feed.config',
  contentType: 'communityRecord',
  visibility: 'gated',
  group: 'at://did:plc:community/community.blacksky.group/community',
  createdAt: '2026-08-09T12:00:00.000Z',
  ...(space ? {space} : {}),
})

const threadWith = (space?: string) =>
  ({
    posts: [],
    postgate: {},
    threadgate: [],
    blackskyOnly: false,
    communityFeed: {
      feed: 'at://did:plc:community/app.bsky.feed.generator/3m2feed',
      name: 'Private',
      serviceDid: 'did:web:feeds.example.com',
      config: feedConfig(space),
    },
  }) as never

function mockClient() {
  const fetchHandler = jest.fn()
  const applyWrites = jest.fn((_input: unknown) => Promise.resolve({}))
  const client = {
    did: 'did:plc:alice',
    assertDid: 'did:plc:alice',
    agent: {fetchHandler},
    call: (_method: unknown, input: unknown) => applyWrites(input),
  } as unknown as Client
  return {
    client,
    clients: {appviewClient: client, chatClient: client, pdsClient: client},
    fetchHandler,
    applyWrites,
  }
}

const queryClient = {invalidateQueries: jest.fn()} as unknown as QueryClient

describe('post routing', () => {
  beforeEach(() => jest.clearAllMocks())

  it('sends a space-backed feed down the space write path', async () => {
    const {clients, fetchHandler, applyWrites} = mockClient()

    await post(queryClient, {...clients, thread: threadWith(SPACE)})

    expect(postToSpace).toHaveBeenCalledWith(queryClient, SPACE, {
      ...clients,
      thread: threadWith(SPACE),
    })
    // Nothing may reach the appview or the public repo on this path.
    expect(fetchHandler).not.toHaveBeenCalled()
    expect(applyWrites).not.toHaveBeenCalled()
  })

  it('leaves a feed without a space on the community path', async () => {
    const {clients, applyWrites} = mockClient()

    await post(queryClient, {...clients, thread: threadWith(undefined)})

    expect(postToSpace).not.toHaveBeenCalled()
    expect(applyWrites).toHaveBeenCalled()
  })
})

describe('self labels', () => {
  beforeEach(() => jest.clearAllMocks())

  it('publishes a text-only post with its self labels', async () => {
    const {clients, applyWrites} = mockClient()

    await post(queryClient, {
      ...clients,
      thread: {
        posts: [
          {
            richtext: {text: 'words only', facets: []},
            shortenedGraphemeLength: 10,
            labels: ['porn'],
            embed: {},
          },
        ],
        postgate: {},
        threadgate: [],
        blackskyOnly: false,
      } as never,
    })

    const [{writes}] = applyWrites.mock.calls[0] as unknown as [
      {writes: {value: {labels?: unknown}}[]},
    ]
    expect(writes[0].value.labels).toEqual({
      $type: 'com.atproto.label.defs#selfLabels',
      values: [{val: 'porn'}],
    })
  })
})

describe('quoting a space post from outside the space', () => {
  const SPACE_POST = `${SPACE}/did:plc:bob/app.bsky.feed.post/3kabc`
  const permalink = `https://blacksky.community/profile/did:plc:bob/post/3kabc?space=${encodeURIComponent(
    SPACE,
  )}`

  const threadQuoting = (uri: string, space?: string) =>
    ({
      ...(threadWith(space) as object),
      posts: [
        {
          richtext: {text: '', facets: []},
          shortenedGraphemeLength: 0,
          labels: [],
          embed: {quote: {type: 'link', uri}},
        },
      ],
    }) as never

  beforeEach(() => jest.clearAllMocks())

  // The link form is what the composer actually holds: it is only expanded to
  // the record URI at publish, after routing has already decided.
  it.each([
    ['a pasted permalink', permalink],
    ['a space record uri', SPACE_POST],
  ])(
    'refuses %s rather than writing it to the public repo',
    async (_n, uri) => {
      const {clients, applyWrites, fetchHandler} = mockClient()

      await expect(
        post(queryClient, {...clients, thread: threadQuoting(uri)}),
      ).rejects.toThrow(/private post/)

      expect(applyWrites).not.toHaveBeenCalled()
      expect(fetchHandler).not.toHaveBeenCalled()
      expect(postToSpace).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['opened from the space post', {communitySpaceUri: SPACE}],
    ['composing into the space-backed feed', {}],
  ])(
    'allows the quote when the post goes into that space (%s)',
    async (_n, extra) => {
      const {clients} = mockClient()

      await post(queryClient, {
        ...clients,
        thread: {
          ...(threadQuoting(permalink, SPACE) as object),
          ...extra,
        } as never,
      })

      expect(postToSpace).toHaveBeenCalled()
    },
  )
})

describe('quotedSpace', () => {
  const OTHER = 'at:space/did:plc:community/community.blacksky.feed/other'

  it('reads the space out of either form', () => {
    expect(quotedSpace(`${SPACE}/did:plc:bob/app.bsky.feed.post/3kabc`)).toBe(
      SPACE,
    )
    expect(
      quotedSpace(
        `/profile/did:plc:bob/post/3kabc?space=${encodeURIComponent(OTHER)}`,
      ),
    ).toBe(OTHER)
  })

  it.each([
    ['a public post', 'at://did:plc:bob/app.bsky.feed.post/3kabc'],
    ['a community stub', 'at://did:plc:bob/community.blacksky.feed.post/3kabc'],
    ['a bare space uri with no record', SPACE],
    ['nothing', undefined],
  ])('returns null for %s', (_n, uri) => {
    expect(quotedSpace(uri)).toBeNull()
  })
})

describe('space replies', () => {
  it('passes the reply target down to the space write path', async () => {
    const {clients} = mockClient()
    const parent = `${SPACE}/did:plc:bob/app.bsky.feed.post/3kparent`

    await post(queryClient, {
      ...clients,
      thread: threadWith(SPACE),
      replyTo: parent,
    })

    // postToSpace resolves the parent itself; what matters here is that the
    // reply is routed into the space at all rather than posted publicly.
    expect(postToSpace).toHaveBeenCalledWith(queryClient, SPACE, {
      ...clients,
      thread: threadWith(SPACE),
      replyTo: parent,
    })
  })

  it('reconstructs the space target when the reply view omitted it', async () => {
    const {clients} = mockClient()
    const parent = `${SPACE}/did:plc:bob/app.bsky.feed.post/3kparent`
    const thread = threadWith(undefined)

    await post(queryClient, {...clients, thread, replyTo: parent})

    expect(postToSpace).toHaveBeenCalledWith(queryClient, SPACE, {
      ...clients,
      thread,
      replyTo: parent,
    })
  })
})

describe('resolveReply public-path guard', () => {
  const publicParent = 'at://did:plc:bob/app.bsky.feed.post/3kparent'
  const spaceRecord = `${SPACE}/did:plc:bob/app.bsky.feed.post/3kroot`

  const clientReturningRoot = (rootUri: string) =>
    ({
      call: jest.fn(() =>
        Promise.resolve({
          posts: [
            {
              uri: publicParent,
              cid: 'bafyreiparent',
              record: {
                $type: 'app.bsky.feed.post',
                text: 'hi',
                createdAt: '2026-08-09T12:00:00.000Z',
                reply: {
                  root: {uri: rootUri, cid: 'bafyreiroot'},
                  parent: {uri: publicParent, cid: 'bafyreiparent'},
                },
              },
            },
          ],
        }),
      ),
    }) as unknown as Client

  it('refuses to hand a space thread root to the public write path', async () => {
    await expect(
      resolveReply(clientReturningRoot(spaceRecord), publicParent),
    ).rejects.toThrow(/private post/i)
  })

  it('passes an ordinary thread root through', async () => {
    const root = 'at://did:plc:bob/app.bsky.feed.post/3kroot'
    await expect(
      resolveReply(clientReturningRoot(root), publicParent),
    ).resolves.toEqual({
      root: {uri: root, cid: 'bafyreiroot'},
      parent: {uri: publicParent, cid: 'bafyreiparent'},
    })
  })
})

describe('resolveReply for a legacy Blacksky Only parent', () => {
  it('points the reply at the legacy stub URIs', async () => {
    const root = 'at://did:plc:op/community.blacksky.feed.post/3kroot'
    const parent = 'at://did:plc:bob/community.blacksky.feed.post/3kstub'
    const client = {
      xrpcDefaults: {},
      labelers: [],
      agent: {
        fetchHandler: jest.fn(() =>
          Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                post: {
                  uri: parent,
                  cid: 'bafyreistub',
                  record: {
                    $type: 'app.bsky.feed.post',
                    text: 'legacy',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    reply: {
                      root: {uri: root, cid: 'bafyreiroot'},
                      parent: {uri: root, cid: 'bafyreiroot'},
                    },
                  },
                },
              }),
          }),
        ),
      },
    } as unknown as Client

    await expect(resolveReply(client, parent)).resolves.toEqual({
      root: {uri: root, cid: 'bafyreiroot'},
      parent: {uri: parent, cid: 'bafyreistub'},
    })
  })
})

describe('Blacksky Only behind blacksky_only_migration', () => {
  const MIGRATED = {
    isOauthSession: true,
    oauthScope:
      'atproto transition:generic space:community.blacksky.feed?authority=*',
  }
  const LEGACY_STUB = 'at://did:plc:bob/community.blacksky.feed.post/3kstub'
  const blackskyOnly = () =>
    ({
      posts: [],
      postgate: {},
      threadgate: [],
      blackskyOnly: true,
    }) as never

  beforeEach(() => {
    jest.clearAllMocks()
    mockIsOn.mockReturnValue(false)
  })

  it('keeps the legacy write while the flag is off', async () => {
    const {clients, fetchHandler, applyWrites} = mockClient()
    fetchHandler.mockImplementation(() =>
      Promise.resolve({ok: true, json: () => Promise.resolve({})}),
    )

    await post(queryClient, {
      ...clients,
      thread: blackskyOnly(),
      account: MIGRATED,
    })

    expect(postToSpace).not.toHaveBeenCalled()
    expect(applyWrites).toHaveBeenCalled()
  })

  it('writes only into the Blacksky space once on', async () => {
    mockIsOn.mockReturnValue(true)
    const {clients, fetchHandler, applyWrites} = mockClient()
    const opts = {...clients, thread: blackskyOnly(), account: MIGRATED}

    await post(queryClient, opts)

    expect(mockIsOn).toHaveBeenCalledWith('blacksky_only_migration')
    expect(postToSpace).toHaveBeenCalledWith(
      queryClient,
      BLACKSKY_SPACE_URI,
      opts,
    )
    expect(fetchHandler).not.toHaveBeenCalled()
    expect(applyWrites).not.toHaveBeenCalled()
  })

  it('routes a reply to a legacy post into the space', async () => {
    mockIsOn.mockReturnValue(true)
    const {clients} = mockClient()
    const opts = {
      ...clients,
      thread: blackskyOnly(),
      replyTo: LEGACY_STUB,
      account: MIGRATED,
    }

    await post(queryClient, opts)

    expect(postToSpace).toHaveBeenCalledWith(
      queryClient,
      BLACKSKY_SPACE_URI,
      opts,
    )
  })

  it.each([
    ['re-authorize', 'reauth', {isOauthSession: true, oauthScope: 'atproto'}],
    ['dead-end an app password', 'appPassword', {isOauthSession: false}],
  ])(
    'asks a session without the grant to %s, never falling back',
    async (_, reason, account) => {
      mockIsOn.mockReturnValue(true)
      const {clients, fetchHandler, applyWrites} = mockClient()

      const result = post(queryClient, {
        ...clients,
        thread: blackskyOnly(),
        replyTo: LEGACY_STUB,
        account,
      })

      await expect(result).rejects.toBeInstanceOf(BlackskyOnlyAccessError)
      await expect(result).rejects.toHaveProperty('reason', reason)
      expect(postToSpace).not.toHaveBeenCalled()
      expect(fetchHandler).not.toHaveBeenCalled()
      expect(applyWrites).not.toHaveBeenCalled()
    },
  )
})

describe('Blacksky Only cutover covers every way into the community', () => {
  const MIGRATED = {
    isOauthSession: true,
    oauthScope: 'atproto space:community.blacksky.feed?authority=*',
  }
  const UNSCOPED = {isOauthSession: true, oauthScope: 'atproto'}
  const LEGACY_STUB = 'at://did:plc:bob/community.blacksky.feed.post/3kstub'
  const BLACKSKY_REPLY = `${BLACKSKY_SPACE_URI}/did:plc:bob/app.bsky.feed.post/3kreply`
  const publicThread = (quote?: string) =>
    ({
      posts: quote ? [{embed: {quote: {uri: quote}}}] : [],
      postgate: {},
      threadgate: [],
      blackskyOnly: false,
    }) as never

  beforeEach(() => {
    jest.clearAllMocks()
    mockIsOn.mockReturnValue(true)
  })

  it.each([
    ['a reply to a legacy post', publicThread(), LEGACY_STUB],
    ['a quote of a legacy post', publicThread(LEGACY_STUB), undefined],
  ])('sends %s into the space', async (_, thread, replyTo) => {
    const {clients, fetchHandler, applyWrites} = mockClient()
    const opts = {...clients, thread, replyTo, account: MIGRATED}

    await post(queryClient, opts)

    expect(postToSpace).toHaveBeenCalledWith(
      queryClient,
      BLACKSKY_SPACE_URI,
      opts,
    )
    expect(fetchHandler).not.toHaveBeenCalled()
    expect(applyWrites).not.toHaveBeenCalled()
  })

  it.each([
    ['a reply to a legacy post', publicThread(), LEGACY_STUB],
    ['a quote of a legacy post', publicThread(LEGACY_STUB), undefined],
    ['a reply to a Blacksky space post', publicThread(), BLACKSKY_REPLY],
  ])('asks for re-authorization before %s', async (_, thread, replyTo) => {
    const {clients, fetchHandler, applyWrites} = mockClient()

    await expect(
      post(queryClient, {...clients, thread, replyTo, account: UNSCOPED}),
    ).rejects.toHaveProperty('reason', 'reauth')
    expect(postToSpace).not.toHaveBeenCalled()
    expect(fetchHandler).not.toHaveBeenCalled()
    expect(applyWrites).not.toHaveBeenCalled()
  })

  it('leaves replies in other spaces to their own authorization', async () => {
    const {clients} = mockClient()
    const replyTo = `${SPACE}/did:plc:bob/app.bsky.feed.post/3kreply`

    await post(queryClient, {
      ...clients,
      thread: publicThread(),
      replyTo,
      account: UNSCOPED,
    })

    expect(postToSpace).toHaveBeenCalledWith(
      queryClient,
      SPACE,
      expect.anything(),
    )
  })

  it('keeps another community feed on its own write path', async () => {
    const {clients} = mockClient()
    const thread = {
      ...(threadWith(undefined) as object),
      posts: [
        {
          richtext: {text: 'quoting', facets: []},
          labels: [],
          embed: {quote: {uri: LEGACY_STUB}},
        },
      ],
    } as never
    jest.mocked(fetchResolveLinkQuery).mockResolvedValueOnce({
      type: 'record',
      record: {uri: LEGACY_STUB, cid: 'bafyreistub'},
    } as never)

    // An unscoped session would be refused here if the quote were routed
    // into the Blacksky space; reaching the legacy write fails on the stub
    // draft instead.
    const outcome = await post(queryClient, {
      ...clients,
      thread,
      account: UNSCOPED,
    }).catch((e: unknown) => e)

    expect(outcome).not.toBeInstanceOf(BlackskyOnlyAccessError)
    expect(postToSpace).not.toHaveBeenCalled()
  })
})

describe('a feed backed by the Blacksky space', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsOn.mockReturnValue(true)
  })

  it('needs the space grant like any Blacksky Only write', async () => {
    const {clients} = mockClient()

    await expect(
      post(queryClient, {
        ...clients,
        thread: threadWith(BLACKSKY_SPACE_URI),
        account: {isOauthSession: true, oauthScope: 'atproto'},
      }),
    ).rejects.toHaveProperty('reason', 'reauth')
    expect(postToSpace).not.toHaveBeenCalled()
  })
})
