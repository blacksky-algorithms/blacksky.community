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

describe('public gate writers', () => {
  const SPACE_POSTS = [
    'at://did:plc:community/space/community.blacksky.feed/self/did:plc:me/app.bsky.feed.post/3kspace',
    'at:space/did:plc:me/community.blacksky.audience/mutuals/did:plc:me/app.bsky.feed.post/3kspace',
  ]
  const CREATED_AT = '2026-01-01T00:00:00.000Z'

  it.each(SPACE_POSTS)('refuse a threadgate for %s', async uri => {
    const pdsClient = clientReturning(undefined)
    await expect(
      writeThreadgateRecord({
        pdsClient,
        postUri: uri,
        threadgate: {
          $type: 'app.bsky.feed.threadgate',
          post: uri as never,
          createdAt: CREATED_AT,
        },
      }),
    ).rejects.toThrow('A threadgate cannot reference a post in a private space')
    expect(pdsClient.call).not.toHaveBeenCalled()
  })

  it.each(SPACE_POSTS)('refuse to hide %s in a threadgate', async uri => {
    const pdsClient = clientReturning(undefined)
    await expect(
      writeThreadgateRecord({
        pdsClient,
        postUri: POST,
        threadgate: {
          $type: 'app.bsky.feed.threadgate',
          post: POST,
          createdAt: CREATED_AT,
          hiddenReplies: [uri as never],
        },
      }),
    ).rejects.toThrow('A threadgate cannot reference a post in a private space')
    expect(pdsClient.call).not.toHaveBeenCalled()
  })

  it.each(SPACE_POSTS)('refuse a postgate that names %s', async uri => {
    const pdsClient = clientReturning(undefined)
    await expect(
      writePostgateRecord({
        pdsClient,
        postUri: POST,
        postgate: {
          $type: 'app.bsky.feed.postgate',
          post: POST,
          createdAt: CREATED_AT,
          detachedEmbeddingUris: [uri as never],
        },
      }),
    ).rejects.toThrow('A postgate cannot reference a post in a private space')
    await expect(
      writePostgateRecord({
        pdsClient,
        postUri: uri,
        postgate: {
          $type: 'app.bsky.feed.postgate',
          post: uri as never,
          createdAt: CREATED_AT,
        },
      }),
    ).rejects.toThrow('A postgate cannot reference a post in a private space')
    expect(pdsClient.call).not.toHaveBeenCalled()
  })
})
