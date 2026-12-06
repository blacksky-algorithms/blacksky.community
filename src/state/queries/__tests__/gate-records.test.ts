import {type Client} from '@atproto/lex'

import {getPostgateRecord, writePostgateRecord} from '../postgate'
import {getThreadgateRecord, writeThreadgateRecord} from '../threadgate'

jest.mock('#/state/session', () => ({
  useAppviewClient: jest.fn(),
  usePdsClient: jest.fn(),
  useSession: jest.fn(),
}))

const POST = 'at://did:plc:me/app.bsky.feed.post/3kpost'
// No timezone: valid to the pre-lex validators, rejected by a strict match.
const LEGACY_DATETIME = '2023-08-01T12:00:00'

function clientReturning(value: unknown) {
  return {
    call: jest.fn().mockResolvedValue({uri: POST, value}),
  } as unknown as Client
}

describe('gate record readers', () => {
  it('returns a threadgate whose datetime predates strict formatting', async () => {
    const record = {
      $type: 'app.bsky.feed.threadgate',
      post: POST,
      createdAt: LEGACY_DATETIME,
      allow: [{$type: 'app.bsky.feed.threadgate#mentionRule'}],
      hiddenReplies: ['at://did:plc:them/app.bsky.feed.post/3kreply'],
    }

    await expect(
      getThreadgateRecord({pdsClient: clientReturning(record), postUri: POST}),
    ).resolves.toEqual(record)
  })

  it('returns a postgate whose datetime predates strict formatting', async () => {
    const record = {
      $type: 'app.bsky.feed.postgate',
      post: POST,
      createdAt: LEGACY_DATETIME,
      embeddingRules: [{$type: 'app.bsky.feed.postgate#disableRule'}],
      detachedEmbeddingUris: ['at://did:plc:them/app.bsky.feed.post/3kquote'],
    }

    await expect(
      getPostgateRecord({pdsClient: clientReturning(record), postUri: POST}),
    ).resolves.toEqual(record)
  })

  it('still treats a record of the wrong shape as absent', async () => {
    await expect(
      getThreadgateRecord({
        pdsClient: clientReturning({$type: 'app.bsky.feed.threadgate'}),
        postUri: POST,
      }),
    ).resolves.toBeNull()
  })
})

describe('gate record writers', () => {
  const SPACE_POST =
    'at:space/did:plc:community/community.blacksky.feed/self/did:plc:me/app.bsky.feed.post/3kspace'
  const pdsClient = () =>
    ({call: jest.fn(), assertDid: 'did:plc:me'}) as unknown as Client
  const postgate = (overrides: object) => ({
    $type: 'app.bsky.feed.postgate' as const,
    post: POST,
    createdAt: '2026-12-06T00:00:00.000Z',
    ...overrides,
  })

  it.each([
    ['the gated post', SPACE_POST, {}],
    ['the record subject', POST, {post: SPACE_POST}],
    ['a detached quote', POST, {detachedEmbeddingUris: [SPACE_POST]}],
  ])(
    'refuses a postgate naming a space post as %s',
    async (_n, postUri, overrides) => {
      const client = pdsClient()
      await expect(
        writePostgateRecord({
          pdsClient: client,
          postUri,
          postgate: postgate(overrides) as never,
        }),
      ).rejects.toThrow('private space')
      expect(client.call).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['the gated post', SPACE_POST, []],
    ['a hidden reply', POST, [SPACE_POST]],
  ])(
    'refuses a threadgate naming a space post as %s',
    async (_n, postUri, hiddenReplies) => {
      const client = pdsClient()
      await expect(
        writeThreadgateRecord({
          pdsClient: client,
          postUri,
          threadgate: {
            $type: 'app.bsky.feed.threadgate',
            post: POST,
            createdAt: '2026-12-06T00:00:00.000Z',
            hiddenReplies,
          } as never,
        }),
      ).rejects.toThrow('private space')
      expect(client.call).not.toHaveBeenCalled()
    },
  )
})
