// The repo-wide stub of this module cannot encode a space write body.
jest.unmock('multiformats/cid')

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
  const OTHER_SPACE_POST =
    'at:space/did:plc:other/community.blacksky.feed/self/did:plc:them/app.bsky.feed.post/3kother'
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
    ['a hidden reply from another space', SPACE_POST, [OTHER_SPACE_POST]],
    ['a public hidden reply', SPACE_POST, [POST]],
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

describe('gate records on a space post', () => {
  const SPACE = 'at:space/did:plc:community/community.blacksky.feed/blacksky'
  const SPACE_POST = `${SPACE}/did:plc:me/app.bsky.feed.post/3kspace`
  const SPACE_REPLY = `${SPACE}/did:plc:them/app.bsky.feed.post/3kreply`
  const CREATED = '2026-12-06T00:00:00.000Z'

  function spaceClient(stored?: unknown) {
    const requests: {method: string; body?: Record<string, unknown>}[] = []
    const fetchHandler = jest.fn((path: string, init: RequestInit) => {
      const url = new URL(path, 'https://pds.test')
      requests.push({
        method: url.pathname,
        body:
          typeof init.body === 'string'
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : Object.fromEntries(url.searchParams),
      })
      const reply = url.pathname.endsWith('getRecord')
        ? stored
          ? {status: 200, body: {uri: 'x', cid: 'y', value: stored}}
          : {status: 400, body: {error: 'RecordNotFound'}}
        : {status: 200, body: {uri: 'x', cid: 'bafygate'}}
      return Promise.resolve({
        ok: reply.status < 400,
        status: reply.status,
        json: () => Promise.resolve(reply.body),
      })
    })
    const call = jest.fn()
    const client = {
      did: 'did:plc:me',
      assertDid: 'did:plc:me',
      agent: {fetchHandler},
      call,
    } as unknown as Client
    return {client, call, requests}
  }

  it('writes a threadgate into the post’s own space, never the public repo', async () => {
    const {client, call, requests} = spaceClient()

    await writeThreadgateRecord({
      pdsClient: client,
      postUri: SPACE_POST,
      threadgate: {
        $type: 'app.bsky.feed.threadgate',
        post: SPACE_POST,
        createdAt: CREATED,
        allow: [{$type: 'app.bsky.feed.threadgate#mentionRule'}],
        hiddenReplies: [SPACE_REPLY],
      } as never,
    })

    expect(call).not.toHaveBeenCalled()
    expect(requests).toEqual([
      {
        method: '/xrpc/com.atproto.space.putRecord',
        body: expect.objectContaining({
          space: SPACE,
          repo: 'did:plc:me',
          collection: 'app.bsky.feed.threadgate',
          rkey: '3kspace',
          record: expect.objectContaining({
            post: SPACE_POST,
            hiddenReplies: [SPACE_REPLY],
          }),
        }),
      },
    ])
  })

  it('writes a postgate into the post’s own space, never the public repo', async () => {
    const {client, call, requests} = spaceClient()

    await writePostgateRecord({
      pdsClient: client,
      postUri: SPACE_POST,
      postgate: {
        $type: 'app.bsky.feed.postgate',
        post: SPACE_POST,
        createdAt: CREATED,
        embeddingRules: [{$type: 'app.bsky.feed.postgate#disableRule'}],
        detachedEmbeddingUris: [SPACE_REPLY],
      } as never,
    })

    expect(call).not.toHaveBeenCalled()
    expect(requests).toEqual([
      {
        method: '/xrpc/com.atproto.space.putRecord',
        body: expect.objectContaining({
          space: SPACE,
          collection: 'app.bsky.feed.postgate',
          rkey: '3kspace',
          record: expect.objectContaining({post: SPACE_POST}),
        }),
      },
    ])
  })

  it('reads both gates from the space at the post’s author and rkey', async () => {
    const threadgate = {
      $type: 'app.bsky.feed.threadgate',
      post: SPACE_POST,
      createdAt: CREATED,
      allow: [],
    }
    const {client, call, requests} = spaceClient(threadgate)

    await expect(
      getThreadgateRecord({pdsClient: client, postUri: SPACE_POST}),
    ).resolves.toEqual(threadgate)
    expect(requests[0]).toEqual({
      method: '/xrpc/com.atproto.space.getRecord',
      body: {
        space: SPACE,
        repo: 'did:plc:me',
        collection: 'app.bsky.feed.threadgate',
        rkey: '3kspace',
      },
    })
    expect(call).not.toHaveBeenCalled()
  })

  it('reads a stored postgate from the space', async () => {
    const postgate = {
      $type: 'app.bsky.feed.postgate',
      post: SPACE_POST,
      createdAt: CREATED,
      embeddingRules: [{$type: 'app.bsky.feed.postgate#disableRule'}],
    }
    const {client, call, requests} = spaceClient(postgate)

    await expect(
      getPostgateRecord({pdsClient: client, postUri: SPACE_POST}),
    ).resolves.toEqual(postgate)
    expect(requests[0]).toEqual({
      method: '/xrpc/com.atproto.space.getRecord',
      body: expect.objectContaining({collection: 'app.bsky.feed.postgate'}),
    })
    expect(call).not.toHaveBeenCalled()
  })

  it('does not try to read another member’s space threadgate', async () => {
    const {client, requests} = spaceClient()

    await expect(
      getThreadgateRecord({pdsClient: client, postUri: SPACE_REPLY}),
    ).resolves.toBeNull()
    expect(requests).toEqual([])
  })

  it('treats a missing space gate as absent', async () => {
    const {client} = spaceClient()

    await expect(
      getPostgateRecord({pdsClient: client, postUri: SPACE_POST}),
    ).resolves.toBeUndefined()
  })
})
