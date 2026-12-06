// The repo-wide stub of this module cannot encode a blob reference.
jest.unmock('multiformats/cid')

import {type Client} from '@atproto/lex'
import {beforeEach, describe, expect, it, jest} from '@jest/globals'

import {BLACKSKY_SPACE_URI} from '#/lib/api/blacksky-only'
import {backfillLegacyPosts} from '#/lib/api/blacksky-only-backfill'
import {POST_COLLECTION, spaceCreateRecord} from '#/lib/api/space-write'

const mockStore = new Map<string, unknown>()
jest.mock('#/storage', () => ({
  account: {
    get: (scopes: string[]) => mockStore.get(scopes.join(':')),
    set: (scopes: string[], value: unknown) =>
      mockStore.set(scopes.join(':'), value),
  },
}))

const ME = 'did:plc:me'
const BLOB = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'
const legacyUri = (rkey: string, did = ME) =>
  `at://${did}/community.blacksky.feed.post/${rkey}`

function legacyRecord(rkey: string) {
  return {
    $type: 'app.bsky.feed.post',
    text: `post ${rkey}`,
    facets: [
      {
        index: {byteStart: 0, byteEnd: 4},
        features: [{$type: 'app.bsky.richtext.facet#tag', tag: 'post'}],
      },
    ],
    langs: ['en'],
    embed: {
      $type: 'app.bsky.embed.images',
      images: [
        {
          alt: '',
          image: {
            $type: 'blob',
            ref: {$link: BLOB},
            mimeType: 'image/png',
            size: 10,
          },
        },
      ],
    },
    reply: {
      root: {uri: legacyUri('3root', 'did:plc:op'), cid: 'bafyreiroot'},
      parent: {uri: legacyUri('3root', 'did:plc:op'), cid: 'bafyreiroot'},
    },
    labels: {
      $type: 'com.atproto.label.defs#selfLabels',
      values: [{val: 'nudity'}],
    },
    tags: ['tagged'],
    createdAt: '2026-01-01T00:00:00.000Z',
  }
}

const item = (rkey: string) => ({
  post: {uri: legacyUri(rkey), cid: `bafy${rkey}`, record: legacyRecord(rkey)},
})

// Three pages of the author's own community feed, with rows that are not the
// author's legacy posts mixed in.
const PAGES: Record<string, {feed: unknown[]; cursor?: string}> = {
  '': {
    feed: [
      item('3a1'),
      item('3a2'),
      {...item('3a3'), reason: {$type: 'app.bsky.feed.defs#reasonRepost'}},
      {
        post: {
          uri: `${BLACKSKY_SPACE_URI}/${ME}/app.bsky.feed.post/3new`,
          cid: 'bafynew',
          record: legacyRecord('3new'),
        },
      },
      {
        post: {
          uri: legacyUri('3other', 'did:plc:other'),
          cid: 'bafyother',
          record: legacyRecord('3other'),
        },
      },
    ],
    cursor: 'c1',
  },
  c1: {feed: [item('3b1'), item('3b2')], cursor: 'c2'},
  c2: {feed: [item('3c1')], cursor: 'c3'},
  c3: {feed: []},
}
const ALL_LEGACY = ['3a1', '3a2', '3b1', '3b2', '3c1']

type Batch = {rkey: string; value: Record<string, unknown>}[]

function pdsWith({
  inSpace = [] as string[],
  rateLimitOnBatch,
}: {inSpace?: string[]; rateLimitOnBatch?: number} = {}) {
  const space = new Set(inSpace)
  const batches: Batch[] = []
  const paths: string[] = []
  let batchCount = 0
  const respond = (status: number, body: unknown) =>
    Promise.resolve({
      ok: status < 400,
      status,
      json: () => Promise.resolve(body),
    } as unknown as Response)

  const fetchHandler = (path: string, init: RequestInit) => {
    paths.push(path)
    const url = new URL(path, 'http://_')
    if (path.includes('community.blacksky.feed.getCommunityFeed')) {
      return respond(200, PAGES[url.searchParams.get('cursor') ?? ''])
    }
    if (path.includes('com.atproto.space.listRecords')) {
      return respond(200, {
        records: [...space].map(rkey => ({
          collection: POST_COLLECTION,
          rkey,
          cid: 'bafy',
        })),
      })
    }
    if (path.includes('com.atproto.space.applyWrites')) {
      batchCount++
      if (batchCount === rateLimitOnBatch) {
        return respond(429, {error: 'RateLimitExceeded'})
      }
      const body = JSON.parse(init.body as string) as {writes: Batch}
      for (const write of body.writes) {
        if (space.has(write.rkey)) {
          return respond(400, {error: 'RecordAlreadyExists'})
        }
      }
      body.writes.forEach(write => space.add(write.rkey))
      batches.push(body.writes)
      return respond(200, {results: []})
    }
    return respond(200, {uri: 'at:space/new', cid: 'bafynewpost'})
  }
  const client = {
    did: ME,
    agent: {fetchHandler},
    xrpcDefaults: {},
    labelers: [],
  } as unknown as Client
  return {client, batches, paths, space}
}

const run = (client: Client) =>
  backfillLegacyPosts({appviewClient: client, pdsClient: client, did: ME})

const written = (batches: Batch[]) => batches.flat().map(w => w.rkey)

describe('legacy Blacksky Only backfill', () => {
  beforeEach(() => mockStore.clear())

  it('copies every legacy post with its fields and rkey', async () => {
    const {client, batches, paths} = pdsWith()

    await expect(run(client)).resolves.toBe('done')

    expect(written(batches)).toEqual(ALL_LEGACY)
    const [first] = batches[0]
    expect(first.rkey).toBe('3a1')
    const {$type, ...carried} = first.value
    expect($type).toBe('app.bsky.feed.post')
    expect(carried).toEqual(omitType(legacyRecord('3a1')))
    // The blob is referenced, never uploaded again.
    expect(paths.some(p => p.includes('uploadBlob'))).toBe(false)
    expect(mockStore.get(`${ME}:blackskyOnlyBackfill`)).toEqual({done: true})
  })

  it('pages the community feed 30 at a time for the own account', async () => {
    const {client, paths} = pdsWith()
    await run(client)
    const feedReads = paths
      .filter(p => p.includes('getCommunityFeed'))
      .map(p => new URL(p, 'http://_').searchParams)
    expect(feedReads.every(q => q.get('actor') === ME)).toBe(true)
    expect(feedReads.every(q => q.get('limit') === '30')).toBe(true)
  })

  it('stops cleanly at a 429 and resumes next launch with no duplicates', async () => {
    const first = pdsWith({rateLimitOnBatch: 2})

    await expect(run(first.client)).resolves.toBe('rateLimited')

    expect(written(first.batches)).toEqual(['3a1', '3a2'])
    const applyCalls = first.paths.filter(p => p.includes('applyWrites'))
    expect(applyCalls).toHaveLength(2)
    expect(mockStore.get(`${ME}:blackskyOnlyBackfill`)).toEqual({cursor: 'c1'})

    // A new post still goes straight into the space after the stop.
    await expect(
      spaceCreateRecord(first.client, BLACKSKY_SPACE_URI, POST_COLLECTION, {
        text: 'new',
      }),
    ).resolves.toEqual({uri: 'at:space/new', cid: 'bafynewpost'})

    const next = pdsWith({inSpace: [...first.space]})
    await expect(run(next.client)).resolves.toBe('done')

    const all = [...written(first.batches), ...written(next.batches)]
    expect(all.sort()).toEqual([...ALL_LEGACY].sort())
    expect(new Set(all).size).toBe(all.length)
  })

  it('skips a batch that committed before its progress was saved', async () => {
    mockStore.set(`${ME}:blackskyOnlyBackfill`, {cursor: 'c1'})
    const {client, batches} = pdsWith({inSpace: ['3a1', '3a2', '3b1', '3b2']})

    await expect(run(client)).resolves.toBe('done')

    expect(written(batches)).toEqual(['3c1'])
  })

  it('runs once per account however often it is started', async () => {
    const {client, batches} = pdsWith()

    const [a, b] = await Promise.all([run(client), run(client)])

    expect([a, b]).toEqual(['done', 'done'])
    expect(written(batches)).toEqual(ALL_LEGACY)
  })

  it('keeps paging past a page with nothing left to copy', async () => {
    const {client, batches} = pdsWith({inSpace: ['3a1', '3a2']})

    await expect(run(client)).resolves.toBe('done')

    expect(written(batches)).toEqual(['3b1', '3b2', '3c1'])
  })

  it('does nothing once the copy is finished', async () => {
    mockStore.set(`${ME}:blackskyOnlyBackfill`, {done: true})
    const {client, paths} = pdsWith()
    await expect(run(client)).resolves.toBe('done')
    expect(paths).toEqual([])
  })
})

function omitType(record: Record<string, unknown>) {
  const {$type: _, ...rest} = record
  return rest
}
