import {type Client} from '@atproto/lex'

import {app} from '#/lexicons'
import {
  addCloseFriend,
  appsNotBlocked,
  audienceAppName,
  audienceKindOf,
  audienceOwnerOf,
  audienceRepostOff,
  blockedApps,
  closeFriendsOffered,
  closeFriendsToLeave,
  detachAudienceQuote,
  ensureAudienceSpace,
  fetchAudienceAppRule,
  fetchAudienceApps,
  fetchAudiencePosts,
  fetchAudienceSpace,
  fetchCloseFriends,
  fetchCloseFriendsLeft,
  fetchMutuals,
  isAudienceRecordUri,
  isAudienceSpaceUri,
  isCloseFriendsUri,
  isLimitedView,
  keepAudienceAppRule,
  leaveCloseFriends,
  removeCloseFriend,
  replaceAudienceSpace,
  revokeAudienceApp,
  ruleBlocking,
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
const CHOSEN = `at:space/${ALICE}/community.blacksky.audience/close-friends`
const LISTS = `at:space/${ALICE}/community.blacksky.audience/lists`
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
const CREATE = 'com.atproto.space.createSpace'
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

  it('knows who a space, and a record in one, is shared with', () => {
    const post = `${CHOSEN}/did:plc:bob/app.bsky.feed.post/3kpost`

    expect(audienceKindOf(MUTUALS)).toBe('mutuals')
    expect(audienceKindOf(`${MUTUALS}-3kfresh`)).toBe('mutuals')
    expect(audienceKindOf(CHOSEN)).toBe('close-friends')
    expect(audienceKindOf(`${CHOSEN}-3kfresh`)).toBe('close-friends')
    expect(audienceKindOf(post)).toBe('close-friends')
    expect(audienceKindOf(LISTS)).toBeUndefined()
    expect(audienceKindOf(`${MUTUALS}x`)).toBeUndefined()
    expect(
      audienceKindOf('at:space/did:plc:c/community.blacksky.feed/mutuals'),
    ).toBeUndefined()
    expect(audienceKindOf('at://did:plc:bob/app.bsky.feed.post/3k')).toBe(
      undefined,
    )
    expect(audienceKindOf(undefined)).toBeUndefined()
    expect(isCloseFriendsUri(post)).toBe(true)
    expect(
      isCloseFriendsUri(`${MUTUALS}/did:plc:bob/app.bsky.feed.post/3k`),
    ).toBe(false)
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

  it.each([
    [['audience:mutuals:enable', 'audience:closeFriends:enable'], true],
    [['audience:closeFriends:enable'], false],
    [['audience:mutuals:enable'], false],
    [[], false],
  ])('offers close friends only with posts for mutuals: %j', (on, offered) => {
    expect(
      closeFriendsOffered({enabled: feature => on.includes(feature)}),
    ).toBe(offered)
  })

  it('lets someone leave the close friends of another, never their own', () => {
    const forFriends = `at:space/${ALICE}/community.blacksky.audience/close-friends`
    const post = `${forFriends}/${ALICE}/app.bsky.feed.post/3kpost`
    const reply = `${forFriends}-3kabc2defgh2a/did:plc:bob/app.bsky.feed.post/3k`

    expect(closeFriendsToLeave({uri: post}, 'did:plc:bob')).toBe(ALICE)
    expect(closeFriendsToLeave({uri: reply}, 'did:plc:bob')).toBe(ALICE)
    expect(closeFriendsToLeave({uri: post}, ALICE)).toBeUndefined()
    expect(closeFriendsToLeave({uri: post}, undefined)).toBeUndefined()
    // One who only sees a post that quotes theirs was not chosen.
    expect(
      closeFriendsToLeave(
        {uri: post, viewer: {limitedView: true}},
        'did:plc:bob',
      ),
    ).toBeUndefined()
    expect(
      closeFriendsToLeave(
        {uri: `${MUTUALS}/${ALICE}/app.bsky.feed.post/3kpost`},
        'did:plc:bob',
      ),
    ).toBeUndefined()
    expect(
      closeFriendsToLeave(
        {uri: 'at://did:plc:a/app.bsky.feed.post/3k'},
        'did:plc:bob',
      ),
    ).toBeUndefined()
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

  it('asks for the space of the audience named', async () => {
    const {client, asked} = clientAnswering({[GET]: [{body: {space: CHOSEN}}]})

    await expect(
      fetchAudienceSpace(client, ALICE, 'close-friends'),
    ).resolves.toBe(CHOSEN)
    expect(asked[0].params).toBe(
      `actor=${encodeURIComponent(ALICE)}&audience=close-friends`,
    )
  })

  it.each([
    ['close-friends', CHOSEN],
    ['lists', LISTS],
  ])('makes the space for %s under its own key', async (audience, space) => {
    const {client, asked} = clientAnswering({[GET]: [notFound]})

    await expect(ensureAudienceSpace(client, client, audience)).resolves.toBe(
      space,
    )
    expect(asked[0].params).toBe(
      `actor=${encodeURIComponent(ALICE)}&audience=${audience}`,
    )
    expect(asked[1].body).toMatchObject({skey: audience})
    expect(asked[2].body).toEqual({space, managingApp: MANAGING_APP})
  })

  it('uses the space an account already has', async () => {
    const {client, asked} = clientAnswering({[GET]: [{body: {space: MUTUALS}}]})

    await expect(ensureAudienceSpace(client, client, 'mutuals')).resolves.toBe(
      MUTUALS,
    )
    expect(asked.map(a => a.method)).toEqual([GET])
  })

  it('makes the space on first use, then registers it', async () => {
    const {client, asked} = clientAnswering({[GET]: [notFound]})

    await expect(ensureAudienceSpace(client, client, 'mutuals')).resolves.toBe(
      MUTUALS,
    )
    expect(asked.slice(1)).toEqual([
      {
        method: CREATE,
        params: '',
        body: {
          spaceType: 'community.blacksky.audience',
          skey: 'mutuals',
          policy: {
            $type: 'com.atproto.managedspace.policy',
            managingApp: MANAGING_APP,
          },
        },
      },
      {
        method: ENSURE,
        params: '',
        body: {space: MUTUALS, managingApp: MANAGING_APP},
      },
    ])
  })

  it('registers a space that was made and never registered', async () => {
    const {client, asked} = clientAnswering({
      [GET]: [notFound],
      [CREATE]: [{status: 400, body: {error: 'SpaceAlreadyExists'}}],
    })

    await expect(ensureAudienceSpace(client, client, 'mutuals')).resolves.toBe(
      MUTUALS,
    )
    expect(asked.map(a => a.method)).toEqual([GET, CREATE, ENSURE])
  })

  it('never uses a deleted space again', async () => {
    const {client, asked} = clientAnswering({
      [GET]: [notFound],
      [ENSURE]: [{status: 400, body: {error: 'RetiredSpace'}}],
    })

    await expect(ensureAudienceSpace(client, client, 'mutuals')).resolves.toBe(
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

    await expect(
      ensureAudienceSpace(client, client, 'mutuals'),
    ).rejects.toThrow(message)
  })

  it.each(['mutuals', 'close-friends'])(
    'replaces a deleted space for %s with one under a key of its own',
    async audience => {
      const {client, asked} = clientAnswering({})
      const space = `at:space/${ALICE}/community.blacksky.audience/${audience}-3kfresh`

      await expect(
        replaceAudienceSpace(client, client, audience),
      ).resolves.toBe(space)
      expect(asked).toEqual([
        {
          method: CREATE,
          params: '',
          body: {
            spaceType: 'community.blacksky.audience',
            skey: `${audience}-3kfresh`,
            policy: {
              $type: 'com.atproto.managedspace.policy',
              managingApp: MANAGING_APP,
            },
          },
        },
        {
          method: ENSURE,
          params: '',
          body: {space, managingApp: MANAGING_APP},
        },
      ])
    },
  )

  it.each<[string, Record<string, Answer[]>, string]>([
    [
      'the PDS makes no space',
      {[CREATE]: [{status: 400, body: {message: 'no room'}}]},
      'no room',
    ],
    [
      'the appview refuses it',
      {[ENSURE]: [{status: 400, body: {error: 'InvalidSpace'}}]},
      'InvalidSpace',
    ],
    ['the appview fails', {[ENSURE]: [{status: 502, body: {}}]}, 'HTTP 502'],
  ])('replaces nothing when %s', async (_name, answers, message) => {
    const {client} = clientAnswering(answers)

    await expect(
      replaceAudienceSpace(client, client, 'mutuals'),
    ).rejects.toThrow(message)
  })
})

const TWINKL = 'https://twinkl.social/oauth-client-metadata.json'
const MU = 'https://mu.social/client.json'
const STREAM = 'https://stream.place/client.json'
const RULES = 'community.blacksky.audience.apps'
const NOW = '2027-05-23T12:00:00.000Z'
const THEN = '2027-01-02T03:04:05.000Z'

describe('the apps that may read an audience', () => {
  const LIST = 'community.blacksky.audience.listApps'
  const READ = 'com.atproto.space.getRecord'
  const WRITE = 'com.atproto.space.putRecord'
  const absent = {status: 400, body: {error: 'RecordNotFound'}}
  const written = {body: {uri: `${MUTUALS}/${ALICE}/${RULES}/self`, cid: 'b2'}}

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(NOW))
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('are listed by the appview a page at a time', async () => {
    const twinkl = {clientId: TWINKL, grantedAt: THEN}
    const {client, asked} = clientAnswering({
      [LIST]: [
        {body: {cursor: TWINKL, apps: [twinkl]}},
        {body: {apps: []}},
        {status: 501, body: {error: 'MethodNotImplemented'}},
        {status: 502},
      ],
    })

    await expect(fetchAudienceApps(client, {limit: 50})).resolves.toEqual({
      cursor: TWINKL,
      apps: [twinkl],
    })
    await expect(
      fetchAudienceApps(client, {limit: 50, cursor: TWINKL}),
    ).resolves.toEqual({apps: []})
    expect(asked.map(a => [a.method, a.params])).toEqual([
      [LIST, 'limit=50'],
      [LIST, `limit=50&cursor=${encodeURIComponent(TWINKL)}`],
    ])
    await expect(fetchAudienceApps(client, {limit: 50})).rejects.toThrow(
      'MethodNotImplemented',
    )
    await expect(fetchAudienceApps(client, {limit: 50})).rejects.toThrow(
      'HTTP 502',
    )
  })

  it('are called by the host of their client ID, or by the ID itself', () => {
    expect(audienceAppName(TWINKL)).toBe('twinkl.social')
    expect(audienceAppName('http://localhost:8080/app')).toBe('localhost')
    expect(audienceAppName('not a url')).toBe('not a url')
    expect(audienceAppName('')).toBe('')
  })

  it('start a rule that blocks one app when there was none', () => {
    for (const none of [null, undefined]) {
      expect(ruleBlocking(none, TWINKL, NOW)).toEqual({
        $type: RULES,
        block: [TWINKL],
        createdAt: NOW,
      })
    }
  })

  it('are added to the rule there is, which keeps everything else', () => {
    const rule = {
      $type: RULES,
      onlyAllowed: true,
      allow: [TWINKL, MU],
      block: [STREAM],
      createdAt: THEN,
      note: 'kept',
    }

    expect(ruleBlocking(rule, TWINKL, NOW)).toEqual({
      $type: RULES,
      onlyAllowed: true,
      allow: [MU],
      block: [STREAM, TWINKL],
      createdAt: NOW,
      note: 'kept',
    })
    expect(rule.allow).toEqual([TWINKL, MU])
    expect(rule.block).toEqual([STREAM])
  })

  it('are blocked once however often they are revoked', () => {
    const once = ruleBlocking({block: [TWINKL], createdAt: THEN}, TWINKL, NOW)

    expect(once).toEqual({$type: RULES, block: [TWINKL], createdAt: NOW})
    expect(ruleBlocking(once, TWINKL, NOW)).toEqual(once)
  })

  it('are not added to a rule that already blocks as many as it may', async () => {
    const full = Array.from({length: 100}, (_, i) => `https://app${i}.example/`)
    const rule = {block: full, createdAt: THEN}

    expect(() => ruleBlocking(rule, TWINKL, NOW)).toThrow(
      'No more than 100 apps can be blocked',
    )
    expect(ruleBlocking(rule, full[99], NOW).block).toEqual(full)
    expect(
      ruleBlocking({block: full.slice(1), createdAt: THEN}, TWINKL, NOW).block,
    ).toHaveLength(100)

    const {client, asked} = clientAnswering({
      [READ]: [{body: {cid: 'b1', value: rule}}],
    })
    await expect(revokeAudienceApp(client, [MUTUALS], TWINKL)).rejects.toThrow(
      'No more than 100 apps can be blocked',
    )
    expect(asked.map(a => a.method)).toEqual([READ])
  })

  it('are added to a rule that is not well formed without failing', () => {
    const odd = {
      allow: 'everyone',
      block: [TWINKL, 7, null],
      createdAt: '',
    } as unknown as Parameters<typeof ruleBlocking>[0]

    expect(ruleBlocking(odd, MU, NOW)).toEqual({
      $type: RULES,
      allow: [],
      block: [TWINKL, MU],
      createdAt: NOW,
    })
    expect(blockedApps(odd)).toEqual([TWINKL])
    expect(blockedApps(null)).toEqual([])
  })

  it('are shown once each, less those the owner’s own rule blocks', () => {
    const twinkl = {clientId: TWINKL, grantedAt: THEN}
    const mu = {clientId: MU, grantedAt: THEN}
    const stream = {clientId: STREAM, grantedAt: NOW}
    const pages = [{cursor: MU, apps: [twinkl, mu]}, {apps: [mu, stream]}]

    expect(appsNotBlocked(pages, null)).toEqual([twinkl, mu, stream])
    expect(appsNotBlocked(pages, undefined)).toEqual([twinkl, mu, stream])
    expect(
      appsNotBlocked(pages, {
        block: [MU, 'https://else.example/'],
        createdAt: NOW,
      }),
    ).toEqual([twinkl, stream])
    expect(appsNotBlocked([], {block: [MU], createdAt: NOW})).toEqual([])
  })

  it('follow the owner’s rule as it is kept in the space', async () => {
    const rule = {$type: RULES, block: [MU], createdAt: THEN}
    const {client, asked} = clientAnswering({
      [READ]: [{body: {cid: 'b1', value: rule}}, absent, {body: {cid: 'b1'}}],
    })

    await expect(fetchAudienceAppRule(client, [MUTUALS])).resolves.toEqual(rule)
    await expect(fetchAudienceAppRule(client, [MUTUALS])).resolves.toBeNull()
    await expect(fetchAudienceAppRule(client, [MUTUALS])).resolves.toBeNull()
    expect(asked[0]).toEqual({
      method: READ,
      params: `${new URLSearchParams({
        space: MUTUALS,
        repo: ALICE,
        collection: RULES,
        rkey: 'self',
      })}`,
      body: undefined,
    })
  })

  it('lose access by a rule written where there was none', async () => {
    const {client, asked} = clientAnswering({
      [READ]: [absent],
      [WRITE]: [written],
    })

    await expect(revokeAudienceApp(client, [MUTUALS], TWINKL)).resolves.toEqual(
      {
        $type: RULES,
        block: [TWINKL],
        createdAt: NOW,
      },
    )
    expect(asked.map(a => a.method)).toEqual([READ, WRITE])
    expect(asked[1].body).toEqual({
      space: MUTUALS,
      repo: ALICE,
      collection: RULES,
      rkey: 'self',
      record: {$type: RULES, block: [TWINKL], createdAt: NOW},
    })
  })

  it('lose access by a change to the version of the rule that was read', async () => {
    const rule = {
      $type: RULES,
      onlyAllowed: true,
      allow: [TWINKL],
      createdAt: THEN,
    }
    const {client, asked} = clientAnswering({
      [READ]: [{body: {cid: 'b1', value: rule}}],
      [WRITE]: [written],
    })

    await revokeAudienceApp(client, [MUTUALS], TWINKL)

    expect(asked[1].body).toMatchObject({
      swapRecord: 'b1',
      record: {
        $type: RULES,
        onlyAllowed: true,
        allow: [],
        block: [TWINKL],
        createdAt: NOW,
      },
    })
  })

  it('lose access in a rule that was changed elsewhere in between', async () => {
    const first = {$type: RULES, block: [MU], createdAt: THEN}
    const second = {$type: RULES, block: [MU, STREAM], createdAt: THEN}
    const changed = {
      status: 400,
      body: {error: 'InvalidSwap', message: 'moved'},
    }
    const {client, asked} = clientAnswering({
      [READ]: [
        {body: {cid: 'b1', value: first}},
        {body: {cid: 'b2', value: second}},
      ],
      [WRITE]: [changed, written],
    })

    await expect(revokeAudienceApp(client, [MUTUALS], TWINKL)).resolves.toEqual(
      {
        $type: RULES,
        block: [MU, STREAM, TWINKL],
        createdAt: NOW,
      },
    )
    expect(asked.map(a => a.method)).toEqual([READ, WRITE, READ, WRITE])
    expect(asked[3].body).toMatchObject({swapRecord: 'b2'})
  })

  it('keep access when the rule cannot be written', async () => {
    const changed = {
      status: 400,
      body: {error: 'InvalidSwap', message: 'moved'},
    }
    const twice = clientAnswering({
      [READ]: [{body: {cid: 'b1', value: {}}}, {body: {cid: 'b2', value: {}}}],
      [WRITE]: [changed, changed],
    })
    await expect(
      revokeAudienceApp(twice.client, [MUTUALS], TWINKL),
    ).rejects.toThrow('moved')
    expect(twice.asked).toHaveLength(4)

    const refused = clientAnswering({
      [READ]: [absent],
      [WRITE]: [{status: 500, body: {message: 'the host is away'}}],
    })
    await expect(
      revokeAudienceApp(refused.client, [MUTUALS], TWINKL),
    ).rejects.toThrow('the host is away')
    expect(refused.asked).toHaveLength(2)

    const unread = clientAnswering({
      [READ]: [{status: 500, body: {message: 'cannot read'}}],
    })
    await expect(
      revokeAudienceApp(unread.client, [MUTUALS], TWINKL),
    ).rejects.toThrow('cannot read')
    expect(unread.asked.map(a => a.method)).toEqual([READ])
  })
})

describe('the rule for apps of an account with two audiences', () => {
  const READ = 'com.atproto.space.getRecord'
  const WRITE = 'com.atproto.space.putRecord'
  const absent = {status: 400, body: {error: 'RecordNotFound'}}
  const written = {body: {uri: `${MUTUALS}/${ALICE}/${RULES}/self`, cid: 'b9'}}
  const held = (rule: unknown, cid = 'b1') => ({body: {cid, value: rule}})

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(NOW))
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it.each([
    [
      'the later one, however its time is written',
      '2027-01-02T03:04:05Z',
      '2027-01-02T03:04:05.500Z',
      'second',
    ],
    [
      'the later one across time zones',
      '2027-01-02T05:00:00+02:00',
      '2027-01-02T03:00:01Z',
      'second',
    ],
    [
      'the one whose date can be read',
      '2027-01-02T03:04:05Z',
      'never',
      'first',
    ],
    [
      'of two dated alike, the one in the space that sorts last',
      THEN,
      THEN,
      'second',
    ],
  ])('is %s', async (_name, first, second, wins) => {
    const rules = {
      first: {block: [MU], createdAt: first},
      second: {block: [STREAM], createdAt: second},
    }
    const {client} = clientAnswering({
      [READ]: [held(rules.first), held(rules.second)],
    })

    await expect(
      fetchAudienceAppRule(client, [CHOSEN, MUTUALS]),
    ).resolves.toEqual(rules[wins as 'first' | 'second'])
  })

  it('is the only one there is, and none when no space has one', async () => {
    const rule = {block: [MU], createdAt: 'never'}
    const {client} = clientAnswering({
      [READ]: [absent, held(rule), absent, absent],
    })

    await expect(
      fetchAudienceAppRule(client, [MUTUALS, CHOSEN]),
    ).resolves.toEqual(rule)
    await expect(
      fetchAudienceAppRule(client, [MUTUALS, CHOSEN]),
    ).resolves.toBeNull()
    await expect(fetchAudienceAppRule(client, [])).resolves.toBeNull()
  })

  it('is written to each space when an app is revoked, from the one in force', async () => {
    const older = {$type: RULES, block: [MU], createdAt: THEN}
    const {client, asked} = clientAnswering({
      [READ]: [held(older, 'b1'), absent],
      [WRITE]: [written, written],
    })
    const rule = {$type: RULES, block: [MU, TWINKL], createdAt: NOW}

    await expect(
      revokeAudienceApp(client, [MUTUALS, CHOSEN], TWINKL),
    ).resolves.toEqual(rule)
    expect(asked.map(a => a.method)).toEqual([READ, READ, WRITE, WRITE])
    expect(asked.slice(2).map(a => a.body)).toEqual([
      {
        space: MUTUALS,
        repo: ALICE,
        collection: RULES,
        rkey: 'self',
        record: rule,
        swapRecord: 'b1',
      },
      {
        space: CHOSEN,
        repo: ALICE,
        collection: RULES,
        rkey: 'self',
        record: rule,
      },
    ])
  })

  it('outlives the space it was kept in', async () => {
    const rule = {$type: RULES, block: [MU], createdAt: THEN}
    const {client, asked} = clientAnswering({
      [READ]: [held(rule), absent],
      [WRITE]: [written],
    })

    await keepAudienceAppRule(client, MUTUALS, [CHOSEN])

    expect(asked.map(a => a.method)).toEqual([READ, READ, WRITE])
    expect(asked[2].body).toEqual({
      space: CHOSEN,
      repo: ALICE,
      collection: RULES,
      rkey: 'self',
      record: rule,
    })
  })

  it('replaces an older rule in the space that stays', async () => {
    const newer = {block: [MU], createdAt: NOW}
    const older = {block: [STREAM], createdAt: THEN}
    const {client, asked} = clientAnswering({
      [READ]: [held(newer, 'b1'), held(older, 'b2')],
      [WRITE]: [written],
    })

    await keepAudienceAppRule(client, MUTUALS, [CHOSEN])

    expect(asked[2].body).toMatchObject({
      space: CHOSEN,
      swapRecord: 'b2',
      record: {$type: RULES, block: [MU], createdAt: NOW},
    })
  })

  it.each<[string, Answer[], string[]]>([
    [
      'the space that stays already has it',
      [
        {body: {cid: 'b1', value: {block: [MU], createdAt: THEN}}},
        {body: {cid: 'b2', value: {block: [MU], createdAt: THEN}}},
      ],
      [CHOSEN],
    ],
    [
      'the space that stays has the newer one',
      [
        {body: {cid: 'b1', value: {block: [MU], createdAt: THEN}}},
        {body: {cid: 'b2', value: {block: [], createdAt: NOW}}},
      ],
      [CHOSEN],
    ],
    ['there is no rule', [absent, absent], [CHOSEN]],
    ['no space stays', [], []],
  ])('writes nothing when %s', async (_name, reads, staying) => {
    const expected = reads.map(() => READ)
    const {client, asked} = clientAnswering({[READ]: reads})

    await keepAudienceAppRule(client, MUTUALS, staying)

    expect(asked.map(a => a.method)).toEqual(expected)
  })

  it('does not let the space go when the rule cannot be kept', async () => {
    const {client} = clientAnswering({
      [READ]: [held({block: [MU], createdAt: THEN}), absent],
      [WRITE]: [{status: 500, body: {message: 'the host is away'}}],
    })

    await expect(
      keepAudienceAppRule(client, MUTUALS, [CHOSEN]),
    ).rejects.toThrow('the host is away')
  })
})

describe('close friends', () => {
  const GET_CHOSEN = 'community.blacksky.audience.getCloseFriends'
  const LEAVE = 'community.blacksky.audience.leaveCloseFriends'
  const LEFT = 'community.blacksky.audience.listCloseFriendsLeft'
  const WRITE = 'com.atproto.space.putRecord'
  const DELETE = 'com.atproto.space.deleteRecord'
  const ENTRY = 'community.blacksky.audience.closeFriend'
  const BOB = 'did:plc:bob'
  const follow = `at://${ALICE}/app.bsky.graph.follow/3kfollow`
  const followedBy = `at://${BOB}/app.bsky.graph.follow/3kback`
  const bob = {did: BOB, handle: 'bob.test'}

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(NOW))
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('are listed among the caller’s mutuals a page at a time', async () => {
    const choice = {actor: bob, closeFriend: true, record: `${LISTS}/x`}
    const {client, asked} = clientAnswering({
      [GET_CHOSEN]: [
        {body: {count: 1, cursor: 'next', mutuals: [choice]}},
        {body: {mutuals: []}},
        {status: 400, body: {error: 'InvalidRequest', message: 'no'}},
        {status: 502},
      ],
    })

    await expect(fetchCloseFriends(client, {limit: 50})).resolves.toEqual({
      count: 1,
      cursor: 'next',
      mutuals: [choice],
    })
    await expect(
      fetchCloseFriends(client, {q: 'bo', limit: 50, cursor: 'next'}),
    ).resolves.toEqual({mutuals: []})
    expect(asked.map(a => a.params)).toEqual([
      'limit=50',
      'q=bo&limit=50&cursor=next',
    ])
    await expect(fetchCloseFriends(client, {limit: 50})).rejects.toThrow('no')
    await expect(fetchCloseFriends(client, {limit: 50})).rejects.toThrow(
      'HTTP 502',
    )
  })

  it('are chosen by a record that names the follow each way', async () => {
    const uri = `${LISTS}/${ALICE}/${ENTRY}/${BOB}`
    const {client, asked} = clientAnswering({
      [WRITE]: [{body: {uri, cid: 'b1'}}],
    })

    await expect(
      addCloseFriend(client, LISTS, {
        did: BOB,
        viewer: {following: follow, followedBy},
      }),
    ).resolves.toBe(uri)
    expect(asked).toEqual([
      {
        method: WRITE,
        params: '',
        body: {
          space: LISTS,
          repo: ALICE,
          collection: ENTRY,
          rkey: BOB,
          record: {
            $type: ENTRY,
            subject: BOB,
            follow,
            followedBy,
            createdAt: NOW,
          },
        },
      },
    ])
  })

  it.each([[{following: follow}], [{followedBy}], [undefined]])(
    'are only ever mutuals: %j',
    async viewer => {
      const {client, asked} = clientAnswering({})

      await expect(
        addCloseFriend(client, LISTS, {did: BOB, viewer}),
      ).rejects.toThrow('Only a mutual can be a close friend')
      expect(asked).toEqual([])
    },
  )

  it('stop being chosen when their record is deleted', async () => {
    const {client, asked} = clientAnswering({
      [DELETE]: [{}, {status: 500, body: {message: 'the host is away'}}],
    })

    await removeCloseFriend(client, LISTS, BOB)

    expect(asked).toEqual([
      {
        method: DELETE,
        params: '',
        body: {space: LISTS, repo: ALICE, collection: ENTRY, rkey: BOB},
      },
    ])
    await expect(removeCloseFriend(client, LISTS, BOB)).rejects.toThrow(
      'the host is away',
    )
  })

  it('can take themselves off, and undo that', async () => {
    const {client, asked} = clientAnswering({
      [LEAVE]: [
        {},
        {},
        {status: 400, body: {error: 'InvalidRequest'}},
        {status: 500},
      ],
    })

    await leaveCloseFriends(client, ALICE, true)
    await leaveCloseFriends(client, ALICE, false)

    expect(asked.map(a => a.body)).toEqual([
      {actor: ALICE, left: true},
      {actor: ALICE, left: false},
    ])
    await expect(leaveCloseFriends(client, ALICE, true)).rejects.toThrow(
      'InvalidRequest',
    )
    await expect(leaveCloseFriends(client, ALICE, true)).rejects.toThrow(
      'HTTP 500',
    )
  })

  it('see whose close friends they left a page at a time', async () => {
    const {client, asked} = clientAnswering({
      [LEFT]: [
        {body: {cursor: 'next', actors: [bob]}},
        {body: {actors: []}},
        {status: 400, body: {message: 'no'}},
        {status: 502},
      ],
    })

    await expect(fetchCloseFriendsLeft(client, {limit: 50})).resolves.toEqual({
      cursor: 'next',
      actors: [bob],
    })
    await expect(
      fetchCloseFriendsLeft(client, {limit: 50, cursor: 'next'}),
    ).resolves.toEqual({actors: []})
    expect(asked.map(a => a.params)).toEqual([
      'limit=50',
      'limit=50&cursor=next',
    ])
    await expect(fetchCloseFriendsLeft(client, {limit: 50})).rejects.toThrow(
      'no',
    )
    await expect(fetchCloseFriendsLeft(client, {limit: 50})).rejects.toThrow(
      'HTTP 502',
    )
  })
})

describe('reposting a post for an audience', () => {
  const mutualsPost =
    'at:space/did:plc:alice/community.blacksky.audience/mutuals/did:plc:alice/app.bsky.feed.post/3kabc'

  it('is off', () => {
    expect(audienceRepostOff({uri: mutualsPost})).toBe(true)
    expect(audienceRepostOff({uri: mutualsPost, viewer: {}})).toBe(true)
  })

  it('stays on for an earlier repost, so that it can be undone', () => {
    expect(
      audienceRepostOff({
        uri: mutualsPost,
        viewer: {
          repost: `at:space/did:plc:alice/community.blacksky.audience/mutuals/did:plc:bob/app.bsky.feed.repost/3kdef`,
        },
      }),
    ).toBe(false)
  })

  it('does not touch a public post or a post in another kind of space', () => {
    expect(
      audienceRepostOff({uri: 'at://did:plc:alice/app.bsky.feed.post/3kabc'}),
    ).toBe(false)
    expect(
      audienceRepostOff({
        uri: 'at:space/did:plc:acorn/community.blacksky.feed/home/did:plc:alice/app.bsky.feed.post/3kabc',
      }),
    ).toBe(false)
  })
})

describe('a limited view', () => {
  it('is what the appview marks as one', () => {
    expect(isLimitedView({viewer: {limitedView: true}})).toBe(true)
    expect(isLimitedView({viewer: {}})).toBe(false)
    expect(isLimitedView({})).toBe(false)
  })
})
