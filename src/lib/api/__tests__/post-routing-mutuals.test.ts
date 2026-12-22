import {type Client} from '@atproto/lex'
import {type QueryClient} from '@tanstack/react-query'

import {HOME_APPVIEW_PINNED_OPTS} from '#/lib/constants'
import {app} from '#/lexicons'
import {ensureMutualsSpace} from '../audience'
import {post, ReplyDeletedError, resolveReply} from '../index'
import {postToSpace} from '../space-post'

const mockIsOn = jest.fn((_feature: string) => true)
jest.mock('#/analytics/features', () => ({
  Features: {AudienceMutualsEnable: 'audience:mutuals:enable'},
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
  ensureMutualsSpace: jest.fn(),
}))

const ALICE = 'did:plc:alice'
const MUTUALS = `at:space/${ALICE}/community.blacksky.audience/mutuals`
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

const queryClient = {invalidateQueries: jest.fn()} as unknown as QueryClient

describe('a post for mutuals', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsOn.mockReturnValue(true)
    jest.mocked(ensureMutualsSpace).mockResolvedValue(MUTUALS)
  })

  it('is written into the author’s audience space and nowhere else', async () => {
    const {clients, client, fetchHandler, call} = mockClient()
    const thread = threadFor({mutuals: true})

    await expect(post(queryClient, {...clients, thread})).resolves.toEqual({
      uris: ['at:space/post'],
    })

    expect(ensureMutualsSpace).toHaveBeenCalledTimes(1)
    expect(ensureMutualsSpace).toHaveBeenCalledWith(client, client)
    expect(postToSpace).toHaveBeenCalledTimes(1)
    expect(postToSpace).toHaveBeenCalledWith(queryClient, MUTUALS, {
      ...clients,
      thread,
    })
    expect(call).not.toHaveBeenCalled()
    expect(fetchHandler).not.toHaveBeenCalled()
  })

  it('is refused while posts for mutuals are switched off', async () => {
    mockIsOn.mockReturnValue(false)
    const {clients, call, fetchHandler} = mockClient()

    await expect(
      post(queryClient, {...clients, thread: threadFor({mutuals: true})}),
    ).rejects.toThrow('not available yet')

    expect(ensureMutualsSpace).not.toHaveBeenCalled()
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

    expect(ensureMutualsSpace).not.toHaveBeenCalled()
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

    expect(ensureMutualsSpace).not.toHaveBeenCalled()
    expect(postToSpace).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
  })

  it('writes nothing when its space cannot be made', async () => {
    jest.mocked(ensureMutualsSpace).mockRejectedValue(new Error('RetiredSpace'))
    const {clients, call} = mockClient()

    await expect(
      post(queryClient, {...clients, thread: threadFor({mutuals: true})}),
    ).rejects.toThrow('RetiredSpace')

    expect(postToSpace).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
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

    expect(ensureMutualsSpace).not.toHaveBeenCalled()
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
    jest.mocked(ensureMutualsSpace).mockResolvedValue(MUTUALS)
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

    expect(ensureMutualsSpace).not.toHaveBeenCalled()
    expect(postToSpace).not.toHaveBeenCalled()
    expect(call).not.toHaveBeenCalled()
    expect(fetchHandler).not.toHaveBeenCalled()
  })
})
