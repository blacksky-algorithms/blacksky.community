import {type Client} from '@atproto/lex'

import {app} from '#/lexicons'
import {
  audienceOwnerOf,
  detachAudienceQuote,
  ensureMutualsSpace,
  fetchAudiencePosts,
  fetchAudienceSpace,
  fetchMutuals,
  isAudienceRecordUri,
  isAudienceSpaceUri,
} from '../audience'

// A request body is written out by the real encoder.
jest.unmock('multiformats/cid')
jest.mock('#/env', () => ({BLUESKY_PROXY_DID: 'did:web:appview.test'}))
jest.mock('#/lib/constants', () => ({
  HOME_PROXY_HEADER: 'did:web:appview.test#bsky_appview',
  HOME_APPVIEW_PINNED_OPTS: {service: 'did:web:appview.test#bsky_appview'},
}))
jest.mock('@atproto/common-web', () => ({TID: {nextStr: () => '3kfresh'}}))

const ALICE = 'did:plc:alice'
const MUTUALS = `at:space/${ALICE}/community.blacksky.audience/mutuals`
const MANAGING_APP = 'did:web:appview.test#blacksky_audience'

type Answer = {status?: number; body?: unknown}

/** A client that answers each method in turn, and what it was asked. */
function clientAnswering(answers: Record<string, Answer[]>) {
  const asked: {method: string; params: string; body?: unknown}[] = []
  const fetchHandler = (path: string, init: RequestInit) => {
    const [method, params = ''] = path.replace('/xrpc/', '').split('?')
    asked.push({
      method,
      params,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    })
    const {status = 200, body = {}} = answers[method]?.shift() ?? {}
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: {'content-type': 'application/json'},
      }),
    )
  }
  const client = {
    did: ALICE,
    assertDid: ALICE,
    agent: {fetchHandler},
    labelers: [],
    xrpcDefaults: {appLabelers: []},
  } as unknown as Client
  return {client, asked}
}

const GET = 'community.blacksky.audience.getSpace'
const ENSURE = 'community.blacksky.audience.ensure'
const CREATE = 'com.atproto.simplespace.createSpace'
const notFound = {status: 400, body: {error: 'NotFound'}}

describe('audience spaces', () => {
  it('knows an audience space, and a record in one, from any other', () => {
    expect(isAudienceSpaceUri(MUTUALS)).toBe(true)
    expect(
      isAudienceSpaceUri('at:space/did:plc:c/community.blacksky.feed/blacksky'),
    ).toBe(false)
    expect(isAudienceSpaceUri(undefined)).toBe(false)
    expect(
      isAudienceRecordUri(`${MUTUALS}/did:plc:bob/app.bsky.feed.post/3kpost`),
    ).toBe(true)
    expect(isAudienceRecordUri('at://did:plc:bob/app.bsky.feed.post/3k')).toBe(
      false,
    )
    expect(isAudienceRecordUri(MUTUALS)).toBe(false)
  })

  it('knows an audience only by the at:space/ form of its address', () => {
    const older = `at://${ALICE}/space/community.blacksky.audience/mutuals`
    const record = `${older}/did:plc:bob/app.bsky.feed.post/3kpost`

    expect(isAudienceSpaceUri(older)).toBe(false)
    expect(isAudienceRecordUri(record)).toBe(false)
    expect(audienceOwnerOf(record)).toBeUndefined()
  })

  it('reads posts for an audience from the home appview as ordinary posts', async () => {
    const uri = `${MUTUALS}/did:plc:bob/app.bsky.feed.post/3kpost`
    const call = jest.fn().mockResolvedValue({posts: [{uri}]})

    await expect(
      fetchAudiencePosts({call} as unknown as Client, [uri]),
    ).resolves.toEqual([{uri}])
    expect(call).toHaveBeenCalledTimes(1)
    expect(call).toHaveBeenCalledWith(
      app.bsky.feed.getPosts,
      {uris: [uri]},
      {service: 'did:web:appview.test#bsky_appview'},
    )
  })

  it('asks for no posts when there are none to read', async () => {
    const call = jest.fn()

    await expect(
      fetchAudiencePosts({call} as unknown as Client, []),
    ).resolves.toEqual([])
    expect(call).not.toHaveBeenCalled()
  })

  it('knows whose mutuals a record is for', () => {
    expect(
      audienceOwnerOf(`${MUTUALS}/did:plc:bob/app.bsky.feed.post/3kpost`),
    ).toBe(ALICE)
    expect(
      audienceOwnerOf(
        'at:space/did:plc:c/community.blacksky.feed/blacksky/did:plc:bob/app.bsky.feed.post/3k',
      ),
    ).toBeUndefined()
    expect(audienceOwnerOf('at://did:plc:bob/app.bsky.feed.post/3k')).toBe(
      undefined,
    )
  })

  it('lists the caller’s mutuals a page at a time', async () => {
    const MUTUALS_METHOD = 'community.blacksky.audience.getMutuals'
    const bob = {did: 'did:plc:bob', handle: 'bob.test'}
    const {client, asked} = clientAnswering({
      [MUTUALS_METHOD]: [
        {body: {count: 2, cursor: 'next', mutuals: [bob]}},
        {body: {mutuals: []}},
        {status: 502},
      ],
    })

    await expect(fetchMutuals(client, {limit: 50})).resolves.toEqual({
      count: 2,
      cursor: 'next',
      mutuals: [bob],
    })
    await expect(
      fetchMutuals(client, {q: 'bo', limit: 50, cursor: 'next'}),
    ).resolves.toEqual({mutuals: []})
    expect(asked.map(a => a.params)).toEqual([
      'limit=50',
      'q=bo&limit=50&cursor=next',
    ])
    await expect(fetchMutuals(client, {limit: 50})).rejects.toThrow('HTTP 502')
  })

  it('takes a quoted post out of a post for mutuals, and puts it back', async () => {
    const DETACH = 'community.blacksky.audience.detachQuote'
    const post = `${MUTUALS}/${ALICE}/app.bsky.feed.post/3kquoting`
    const {client, asked} = clientAnswering({
      [DETACH]: [
        {},
        {},
        {status: 400, body: {error: 'NotFound'}},
        {status: 500},
      ],
    })

    await detachAudienceQuote(client, post, true)
    await detachAudienceQuote(client, post, false)

    expect(asked.map(a => a.body)).toEqual([
      {post, detached: true},
      {post, detached: false},
    ])
    await expect(detachAudienceQuote(client, post, true)).rejects.toThrow(
      'NotFound',
    )
    await expect(detachAudienceQuote(client, post, true)).rejects.toThrow(
      'HTTP 500',
    )
  })

  it('asks the appview where an account posts for its mutuals', async () => {
    const {client, asked} = clientAnswering({
      [GET]: [{body: {space: MUTUALS}}, notFound, {status: 500, body: {}}],
    })

    await expect(fetchAudienceSpace(client, ALICE)).resolves.toBe(MUTUALS)
    expect(asked[0].params).toBe(
      `actor=${encodeURIComponent(ALICE)}&audience=mutuals`,
    )
    await expect(fetchAudienceSpace(client, ALICE)).resolves.toBeUndefined()
    await expect(fetchAudienceSpace(client, ALICE)).rejects.toThrow('HTTP 500')
  })

  it('uses the space an account already has', async () => {
    const {client, asked} = clientAnswering({[GET]: [{body: {space: MUTUALS}}]})

    await expect(ensureMutualsSpace(client, client)).resolves.toBe(MUTUALS)
    expect(asked.map(a => a.method)).toEqual([GET])
  })

  it('makes the space on first use, then registers it', async () => {
    const {client, asked} = clientAnswering({[GET]: [notFound]})

    await expect(ensureMutualsSpace(client, client)).resolves.toBe(MUTUALS)
    expect(asked.slice(1)).toEqual([
      {
        method: CREATE,
        params: '',
        body: {
          type: 'community.blacksky.audience',
          skey: 'mutuals',
          config: {policy: 'managing-app', managingApp: MANAGING_APP},
        },
      },
      {
        method: ENSURE,
        params: '',
        body: {space: MUTUALS, managingApp: MANAGING_APP},
      },
    ])
  })

  it.each(['SpaceExists', 'SpaceAlreadyExists'])(
    'registers a space that was made and never registered (%s)',
    async error => {
      const {client, asked} = clientAnswering({
        [GET]: [notFound],
        [CREATE]: [{status: 400, body: {error}}],
      })

      await expect(ensureMutualsSpace(client, client)).resolves.toBe(MUTUALS)
      expect(asked.map(a => a.method)).toEqual([GET, CREATE, ENSURE])
    },
  )

  it('never uses a deleted space again', async () => {
    const {client, asked} = clientAnswering({
      [GET]: [notFound],
      [ENSURE]: [{status: 400, body: {error: 'RetiredSpace'}}],
    })

    await expect(ensureMutualsSpace(client, client)).resolves.toBe(
      `${MUTUALS}-3kfresh`,
    )
    expect(asked.map(a => a.method)).toEqual([
      GET,
      CREATE,
      ENSURE,
      CREATE,
      ENSURE,
    ])
    expect(asked[3].body).toMatchObject({skey: 'mutuals-3kfresh'})
  })

  it.each<[string, Record<string, Answer[]>, string]>([
    [
      'the host has no spaces',
      {[CREATE]: [{status: 404, body: {}}]},
      'does not support private feeds',
    ],
    [
      'the appview refuses the space',
      {[ENSURE]: [{status: 400, body: {error: 'InvalidSpace'}}]},
      'InvalidSpace',
    ],
    [
      'the space after a deleted one is refused too',
      {
        [ENSURE]: [
          {status: 400, body: {error: 'RetiredSpace'}},
          {status: 400, body: {error: 'RetiredSpace', message: 'retired'}},
        ],
      },
      'retired',
    ],
    ['the appview fails', {[ENSURE]: [{status: 502, body: {}}]}, 'HTTP 502'],
  ])('posts nothing when %s', async (_name, answers, message) => {
    const {client} = clientAnswering({[GET]: [notFound], ...answers})

    await expect(ensureMutualsSpace(client, client)).rejects.toThrow(message)
  })
})
