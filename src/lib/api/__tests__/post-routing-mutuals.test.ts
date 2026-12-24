import {type Client} from '@atproto/lex'
import {type QueryClient} from '@tanstack/react-query'

import {HOME_APPVIEW_PINNED_OPTS} from '#/lib/constants'
import {audienceSpaceQueryKey} from '#/state/queries/audience'
import {app} from '#/lexicons'
import {ensureAudienceSpace, replaceAudienceSpace} from '../audience'
import {post, ReplyDeletedError, resolveReply} from '../index'
import {postToSpace} from '../space-post'
import {SpaceMissingError} from '../space-write'

const mockIsOn = jest.fn((_feature: string) => true)
jest.mock('#/analytics/features', () => ({
  Features: {
    AudienceMutualsEnable: 'audience:mutuals:enable',
    AudienceCloseFriendsEnable: 'audience:closeFriends:enable',
  },
  features: {isOn: (feature: string) => mockIsOn(feature)},
}))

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
jest.mock(
  '@ipld/dag-cbor',
  () => ({encode: (v: unknown) => Buffer.from(JSON.stringify(v))}),
  {virtual: true},
)
jest.mock('multiformats/cid', () => ({
  CID: {createV1: () => ({toString: () => 'bafyreifake'})},
}))

jest.mock('../space-post', () => ({
  postToSpace: jest.fn(() => Promise.resolve({uris: ['at:space/post']})),
}))
jest.mock('../audience', () => ({
  ...jest.requireActual<typeof import('../audience')>('../audience'),
  ensureAudienceSpace: jest.fn(),
  replaceAudienceSpace: jest.fn(),
}))

const ALICE = 'did:plc:alice'
const MUTUALS = `at:space/${ALICE}/community.blacksky.audience/mutuals`
const CHOSEN = `at:space/${ALICE}/community.blacksky.audience/close-friends`
const THEIRS = 'at:space/did:plc:bob/community.blacksky.audience/mutuals'
const THEIR_POST = `${THEIRS}/did:plc:bob/app.bsky.feed.post/3kparent`
const COMMUNITY = 'at://did:plc:community/space/community.blacksky.feed/private'

const text = (embed: object = {}) => ({
  richtext: {text: 'hello', facets: []},
  shortenedGraphemeLength: 5,
  labels: [],
  embed,
})

const threadFor = (audience: object, posts = [text()]) =>
  ({
    posts,
    postgate: {},
    threadgate: [],
    blackskyOnly: false,
    ...audience,
  }) as never

function mockClient() {
  const fetchHandler = jest.fn()
  const call = jest.fn((_method: unknown, _input: unknown, _opts?: unknown) =>
    Promise.resolve({}),
  )
  const client = {
    did: ALICE,
    assertDid: ALICE,
    agent: {fetchHandler},
    call,
  } as unknown as Client
  return {
    clients: {appviewClient: client, chatClient: client, pdsClient: client},
    client,
    fetchHandler,
    call,
  }
}

const setQueryData = jest.fn()
const queryClient = {
  invalidateQueries: jest.fn(),
  setQueryData,
} as unknown as QueryClient

describe('a post for mutuals', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsOn.mockReturnValue(true)
    jest.mocked(ensureAudienceSpace).mockResolvedValue(MUTUALS)
  })

  it('is written into the author’s audience space and nowhere else', async () => {
    const {clients, client, fetchHandler, call} = mockClient()
    const thread = threadFor({mutuals: true})

    await expect(post(queryClient, {...clients, thread})).resolves.toEqual({
      uris: ['at:space/post'],
    })

    expect(ensureAudienceSpace).toHaveBeenCalledTimes(1)
    expect(ensureAudienceSpace).toHaveBeenCalledWith(client, client, 'mutuals')
    expect(postToSpace).toHaveBeenCalledTimes(1)
    expect(postToSpace).toHaveBeenCalledWith(queryClient, MUTUALS, {
      ...clients,
      thread,
    })
    expect(call).not.toHaveBeenCalled()
    expect(fetchHandler).not.toHaveBeenCalled()
  })

  it('tells the settings screen which space the post went into', async () => {
    const {clients} = mockClient()

    await post(queryClient, {...clients, thread: threadFor({mutuals: true})})

    expect(setQueryData.mock.calls).toEqual([
      [audienceSpaceQueryKey(ALICE, 'mutuals'), MUTUALS],
    ])
  })

  it('is refused while posts for mutuals are switched off', async () => {
    mockIsOn.mockReturnValue(false)
    const {clients, call, fetchHandler} = mockClient()

    await expect(
      post(queryClient, {...clients, thread: threadFor({mutuals: true})}),
    ).rejects.toThrow('not available yet')

    expect(ensureAudienceSpace).not.toHaveBeenCalled()
    expect(postToSpace).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
    expect(fetchHandler).not.toHaveBeenCalled()
  })

  it.each([
    ['a space of its own', {communitySpaceUri: COMMUNITY}, undefined],
    ['a reply in another space', {}, THEIR_POST],
  ])('is refused when it also has %s', async (_name, audience, replyTo) => {
    const {clients, call} = mockClient()

    await expect(
      post(queryClient, {
        ...clients,
        thread: threadFor({mutuals: true, ...audience}),
        replyTo,
      }),
    ).rejects.toThrow('two audiences')

    expect(ensureAudienceSpace).not.toHaveBeenCalled()
    expect(postToSpace).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
  })

  it.each([
    ['a discussion', {poll: {statements: []}}, 'Discussions are only'],
    ['an event', {event: {}}, 'Events are only'],
  ])('cannot carry %s', async (_name, embed, message) => {
    const {clients, call} = mockClient()

    await expect(
      post(queryClient, {
        ...clients,
        thread: threadFor({mutuals: true}, [text(embed)]),
      }),
    ).rejects.toThrow(message)

    expect(ensureAudienceSpace).not.toHaveBeenCalled()
    expect(postToSpace).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
  })

  it('writes nothing when its space cannot be made', async () => {
    jest
      .mocked(ensureAudienceSpace)
      .mockRejectedValue(new Error('RetiredSpace'))
    const {clients, call} = mockClient()

    await expect(
      post(queryClient, {...clients, thread: threadFor({mutuals: true})}),
    ).rejects.toThrow('RetiredSpace')

    expect(postToSpace).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
  })
})

describe('a post for an audience whose space was deleted', () => {
  const deleted = () => new SpaceMissingError('belongs to a deleted space')
  const written = () => jest.mocked(postToSpace).mock.calls.map(c => c[1])

  beforeEach(() => {
    jest.clearAllMocks()
    mockIsOn.mockReturnValue(true)
  })

  it.each([
    ['mutuals', {mutuals: true}, MUTUALS],
    ['close-friends', {closeFriends: true}, CHOSEN],
  ])(
    'is written into a new space for %s',
    async (audience, chosen, current) => {
      const replacement = `${current}-3kfresh`
      jest.mocked(ensureAudienceSpace).mockResolvedValue(current)
      jest.mocked(replaceAudienceSpace).mockResolvedValue(replacement)
      jest.mocked(postToSpace).mockRejectedValueOnce(deleted())
      const {clients, client, call} = mockClient()
      const thread = threadFor(chosen)

      await expect(post(queryClient, {...clients, thread})).resolves.toEqual({
        uris: ['at:space/post'],
      })

      expect(replaceAudienceSpace).toHaveBeenCalledTimes(1)
      expect(replaceAudienceSpace).toHaveBeenCalledWith(
        client,
        client,
        audience,
      )
      expect(written()).toEqual([current, replacement])
      // A delete from a settings screen that is still open has to reach the new space.
      expect(setQueryData.mock.calls).toEqual([
        [audienceSpaceQueryKey(ALICE, audience), current],
        [audienceSpaceQueryKey(ALICE, audience), replacement],
      ])
      expect(postToSpace).toHaveBeenLastCalledWith(queryClient, replacement, {
        ...clients,
        thread,
      })
      expect(call).not.toHaveBeenCalled()
    },
  )

  it('is written once more at most', async () => {
    jest.mocked(ensureAudienceSpace).mockResolvedValue(MUTUALS)
    jest.mocked(replaceAudienceSpace).mockResolvedValue(`${MUTUALS}-3kfresh`)
    jest
      .mocked(postToSpace)
      .mockRejectedValueOnce(deleted())
      .mockRejectedValueOnce(deleted())
    const {clients} = mockClient()

    await expect(
      post(queryClient, {...clients, thread: threadFor({mutuals: true})}),
    ).rejects.toBeInstanceOf(SpaceMissingError)

    expect(replaceAudienceSpace).toHaveBeenCalledTimes(1)
    expect(written()).toEqual([MUTUALS, `${MUTUALS}-3kfresh`])
  })

  it('is not written again when no new space can be made', async () => {
    jest.mocked(ensureAudienceSpace).mockResolvedValue(MUTUALS)
    jest
      .mocked(replaceAudienceSpace)
      .mockRejectedValue(new Error('InvalidSpace'))
    jest.mocked(postToSpace).mockRejectedValueOnce(deleted())
    const {clients} = mockClient()

    await expect(
      post(queryClient, {...clients, thread: threadFor({mutuals: true})}),
    ).rejects.toThrow('InvalidSpace')

    expect(written()).toEqual([MUTUALS])
    expect(setQueryData.mock.calls).toEqual([
      [audienceSpaceQueryKey(ALICE, 'mutuals'), MUTUALS],
    ])
  })

  it('gets no new space when the write fails for any other reason', async () => {
    jest.mocked(ensureAudienceSpace).mockResolvedValue(MUTUALS)
    jest.mocked(postToSpace).mockRejectedValueOnce(new Error('HTTP 502'))
    const {clients} = mockClient()

    await expect(
      post(queryClient, {...clients, thread: threadFor({mutuals: true})}),
    ).rejects.toThrow('HTTP 502')

    expect(replaceAudienceSpace).not.toHaveBeenCalled()
    expect(written()).toEqual([MUTUALS])
  })

  it('gets no new space when the deleted space is another account’s', async () => {
    jest.mocked(postToSpace).mockRejectedValueOnce(deleted())
    const {clients} = mockClient()

    await expect(
      post(queryClient, {
        ...clients,
        thread: threadFor({}),
        replyTo: THEIR_POST,
      }),
    ).rejects.toBeInstanceOf(SpaceMissingError)

    expect(replaceAudienceSpace).not.toHaveBeenCalled()
    expect(written()).toEqual([THEIRS])
  })
})

describe('a post for close friends', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsOn.mockReturnValue(true)
    jest.mocked(ensureAudienceSpace).mockResolvedValue(CHOSEN)
  })

  it('is written into the author’s space for close friends and nowhere else', async () => {
    const {clients, client, fetchHandler, call} = mockClient()
    const thread = threadFor({closeFriends: true})

    await expect(post(queryClient, {...clients, thread})).resolves.toEqual({
      uris: ['at:space/post'],
    })

    expect(mockIsOn.mock.calls).toEqual([
      ['audience:mutuals:enable'],
      ['audience:closeFriends:enable'],
    ])
    expect(ensureAudienceSpace).toHaveBeenCalledTimes(1)
    expect(ensureAudienceSpace).toHaveBeenCalledWith(
      client,
      client,
      'close-friends',
    )
    expect(postToSpace).toHaveBeenCalledWith(queryClient, CHOSEN, {
      ...clients,
      thread,
    })
    expect(call).not.toHaveBeenCalled()
    expect(fetchHandler).not.toHaveBeenCalled()
  })

  it.each([
    ['close friends are switched off, though mutuals are on', 'mutuals'],
    ['mutuals are switched off, though close friends are on', 'closeFriends'],
  ])('is refused while posts for %s', async (_when, on) => {
    mockIsOn.mockImplementation(feature => feature === `audience:${on}:enable`)
    const {clients, call, fetchHandler} = mockClient()

    await expect(
      post(queryClient, {...clients, thread: threadFor({closeFriends: true})}),
    ).rejects.toThrow('Posts for close friends are not available yet')

    expect(ensureAudienceSpace).not.toHaveBeenCalled()
    expect(postToSpace).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
    expect(fetchHandler).not.toHaveBeenCalled()
  })

  it.each([
    ['is for mutuals too', {mutuals: true}, undefined],
    ['has a space of its own', {communitySpaceUri: COMMUNITY}, undefined],
    ['is a reply in another space', {}, THEIR_POST],
  ])('is refused when it also %s', async (_name, audience, replyTo) => {
    const {clients, call} = mockClient()

    await expect(
      post(queryClient, {
        ...clients,
        thread: threadFor({closeFriends: true, ...audience}),
        replyTo,
      }),
    ).rejects.toThrow('two audiences')

    expect(ensureAudienceSpace).not.toHaveBeenCalled()
    expect(postToSpace).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
  })

  it.each([
    ['a discussion', {poll: {statements: []}}, 'Discussions are only'],
    ['an event', {event: {}}, 'Events are only'],
  ])('cannot carry %s', async (_name, embed, message) => {
    const {clients} = mockClient()

    await expect(
      post(queryClient, {
        ...clients,
        thread: threadFor({closeFriends: true}, [text(embed)]),
      }),
    ).rejects.toThrow(message)

    expect(ensureAudienceSpace).not.toHaveBeenCalled()
    expect(postToSpace).not.toHaveBeenCalled()
  })
})

describe('a reply to a post for mutuals', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsOn.mockReturnValue(true)
  })

  it('goes into the space of the post it answers, not the replier’s own', async () => {
    const {clients, call} = mockClient()
    const thread = threadFor({})

    await post(queryClient, {...clients, thread, replyTo: THEIR_POST})

    expect(ensureAudienceSpace).not.toHaveBeenCalled()
    expect(setQueryData).not.toHaveBeenCalled()
    expect(postToSpace).toHaveBeenCalledTimes(1)
    expect(postToSpace).toHaveBeenCalledWith(queryClient, THEIRS, {
      ...clients,
      thread,
      replyTo: THEIR_POST,
    })
    expect(call).not.toHaveBeenCalled()
  })

  it('reads the post it answers as an ordinary post on the home appview', async () => {
    const root = `${THEIRS}/did:plc:bob/app.bsky.feed.post/3kroot`
    const call = jest.fn().mockResolvedValue({
      posts: [
        {
          uri: THEIR_POST,
          cid: 'bafyreiparent',
          record: {reply: {root: {uri: root, cid: 'bafyreiroot'}}},
        },
      ],
    })
    const fetchHandler = jest.fn()
    const client = {call, agent: {fetchHandler}} as unknown as Client

    await expect(resolveReply(client, THEIR_POST)).resolves.toEqual({
      root: {uri: root, cid: 'bafyreiroot'},
      parent: {uri: THEIR_POST, cid: 'bafyreiparent'},
    })

    expect(call).toHaveBeenCalledTimes(1)
    expect(call).toHaveBeenCalledWith(
      app.bsky.feed.getPosts,
      {uris: [THEIR_POST]},
      HOME_APPVIEW_PINNED_OPTS,
    )
    expect(fetchHandler).not.toHaveBeenCalled()
  })

  it('is not written when the post it answers cannot be read', async () => {
    const client = {
      call: jest.fn().mockResolvedValue({posts: []}),
    } as unknown as Client

    await expect(resolveReply(client, THEIR_POST)).rejects.toBeInstanceOf(
      ReplyDeletedError,
    )
  })
})

describe('quoting a post for mutuals', () => {
  const permalink = `https://blacksky.community/profile/did:plc:bob/post/3kparent?space=${encodeURIComponent(
    THEIRS,
  )}`

  beforeEach(() => {
    jest.clearAllMocks()
    mockIsOn.mockReturnValue(true)
    jest.mocked(ensureAudienceSpace).mockResolvedValue(MUTUALS)
  })

  it.each([
    ['its address, in a public post', THEIR_POST, {}],
    ['its link, in a public post', permalink, {}],
    ['its address, in a post for mutuals', THEIR_POST, {mutuals: true}],
    [
      'its address, in a reply in the same space',
      THEIR_POST,
      {communitySpaceUri: THEIRS},
    ],
  ])('is refused by %s', async (_name, uri, audience) => {
    const {clients, call, fetchHandler} = mockClient()

    await expect(
      post(queryClient, {
        ...clients,
        thread: threadFor(audience, [text({quote: {type: 'link', uri}})]),
      }),
    ).rejects.toThrow('A post for mutuals cannot be quoted.')

    expect(ensureAudienceSpace).not.toHaveBeenCalled()
    expect(postToSpace).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
    expect(fetchHandler).not.toHaveBeenCalled()
  })

  it.each([
    ['a public post', {}],
    ['a post for mutuals', {mutuals: true}],
    ['a post for close friends', {closeFriends: true}],
  ])(
    'is refused for a post for close friends too, in %s',
    async (_name, audience) => {
      const uri =
        'at:space/did:plc:bob/community.blacksky.audience/close-friends/did:plc:bob/app.bsky.feed.post/3kparent'
      const {clients, call, fetchHandler} = mockClient()

      await expect(
        post(queryClient, {
          ...clients,
          thread: threadFor(audience, [text({quote: {type: 'link', uri}})]),
        }),
      ).rejects.toThrow('A post for close friends cannot be quoted.')

      expect(ensureAudienceSpace).not.toHaveBeenCalled()
      expect(postToSpace).not.toHaveBeenCalled()
      expect(call).not.toHaveBeenCalled()
      expect(fetchHandler).not.toHaveBeenCalled()
    },
  )
})
