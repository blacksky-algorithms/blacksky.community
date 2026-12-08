import {type Client} from '@atproto/lex'
import {isValidTid} from '@atproto/syntax'
import {type QueryClient} from '@tanstack/react-query'

import {BLACKSKY_SPACE_URI} from '../blacksky-only'
import {resolveEmbed, resolveReply} from '../index'
import {postToSpace} from '../space-post'
import {spaceCreateRecord} from '../space-write'

jest.mock('../index', () => ({
  quotedSpace: jest.fn((uri?: string) =>
    uri?.startsWith('at:space/') ? uri.split('/did:plc:author/')[0] : null,
  ),
  resolveEmbed: jest.fn(),
  resolveReply: jest.fn(),
  resolveRT: jest.fn((_agent, richtext) => Promise.resolve(richtext)),
}))

jest.mock('../space-write', () => ({
  POST_COLLECTION: 'app.bsky.feed.post',
  spaceCreateRecord: jest.fn(() =>
    Promise.resolve({
      uri: 'at://space/post',
      cid: 'bafyspace',
    }),
  ),
}))

const SPACE = 'at:space/did:plc:space/community.blacksky.feed/private'
const OTHER = 'at:space/did:plc:other/community.blacksky.feed/private'
const client = {} as Client
const clients = {
  appviewClient: client,
  chatClient: client,
  pdsClient: client,
}
const queryClient = {} as QueryClient

const thread = (embed: object = {}, id = 'draft-operation-1') =>
  ({
    posts: [
      {
        id,
        richtext: {text: 'hello', facets: []},
        shortenedGraphemeLength: 5,
        labels: [],
        embed,
      },
    ],
    postgate: {},
    threadgate: [],
    blackskyOnly: false,
    communitySpaceUri: SPACE,
  }) as never

describe(postToSpace, () => {
  beforeEach(() => jest.clearAllMocks())

  it('refuses a quote from another space before embed resolution', async () => {
    await expect(
      postToSpace(queryClient, SPACE, {
        ...clients,
        thread: thread({
          quote: {
            uri: `${OTHER}/did:plc:author/app.bsky.feed.post/3kquote`,
          },
        }),
      }),
    ).rejects.toThrow(/another space/i)

    expect(resolveEmbed).not.toHaveBeenCalled()
    expect(spaceCreateRecord).not.toHaveBeenCalled()
  })

  const recordKeys = () =>
    jest.mocked(spaceCreateRecord).mock.calls.map(call => call[4])

  it.each([
    ['a composer nanoid', 'V1StGXR8_Z5jdHi6B-myT'],
    ['an id that is not even a record key', 'bad/id'],
  ])('writes a TID record key for %s', async (_n, id) => {
    await postToSpace(queryClient, SPACE, {...clients, thread: thread({}, id)})

    const [rkey] = recordKeys()
    expect(isValidTid(rkey)).toBe(true)
    expect(spaceCreateRecord).toHaveBeenCalledWith(
      client,
      SPACE,
      'app.bsky.feed.post',
      expect.objectContaining({text: 'hello'}),
      rkey,
    )
  })

  it('reuses the same TID when a publish is retried', async () => {
    const saved = {...clients, thread: thread(), draftId: '3mabcde234567'}

    await postToSpace(queryClient, SPACE, saved)
    await postToSpace(queryClient, SPACE, saved)
    await postToSpace(queryClient, SPACE, {
      ...clients,
      thread: thread({}, 'another-draft'),
    })

    const [first, retry, other] = recordKeys()
    expect(isValidTid(first)).toBe(true)
    expect(retry).toBe(first)
    expect(other).not.toBe(first)
  })

  it('keeps a reply to a legacy post pointing at its stub URIs', async () => {
    const stubRefs = {
      root: {
        uri: 'at://did:plc:op/community.blacksky.feed.post/3kroot',
        cid: 'bafyreiroot',
      },
      parent: {
        uri: 'at://did:plc:bob/community.blacksky.feed.post/3kstub',
        cid: 'bafyreistub',
      },
    }
    jest.mocked(resolveReply).mockResolvedValueOnce(stubRefs as never)

    await postToSpace(queryClient, BLACKSKY_SPACE_URI, {
      ...clients,
      thread: thread(),
      replyTo: stubRefs.parent.uri,
    })

    expect(resolveReply).toHaveBeenCalledWith(client, stubRefs.parent.uri)
    expect(spaceCreateRecord).toHaveBeenCalledWith(
      client,
      BLACKSKY_SPACE_URI,
      'app.bsky.feed.post',
      expect.objectContaining({reply: stubRefs}),
      expect.any(String),
    )
  })

  describe('legacy Blacksky Only posts', () => {
    const STUB = 'at://did:plc:bob/community.blacksky.feed.post/3kstub'
    const PERMALINK =
      'https://blacksky.community/profile/did:plc:bob/post/3kstub?collection=community.blacksky.feed.post'

    it.each([STUB, PERMALINK])(
      'refuses quoting %s from another space',
      async uri => {
        await expect(
          postToSpace(queryClient, SPACE, {
            ...clients,
            thread: thread({quote: {uri}}),
          }),
        ).rejects.toThrow(/another space/i)
        expect(spaceCreateRecord).not.toHaveBeenCalled()
      },
    )

    it.each([STUB, PERMALINK])(
      'allows quoting %s in the Blacksky space',
      async uri => {
        await postToSpace(queryClient, BLACKSKY_SPACE_URI, {
          ...clients,
          thread: thread({quote: {uri}}),
        })
        expect(spaceCreateRecord).toHaveBeenCalled()
      },
    )

    it('refuses replying to one from another space', async () => {
      await expect(
        postToSpace(queryClient, SPACE, {
          ...clients,
          thread: thread(),
          replyTo: STUB,
        }),
      ).rejects.toThrow(/only reply to it in Blacksky Only/i)
      expect(resolveReply).not.toHaveBeenCalled()
      expect(spaceCreateRecord).not.toHaveBeenCalled()
    })

    it('allows replying to one in the Blacksky space', async () => {
      await postToSpace(queryClient, BLACKSKY_SPACE_URI, {
        ...clients,
        thread: thread(),
        replyTo: STUB,
      })
      expect(spaceCreateRecord).toHaveBeenCalled()
    })
  })
})
