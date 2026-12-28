// The repo-wide stub of this module cannot encode a blob reference.
jest.unmock('multiformats/cid')

import {type Client, jsonToLex} from '@atproto/lex'
import {describe, expect, it, jest} from '@jest/globals'

import {
  LIKE_COLLECTION,
  POST_COLLECTION,
  REPOST_COLLECTION,
  spaceCreateRecord,
  spaceCreateSpace,
  spaceDeleteIfSpace,
  spaceDeleteRecord,
  spaceDeleteSpace,
  spaceGetRecord,
  spaceLike,
  spaceLikeIfSpace,
  SpaceMissingError,
  SpacePermissionError,
  spacePutRecord,
  spaceRepostIfSpace,
  spacesPermitted,
  spacesSupported,
  SpaceSwapError,
  spaceUnlike,
  spaceUnlikeIfSpace,
  SpaceUnsupportedError,
} from '#/lib/api/space-write'

const SPACE = 'at://did:plc:tenant/space/community.blacksky.feed/private'
const SUBJECT = {
  uri: `${SPACE}/did:plc:alice/app.bsky.feed.post/3kabc`,
  cid: 'bafyreisubject',
}

type Call = {
  path: string
  method?: string
  headers: Record<string, string>
  body: string
}
type MockResponse = {status?: number; body?: unknown}

function clientWith(
  response: MockResponse | MockResponse[] = {},
  signedIn = true,
) {
  const calls: Call[] = []
  const responses = Array.isArray(response) ? response : [response]
  let responseIndex = 0
  const client = {
    ...(signedIn ? {did: 'did:plc:me'} : {}),
    agent: {fetchHandler},
  } as unknown as Client
  function fetchHandler(path: string, init: RequestInit) {
    const current = responses[Math.min(responseIndex++, responses.length - 1)]
    const status = current.status ?? 200
    calls.push({
      path,
      method: init.method,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === 'string' ? init.body : '',
    })
    return Promise.resolve({
      ok: status < 400,
      status,
      json: () =>
        Promise.resolve(
          current.body ?? {uri: 'at://space/record', cid: 'bafyreinew'},
        ),
    } as unknown as Response)
  }
  return {client, calls}
}

const bodyOf = (call: Call): Record<string, unknown> =>
  JSON.parse(call.body) as Record<string, unknown>

describe('space writes', () => {
  it('encodes a blob reference in a record as a link', async () => {
    const {client, calls} = clientWith()
    const link = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'
    const image = jsonToLex({
      $type: 'blob',
      ref: {$link: link},
      mimeType: 'image/png',
      size: 10,
    })

    await spaceCreateRecord(client, SPACE, POST_COLLECTION, {
      $type: POST_COLLECTION,
      text: 'hello',
      embed: {$type: 'app.bsky.embed.images', images: [{image, alt: ''}]},
    })

    expect(calls[0].body).toContain(`"ref":{"$link":"${link}"}`)
  })

  it('posts to the account’s own pds without a proxy header', async () => {
    const {client, calls} = clientWith()
    await spaceCreateRecord(client, SPACE, POST_COLLECTION, {
      $type: POST_COLLECTION,
      text: 'hello',
    })

    expect(calls).toHaveLength(1)
    expect(calls[0].path).toBe('/xrpc/com.atproto.space.createRecord')
    // The write belongs to the PDS, not the appview. Proxying it would send
    // private content to the wrong service entirely.
    expect(calls[0].headers['atproto-proxy']).toBeUndefined()
    expect(bodyOf(calls[0])).toEqual({
      space: SPACE,
      repo: 'did:plc:me',
      collection: POST_COLLECTION,
      record: {$type: POST_COLLECTION, text: 'hello'},
      rkey: expect.any(String),
    })
  })

  it('uses an explicit stable rkey or generates a protocol key', async () => {
    const {client, calls} = clientWith()
    await spaceCreateRecord(client, SPACE, POST_COLLECTION, {}, '3kxyz')
    expect(bodyOf(calls[0]).rkey).toBe('3kxyz')

    await spaceCreateRecord(client, SPACE, POST_COLLECTION, {})
    expect(bodyOf(calls[1]).rkey).toEqual(expect.any(String))
  })

  it.each(['RecordAlreadyExists', 'RecordExists'])(
    'recovers a same-rkey retry from %s by authoritative readback',
    async error => {
      const record = {
        $type: POST_COLLECTION,
        text: 'hello',
        createdAt: '2026-08-26T12:00:00.000Z',
      }
      const original = {uri: 'at://space/original', cid: 'bafyreioriginal'}
      const {client, calls} = clientWith([
        {body: original},
        {status: 400, body: {error}},
        {body: {...original, value: record}},
      ])

      const first = await spaceCreateRecord(
        client,
        SPACE,
        POST_COLLECTION,
        {...record, createdAt: '2026-08-26T12:00:01.000Z'},
        '3mstablekey',
      )
      const retry = await spaceCreateRecord(
        client,
        SPACE,
        POST_COLLECTION,
        record,
        '3mstablekey',
      )

      expect(retry).toEqual(first)
      expect(bodyOf(calls[0]).rkey).toBe('3mstablekey')
      expect(bodyOf(calls[1]).rkey).toBe('3mstablekey')
      expect(calls[2].method).toBe('GET')
      const readback = new URL(calls[2].path, 'https://pds.example')
      expect(readback.pathname).toBe('/xrpc/com.atproto.space.getRecord')
      expect(Object.fromEntries(readback.searchParams)).toEqual({
        space: SPACE,
        repo: 'did:plc:me',
        collection: POST_COLLECTION,
        rkey: '3mstablekey',
      })
    },
  )

  it('writes a like into the permissioned repo, never the public one', async () => {
    const {client, calls} = clientWith()
    await spaceLike(client, SPACE, SUBJECT)

    // The one thing that must never happen: com.atproto.repo.createRecord with
    // a space-uri subject, which would publish that the private post exists.
    expect(calls[0].path).toBe('/xrpc/com.atproto.space.createRecord')
    expect(calls[0].path).not.toContain('com.atproto.repo')
    expect(bodyOf(calls[0])).toMatchObject({
      space: SPACE,
      collection: LIKE_COLLECTION,
      record: {$type: LIKE_COLLECTION, subject: SUBJECT},
    })
  })

  it('unlikes by the rkey of the like record', async () => {
    const {client, calls} = clientWith({body: {}})
    await spaceUnlike(
      client,
      SPACE,
      `${SPACE}/did:plc:me/${LIKE_COLLECTION}/3klike`,
    )

    expect(calls[0].path).toBe('/xrpc/com.atproto.space.deleteRecord')
    expect(bodyOf(calls[0])).toEqual({
      space: SPACE,
      repo: 'did:plc:me',
      collection: LIKE_COLLECTION,
      rkey: '3klike',
    })
  })

  it('deletes one of the caller’s own records', async () => {
    const {client, calls} = clientWith({body: {}})
    await spaceDeleteRecord(client, SPACE, POST_COLLECTION, '3kpost')
    expect(bodyOf(calls[0]).rkey).toBe('3kpost')
    expect(bodyOf(calls[0]).repo).toBe('did:plc:me')
  })

  it('fails before issuing a request when the client is signed out', async () => {
    const {client, calls} = clientWith({}, false)

    await expect(
      spaceCreateRecord(client, SPACE, POST_COLLECTION, {}),
    ).rejects.toThrow(/sign in/i)
    await expect(
      spaceDeleteRecord(client, SPACE, POST_COLLECTION, '3kpost'),
    ).rejects.toThrow(/sign in/i)
    expect(calls).toHaveLength(0)
  })

  it('reads a 404 as “this pds has no space support”', async () => {
    const {client} = clientWith({status: 404})
    // A PDS that never heard of the method answers 404 rather than an XRPC
    // error; that is how a foreign-PDS account is recognised so the UI can
    // offer migration instead of a generic failure.
    await expect(
      spaceCreateRecord(client, SPACE, POST_COLLECTION, {}),
    ).rejects.toBeInstanceOf(SpaceUnsupportedError)
  })

  it('surfaces the host’s own message on other failures', async () => {
    const {client} = clientWith({
      status: 429,
      body: {error: 'RateLimitExceeded', message: 'records quota exceeded'},
    })
    await expect(
      spaceCreateRecord(client, SPACE, POST_COLLECTION, {}),
    ).rejects.toThrow('records quota exceeded')
  })

  it('refuses a response that names no record', async () => {
    const {client} = clientWith({body: {cid: 'bafyreinew'}})
    await expect(
      spaceCreateRecord(client, SPACE, POST_COLLECTION, {}),
    ).rejects.toThrow(/no record reference/)
  })
})

describe('a record under a key that is known', () => {
  const RULES = 'community.blacksky.audience.apps'

  it('is read from the caller’s own repo in the space', async () => {
    const {client, calls} = clientWith({
      body: {uri: 'at://space/record', cid: 'bafyreiold', value: {block: []}},
    })

    await expect(spaceGetRecord(client, SPACE, RULES, 'self')).resolves.toEqual(
      {cid: 'bafyreiold', value: {block: []}},
    )
    expect(calls[0].method).toBe('GET')
    expect(calls[0].path).toBe(
      `/xrpc/com.atproto.space.getRecord?${new URLSearchParams({
        space: SPACE,
        repo: 'did:plc:me',
        collection: RULES,
        rkey: 'self',
      })}`,
    )
    expect(calls[0].headers).toEqual({})
  })

  it.each(['RecordNotFound', 'RepoNotFound'])(
    'is not there when the host says %s',
    async error => {
      const {client} = clientWith({status: 400, body: {error}})

      await expect(
        spaceGetRecord(client, SPACE, RULES, 'self'),
      ).resolves.toBeUndefined()
    },
  )

  it('is not taken as absent when the host fails another way', async () => {
    const {client} = clientWith({
      status: 400,
      body: {error: 'SpaceNotFound', message: 'no such space'},
    })

    await expect(spaceGetRecord(client, SPACE, RULES, 'self')).rejects.toThrow(
      'no such space',
    )
    const unsupported = clientWith({status: 404})
    await expect(
      spaceGetRecord(unsupported.client, SPACE, RULES, 'self'),
    ).rejects.toBeInstanceOf(SpaceUnsupportedError)
    const unnamed = clientWith({body: {value: {}}})
    await expect(
      spaceGetRecord(unnamed.client, SPACE, RULES, 'self'),
    ).rejects.toThrow(/no record reference/)
  })

  it('is written to the account’s own pds, with no version to replace when it is new', async () => {
    const {client, calls} = clientWith()

    await expect(
      spacePutRecord(client, SPACE, RULES, 'self', {block: ['a']}),
    ).resolves.toEqual({uri: 'at://space/record', cid: 'bafyreinew'})
    expect(calls[0].path).toBe('/xrpc/com.atproto.space.putRecord')
    expect(calls[0].headers).toEqual({'Content-Type': 'application/json'})
    expect(bodyOf(calls[0])).toEqual({
      space: SPACE,
      repo: 'did:plc:me',
      collection: RULES,
      rkey: 'self',
      record: {block: ['a']},
    })
  })

  it('replaces only the version that was read', async () => {
    const {client, calls} = clientWith()

    await spacePutRecord(client, SPACE, RULES, 'self', {}, 'bafyreiold')

    expect(bodyOf(calls[0]).swapRecord).toBe('bafyreiold')
  })

  it('tells a record that changed in between from any other refusal', async () => {
    const changed = clientWith({
      status: 400,
      body: {error: 'InvalidSwap', message: 'expected bafyreiother'},
    })
    await expect(
      spacePutRecord(changed.client, SPACE, RULES, 'self', {}, 'bafyreiold'),
    ).rejects.toBeInstanceOf(SpaceSwapError)

    const refused = clientWith({
      status: 403,
      body: {error: 'InsufficientScope', message: 'not granted'},
    })
    await expect(
      spacePutRecord(refused.client, SPACE, RULES, 'self', {}),
    ).rejects.toBeInstanceOf(SpacePermissionError)

    const unnamed = clientWith({body: {cid: 'bafyreinew'}})
    await expect(
      spacePutRecord(unnamed.client, SPACE, RULES, 'self', {}),
    ).rejects.toThrow(/no record reference/)
  })

  it('asks nothing while signed out', async () => {
    const {client, calls} = clientWith({}, false)

    await expect(spaceGetRecord(client, SPACE, RULES, 'self')).rejects.toThrow(
      /sign in/i,
    )
    await expect(
      spacePutRecord(client, SPACE, RULES, 'self', {}),
    ).rejects.toThrow(/sign in/i)
    expect(calls).toHaveLength(0)
  })
})

const PUBLIC_POST = 'at://did:plc:alice/app.bsky.feed.post/3kabc'
const PUBLIC_LIKE = 'at://did:plc:alice/app.bsky.feed.like/3klike'

describe('interaction routing', () => {
  it('likes a space post into its own space', async () => {
    const {client, calls} = clientWith()

    await spaceLikeIfSpace(client, SUBJECT.uri, SUBJECT.cid)

    // The leak this prevents: a like in the public repo whose subject is a
    // space URI announces that the private post exists.
    expect(calls[0].path).toBe('/xrpc/com.atproto.space.createRecord')
    expect(bodyOf(calls[0])).toMatchObject({
      space: SPACE,
      collection: LIKE_COLLECTION,
    })
  })

  it('unlikes and deletes within the space the record belongs to', async () => {
    const {client, calls} = clientWith({body: {}})

    await spaceUnlikeIfSpace(
      client,
      `${SPACE}/did:plc:alice/${LIKE_COLLECTION}/3klike`,
    )
    await spaceDeleteIfSpace(
      client,
      `${SPACE}/did:plc:alice/${POST_COLLECTION}/3kpost`,
    )

    expect(calls.map(bodyOf)).toEqual([
      {
        space: SPACE,
        repo: 'did:plc:me',
        collection: LIKE_COLLECTION,
        rkey: '3klike',
      },
      {
        space: SPACE,
        repo: 'did:plc:me',
        collection: POST_COLLECTION,
        rkey: '3kpost',
      },
    ])
  })

  it.each([
    ['like', (a: Client) => spaceLikeIfSpace(a, PUBLIC_POST, 'bafy')],
    ['unlike', (a: Client) => spaceUnlikeIfSpace(a, PUBLIC_LIKE)],
    ['delete', (a: Client) => spaceDeleteIfSpace(a, PUBLIC_POST)],
  ])('leaves a public %s to the public repo', (_name, run) => {
    const {client, calls} = clientWith()

    // null means "not mine" — the caller falls back to the ordinary client call.
    expect(run(client)).toBeNull()
    expect(calls).toHaveLength(0)
  })
})

const AUDIENCE = 'at:space/did:plc:me/community.blacksky.audience/mutuals'
const AUDIENCE_POST = `${AUDIENCE}/did:plc:alice/app.bsky.feed.post/3kabc`
const MANAGING_APP = 'did:web:app.test#aud'

describe("a space of the caller's own", () => {
  it("is made on the account's own pds", async () => {
    const {client, calls} = clientWith({body: {uri: AUDIENCE}})

    await spaceCreateSpace(
      client,
      'community.blacksky.audience',
      'mutuals',
      MANAGING_APP,
    )

    expect(calls).toHaveLength(1)
    expect(calls[0].path).toBe('/xrpc/com.atproto.space.createSpace')
    expect(bodyOf(calls[0])).toEqual({
      spaceType: 'community.blacksky.audience',
      skey: 'mutuals',
      policy: {
        $type: 'com.atproto.managedspace.policy',
        managingApp: MANAGING_APP,
      },
    })
  })

  it('is left as it is when it is already there', async () => {
    const {client} = clientWith({
      status: 400,
      body: {error: 'SpaceAlreadyExists'},
    })

    await expect(
      spaceCreateSpace(
        client,
        'community.blacksky.audience',
        'mutuals',
        MANAGING_APP,
      ),
    ).resolves.toBeUndefined()
  })

  it.each<[string, MockResponse]>([
    ['does not know the method', {status: 501, body: {}}],
    [
      'names the method as not implemented',
      {status: 400, body: {error: 'MethodNotImplemented'}},
    ],
    ['has no such route', {status: 404, body: {}}],
  ])('cannot be made on a host that %s', async (_name, response) => {
    const {client} = clientWith(response)

    await expect(
      spaceCreateSpace(
        client,
        'community.blacksky.audience',
        'mutuals',
        MANAGING_APP,
      ),
    ).rejects.toBeInstanceOf(SpaceUnsupportedError)
  })

  it('surfaces any other refusal to make it', async () => {
    const {client} = clientWith({
      status: 400,
      body: {error: 'InvalidRequest', message: 'managingApp is required'},
    })

    await expect(
      spaceCreateSpace(
        client,
        'community.blacksky.audience',
        'mutuals',
        MANAGING_APP,
      ),
    ).rejects.toThrow('managingApp is required')
  })

  it('is deleted by its address, and a missing one counts as deleted', async () => {
    const {client, calls} = clientWith([
      {body: {}},
      {status: 400, body: {error: 'SpaceNotFound'}},
    ])

    await spaceDeleteSpace(client, AUDIENCE)
    await expect(spaceDeleteSpace(client, AUDIENCE)).resolves.toBeUndefined()

    expect(calls.map(c => c.path)).toEqual([
      '/xrpc/com.atproto.space.deleteSpace',
      '/xrpc/com.atproto.space.deleteSpace',
    ])
    expect(bodyOf(calls[0])).toEqual({space: AUDIENCE})
  })

  it('surfaces a refusal to delete it', async () => {
    const {client} = clientWith({
      status: 400,
      body: {error: 'InvalidRequest', message: 'not the owner'},
    })

    await expect(spaceDeleteSpace(client, AUDIENCE)).rejects.toThrow(
      'not the owner',
    )
  })
})

describe('a sign-in without the permission for spaces', () => {
  it("is told apart from any other refusal, with the host's own message", async () => {
    const {client} = clientWith({
      status: 403,
      body: {error: 'InsufficientScope', message: 'Missing required scope'},
    })

    const refused = spaceCreateRecord(client, AUDIENCE, POST_COLLECTION, {})

    await expect(refused).rejects.toBeInstanceOf(SpacePermissionError)
    await expect(refused).rejects.toThrow('Missing required scope')
  })

  it.each<[string, MockResponse]>([
    ['another 403', {status: 403, body: {error: 'Forbidden', message: 'no'}}],
    [
      'the same error name on another status',
      {status: 400, body: {error: 'InsufficientScope', message: 'no'}},
    ],
  ])('is not read into %s', async (_name, response) => {
    const {client} = clientWith(response)

    const refused = spaceCreateRecord(client, AUDIENCE, POST_COLLECTION, {})

    await expect(refused).rejects.toThrow('no')
    await expect(refused).rejects.not.toBeInstanceOf(SpacePermissionError)
  })
})

describe('a write into a space the PDS no longer has', () => {
  it.each(['SpaceNotFound', 'SpaceDeleted'])(
    "is told apart from any other refusal, with the PDS's own message (%s)",
    async error => {
      const {client} = clientWith({
        status: 400,
        body: {error, message: 'belongs to a deleted space'},
      })

      const refused = spaceCreateRecord(client, AUDIENCE, POST_COLLECTION, {})

      await expect(refused).rejects.toBeInstanceOf(SpaceMissingError)
      await expect(refused).rejects.toThrow('belongs to a deleted space')
    },
  )

  it('is not read into another refusal', async () => {
    const {client} = clientWith({
      status: 400,
      body: {error: 'InvalidRequest', message: 'not the owner'},
    })

    const refused = spaceCreateRecord(client, AUDIENCE, POST_COLLECTION, {})

    await expect(refused).rejects.toThrow('not the owner')
    await expect(refused).rejects.not.toBeInstanceOf(SpaceMissingError)
  })
})

describe('a repost of a space post', () => {
  it('is written beside the post, in the form its address came in', async () => {
    const {client, calls} = clientWith()

    await spaceRepostIfSpace(client, AUDIENCE_POST, 'bafyreisubject')

    expect(calls).toHaveLength(1)
    expect(calls[0].path).toBe('/xrpc/com.atproto.space.createRecord')
    expect(bodyOf(calls[0])).toMatchObject({
      space: AUDIENCE,
      collection: REPOST_COLLECTION,
      record: {
        $type: REPOST_COLLECTION,
        subject: {uri: AUDIENCE_POST, cid: 'bafyreisubject'},
      },
    })
  })

  it('is undone in the same space', async () => {
    const {client, calls} = clientWith({body: {}})

    await spaceDeleteIfSpace(
      client,
      `${AUDIENCE}/did:plc:me/${REPOST_COLLECTION}/3krepost`,
    )

    expect(calls.map(bodyOf)).toEqual([
      {
        space: AUDIENCE,
        repo: 'did:plc:me',
        collection: REPOST_COLLECTION,
        rkey: '3krepost',
      },
    ])
  })

  it('leaves a public repost to the public repo', () => {
    const {client, calls} = clientWith()

    expect(spaceRepostIfSpace(client, PUBLIC_POST, 'bafy')).toBeNull()
    expect(calls).toHaveLength(0)
  })
})

describe('whether a pds serves spaces', () => {
  const methods = (...values: string[]) => ({
    methods: values.map(value => ({value})),
  })

  it('takes a pds that describes itself at its word, and asks nothing more', async () => {
    const {client, calls} = clientWith({
      body: methods(
        'com.atproto.space.createSpace',
        'com.atproto.space.createRecord',
      ),
    })

    await expect(spacesSupported(client)).resolves.toBe(true)
    expect(calls.map(call => call.path)).toEqual([
      '/xrpc/community.lexicon.service.describe?',
    ])
    expect(calls[0].method).toBe('GET')
  })

  it.each([
    ['com.atproto.repo.createRecord'],
    // Records with no way to make the space they go in.
    ['com.atproto.space.createRecord', 'com.atproto.space.getRecord'],
    // Only the name the method had before it was renamed.
    ['com.atproto.space.createRecord', 'com.atproto.simplespace.createSpace'],
  ])(
    'is no for a pds that describes itself without what a first post needs: %s',
    async (...served) => {
      const {client, calls} = clientWith({body: methods(...served)})

      await expect(spacesSupported(client)).resolves.toBe(false)
      expect(calls).toHaveLength(1)
    },
  )

  it.each([
    [{status: 400, body: {error: 'InvalidRequest'}}, true],
    [{status: 401, body: {error: 'AuthenticationRequired'}}, true],
    [{status: 405, body: {}}, true],
    [{status: 404, body: {}}, false],
    [{status: 404, body: {error: 'NotFound'}}, false],
    [{status: 501, body: {error: 'MethodNotImplemented'}}, false],
    [{status: 400, body: {error: 'MethodNotImplemented'}}, false],
  ])(
    'asks a pds that does not describe itself for the method that makes a space: %j is %s',
    async (answer, supported) => {
      const {client, calls} = clientWith([
        {status: 501, body: {error: 'MethodNotImplemented'}},
        answer,
      ])

      await expect(spacesSupported(client)).resolves.toBe(supported)
      // A read of a method that only writes can make nothing.
      expect(calls[1]).toMatchObject({
        path: '/xrpc/com.atproto.space.createSpace?',
        method: 'GET',
        body: '',
      })
    },
  )

  it.each([429, 500, 503])(
    'does not take a busy or failing pds for one that serves spaces: %s',
    async status => {
      const {client} = clientWith([
        {status: 501, body: {error: 'MethodNotImplemented'}},
        {status, body: {error: 'UpstreamFailure'}},
      ])

      await expect(spacesSupported(client)).rejects.toThrow(`HTTP ${status}`)
    },
  )

  it('asks for the method when the description lists none', async () => {
    const {client, calls} = clientWith([
      {body: {roles: ['pds']}},
      {status: 400, body: {error: 'InvalidRequest'}},
    ])

    await expect(spacesSupported(client)).resolves.toBe(true)
    expect(calls).toHaveLength(2)
  })
})

describe('whether a sign-in was granted the account’s spaces of a type', () => {
  const AUDIENCE = 'community.blacksky.audience'

  it('is asked by listing the account’s own spaces of that type', async () => {
    const {client, calls} = clientWith({body: {spaces: []}})

    await expect(spacesPermitted(client, AUDIENCE)).resolves.toBe(true)

    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('GET')
    const [path, query] = calls[0].path.split('?')
    expect(path).toBe('/xrpc/com.atproto.space.listSpaces')
    expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
      spaceType: AUDIENCE,
      spaceDid: 'did:plc:me',
      limit: '1',
    })
  })

  it.each(['ScopeMissingError', 'InsufficientScope'])(
    'is no when the pds refuses for the missing permission: %s',
    async error => {
      const {client} = clientWith({status: 403, body: {error}})

      await expect(spacesPermitted(client, AUDIENCE)).resolves.toBe(false)
    },
  )

  it.each([
    {status: 400, body: {error: 'InvalidRequest'}},
    {status: 401, body: {error: 'ExpiredToken'}},
    {status: 403, body: {error: 'AccountTakedown'}},
    {status: 404, body: {}},
    {status: 501, body: {error: 'MethodNotImplemented'}},
  ])('leaves any other refusal to the write itself: %j', async answer => {
    const {client} = clientWith(answer)

    await expect(spacesPermitted(client, AUDIENCE)).resolves.toBe(true)
  })

  it.each([429, 500, 502, 503])(
    'is not known when the pds could not answer: %s',
    async status => {
      const {client} = clientWith({status, body: {}})

      await expect(spacesPermitted(client, AUDIENCE)).rejects.toThrow(
        `HTTP ${status}`,
      )
    },
  )

  it('is not asked while nobody is signed in', async () => {
    const {client, calls} = clientWith({}, false)

    await expect(spacesPermitted(client, AUDIENCE)).rejects.toThrow(
      'Sign in before writing to a private space',
    )
    expect(calls).toHaveLength(0)
  })
})

describe('a write the sign-in was not granted', () => {
  it.each(['ScopeMissingError', 'InsufficientScope'])(
    'is told apart by either name a pds gives it: %s',
    async error => {
      const {client} = clientWith({status: 403, body: {error}})

      await expect(
        spaceCreateRecord(client, SPACE, POST_COLLECTION, {}),
      ).rejects.toBeInstanceOf(SpacePermissionError)
    },
  )
})

describe('a pds that does not serve a space method', () => {
  it.each([
    {status: 404, body: {}},
    {status: 501, body: {error: 'MethodNotImplemented'}},
    {status: 400, body: {error: 'MethodNotImplemented'}},
  ])('is told apart the same way for every call: %j', async answer => {
    await expect(
      spaceCreateRecord(clientWith(answer).client, SPACE, POST_COLLECTION, {}),
    ).rejects.toBeInstanceOf(SpaceUnsupportedError)
    await expect(
      spaceCreateSpace(
        clientWith(answer).client,
        'type',
        'key',
        'did:web:app.test#audience',
      ),
    ).rejects.toBeInstanceOf(SpaceUnsupportedError)
    await expect(
      spaceDeleteSpace(clientWith(answer).client, SPACE),
    ).rejects.toBeInstanceOf(SpaceUnsupportedError)
  })
})
