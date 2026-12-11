// The repo-wide stub of this module rejects every CID the client validates.
jest.unmock('multiformats/cid')

import {type DidString} from '@atproto/syntax'
import {describe, expect, it, jest} from '@jest/globals'

import {communityXrpc} from '#/lib/api/community'
import {admitFeedPost, fetchFeedPermissions} from '#/lib/api/community-feed'
import {spaceCreateRecord, SpaceUnsupportedError} from '#/lib/api/space-write'
import {uploadBlob} from '#/lib/api/upload-blob.web'
import {HOME_PROXY_HEADER, VIDEO_SERVICE_DID} from '#/lib/constants'
import {
  getServiceAuthToken,
  getVideoUploadLimits,
} from '#/lib/media/video/upload.shared'
import {
  type BffFetch,
  createBffSessionHandle,
  rewriteXrpcPathToBffUrl,
} from '#/state/session/bff-transport'
import {app, chat, com} from '#/lexicons'
import {buildAppviewClient, buildChatClient, buildPdsClient} from '../clients'
import {buildOAuthAgent, buildOAuthBundle} from '../oauth-agent'
import {disposeBundle} from '../session-core'

const ALICE_DID = 'did:plc:aliceaaaaaaaaaaaaaaaaaaa' as DidString
const BOB_DID = 'did:plc:bobaaaaaaaaaaaaaaaaaaaaa' as DidString
const BFF_ORIGIN = 'https://blacksky.community'
const REAL_PDS_URL = 'https://blacksky.app'
const VALID_CID = 'bafyreiacsg6vsw7ppwbnowzsdgstulhrwftirtcnvkcbnfgvhwjrnzfmsu'

type CapturedRequest = {
  url: string
  method: string
  headers: Headers
  credentials: RequestCredentials | undefined
  body: RequestInit['body']
}

function makeMockFetch(
  responder: (req: CapturedRequest) => Response | Promise<Response>,
) {
  const calls: CapturedRequest[] = []
  const mockFetch: BffFetch = async (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    const captured: CapturedRequest = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: new Headers(init?.headers),
      credentials: init?.credentials,
      body: init?.body,
    }
    calls.push(captured)
    return await responder(captured)
  }
  return {mockFetch, calls}
}

function jsonResp(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      ...extraHeaders,
    },
  })
}

describe('BffSessionHandle — all client agent invocation shapes', () => {
  it('routes appviewClient reads through /bff/xrpc/* with proxy, labelers, analytics headers, repeated query params, and X-BFF-Did', async () => {
    const {mockFetch, calls} = makeMockFetch(() =>
      jsonResp({profiles: []}, 200, {
        'atproto-content-labelers': 'did:plc:labeleraaaaaaaaaaaaaaaaa',
      }),
    )

    const handle = createBffSessionHandle({
      did: ALICE_DID,
      auth: {mode: 'cookie'},
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    const appviewClient = buildAppviewClient(buildOAuthAgent(handle))

    await appviewClient.call(app.bsky.actor.getProfiles, {
      actors: [ALICE_DID, BOB_DID],
    })

    expect(calls).toHaveLength(1)
    const req = calls[0]
    const parsed = new URL(req.url)
    expect(parsed.origin).toBe(BFF_ORIGIN)
    expect(parsed.pathname).toBe('/bff/xrpc/app.bsky.actor.getProfiles')
    expect(parsed.searchParams.getAll('actors')).toEqual([ALICE_DID, BOB_DID])
    expect(req.credentials).toBe('include')
    expect(req.headers.get('x-bff-did')).toBe(ALICE_DID)
    expect(req.headers.get('authorization')).toBeNull()
    expect(req.headers.get('atproto-proxy')).toBeTruthy()
    expect(req.headers.get('atproto-proxy')).not.toContain(
      'current-appview.invalid',
    )
    expect(req.headers.get('x-atproto-device-id')).toBeTruthy()
    expect(req.headers.get('x-atproto-session-id')).toBeTruthy()
  })

  it('strips atproto-proxy on PDS-local methods (getPreferences/putPreferences) while preserving X-BFF-Did and BFF auth', async () => {
    const {mockFetch, calls} = makeMockFetch(() => jsonResp({preferences: []}))

    const handle = createBffSessionHandle({
      did: ALICE_DID,
      auth: {mode: 'cookie'},
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    const appviewClient = buildAppviewClient(buildOAuthAgent(handle))

    await appviewClient.call(app.bsky.actor.getPreferences, {})

    expect(calls).toHaveLength(1)
    expect(new URL(calls[0].url).pathname).toBe(
      '/bff/xrpc/app.bsky.actor.getPreferences',
    )
    expect(calls[0].headers.get('atproto-proxy')).toBeNull()
    expect(calls[0].headers.get('x-bff-did')).toBe(ALICE_DID)
    expect(calls[0].credentials).toBe('include')
  })

  it('routes chatClient calls with chat atproto-proxy and native Bearer token isolation', async () => {
    const {mockFetch, calls} = makeMockFetch(() => jsonResp({logs: []}))

    const handle = createBffSessionHandle({
      did: ALICE_DID,
      auth: {
        mode: 'bearer',
        getToken: () => Promise.resolve('native-opaque-token-alice'),
      },
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    const chatClient = buildChatClient(buildOAuthAgent(handle))

    await chatClient.call(chat.bsky.convo.getLog, {})

    expect(calls).toHaveLength(1)
    const req = calls[0]
    expect(new URL(req.url).pathname).toBe('/bff/xrpc/chat.bsky.convo.getLog')
    expect(req.headers.get('authorization')).toBe(
      'Bearer native-opaque-token-alice',
    )
    expect(req.headers.get('x-bff-did')).toBe(ALICE_DID)
    expect(req.credentials).toBeUndefined()
    expect(req.headers.get('atproto-proxy')).toContain('#bsky_chat')
  })

  it('uploads binary JPEG blobs via uploadBlob preserving Content-Type (non-JSON) and exact bytes', async () => {
    const imageBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
    const {mockFetch, calls} = makeMockFetch(() =>
      jsonResp({
        blob: {
          $type: 'blob',
          ref: {
            $link:
              'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku',
          },
          mimeType: 'image/jpeg',
          size: imageBytes.byteLength,
        },
      }),
    )

    const handle = createBffSessionHandle({
      did: ALICE_DID,
      auth: {mode: 'cookie'},
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    const pdsClient = buildPdsClient(buildOAuthAgent(handle))

    const result = await uploadBlob(
      pdsClient,
      new Blob([imageBytes], {type: 'image/jpeg'}),
      'image/jpeg',
    )

    expect(result.blob.mimeType).toBe('image/jpeg')
    expect('size' in result.blob ? result.blob.size : undefined).toBe(
      imageBytes.byteLength,
    )
    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('POST')
    expect(new URL(calls[0].url).pathname).toBe(
      '/bff/xrpc/com.atproto.repo.uploadBlob',
    )
    expect(calls[0].headers.get('content-type')).toBe('image/jpeg')
    expect(calls[0].headers.get('atproto-proxy')).toBeNull()
    expect(calls[0].headers.get('x-bff-did')).toBe(ALICE_DID)
    expect(calls[0].credentials).toBe('include')
  })

  it('supports video upload getServiceAuth using the REAL PDS dispatchUrl (never BFF origin)', async () => {
    const {mockFetch, calls} = makeMockFetch(req => {
      const parsed = new URL(req.url)
      if (parsed.pathname === '/bff/xrpc/com.atproto.server.getServiceAuth') {
        const aud = parsed.searchParams.get('aud')
        const lxm = parsed.searchParams.get('lxm')
        const exp = parsed.searchParams.get('exp')
        return jsonResp({token: `svc-jwt:${aud}:${lxm}:${exp ?? ''}`})
      }
      return jsonResp({canUpload: true})
    })

    const handle = createBffSessionHandle({
      did: ALICE_DID,
      auth: {mode: 'cookie'},
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    const pdsClient = buildPdsClient(buildOAuthAgent(handle))

    // 1. Video uploadBlob service-auth derives aud from REAL_PDS_URL, not BFF_ORIGIN.
    const uploadToken = await getServiceAuthToken({
      client: pdsClient,
      dispatchUrl: REAL_PDS_URL,
      lxm: 'com.atproto.repo.uploadBlob',
      exp: 1900000000.9,
    })
    expect(uploadToken).toBe(
      'svc-jwt:did:web:blacksky.app:com.atproto.repo.uploadBlob:1900000000',
    )

    // 2. getUploadLimits mints a token for VIDEO_SERVICE_DID via BFF.
    const originalFetch = globalThis.fetch
    globalThis.fetch = jest
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResp({canUpload: true}))
    try {
      await getVideoUploadLimits(pdsClient, {
        _: (m: unknown) => String(m),
      } as never)
    } finally {
      globalThis.fetch = originalFetch
    }

    const svcCalls = calls.filter(
      c =>
        new URL(c.url).pathname ===
        '/bff/xrpc/com.atproto.server.getServiceAuth',
    )
    expect(svcCalls).toHaveLength(2)
    expect(new URL(svcCalls[1].url).searchParams.get('aud')).toBe(
      VIDEO_SERVICE_DID,
    )
  })

  it('strips caller-attached Authorization header on web and replaces it with BFF Bearer on native (community-feed.ts)', async () => {
    const feedUri = `at://${ALICE_DID}/app.bsky.feed.generator/blacksky-only`
    const feedServiceDid = 'did:web:feeds.blacksky.community'

    // Web: must strip caller `Authorization: Bearer <service-auth-jwt>` so BFF authenticates via cookie.
    const web = makeMockFetch(req => {
      const parsed = new URL(req.url)
      const path = parsed.pathname
      if (path.endsWith('com.atproto.repo.getRecord')) {
        if (
          parsed.searchParams.get('collection') === 'app.bsky.feed.generator'
        ) {
          return jsonResp({
            uri: feedUri,
            cid: VALID_CID,
            value: {
              $type: 'app.bsky.feed.generator',
              did: feedServiceDid,
              displayName: 'Blacksky Only',
            },
          })
        }
        return jsonResp({
          uri: feedUri,
          cid: VALID_CID,
          value: {
            $type: 'community.blacksky.feed.config',
            contentType: 'communityRecord',
            visibility: 'gated',
            group: 'group-1',
            createdAt: '2026-01-01T00:00:00Z',
          },
        })
      }
      if (path.endsWith('app.bsky.feed.getFeedGenerator')) {
        return jsonResp({
          view: {
            did: feedServiceDid,
            displayName: 'Blacksky Only',
          },
        })
      }
      if (path.endsWith('com.atproto.server.getServiceAuth')) {
        return jsonResp({token: 'caller-service-auth-jwt'})
      }
      if (path.endsWith('community.blacksky.feed.checkPermissions')) {
        return jsonResp({permissions: ['canPost', 'canView']})
      }
      return jsonResp({})
    })

    const webHandle = createBffSessionHandle({
      did: ALICE_DID,
      auth: {mode: 'cookie'},
      bffOrigin: BFF_ORIGIN,
      fetch: web.mockFetch,
    })
    const webClient = buildAppviewClient(buildOAuthAgent(webHandle))

    const perms = await fetchFeedPermissions(webClient, feedUri)
    expect(perms).toEqual(['canPost', 'canView'])

    const checkPermReq = web.calls.find(c =>
      new URL(c.url).pathname.endsWith(
        'community.blacksky.feed.checkPermissions',
      ),
    )
    expect(checkPermReq).toBeDefined()
    expect(checkPermReq!.headers.get('authorization')).toBeNull()
    expect(checkPermReq!.headers.get('atproto-proxy')).toBe(
      `${feedServiceDid}#bsky_fg`,
    )
    expect(checkPermReq!.credentials).toBe('include')

    // Native: admitFeedPost must replace caller service-auth Bearer with native BFF Bearer token.
    const native = makeMockFetch(req => {
      if (
        new URL(req.url).pathname.endsWith('com.atproto.server.getServiceAuth')
      ) {
        return jsonResp({token: 'caller-service-auth-jwt'})
      }
      return jsonResp({})
    })
    const nativeHandle = createBffSessionHandle({
      did: ALICE_DID,
      auth: {
        mode: 'bearer',
        getToken: () => Promise.resolve('native-bff-session-token'),
      },
      bffOrigin: BFF_ORIGIN,
      fetch: native.mockFetch,
    })
    const nativeClient = buildAppviewClient(buildOAuthAgent(nativeHandle))

    await admitFeedPost(
      nativeClient,
      {
        feed: feedUri,
        name: 'Blacksky Only',
        serviceDid: feedServiceDid,
        config: {
          $type: 'community.blacksky.feed.config',
          contentType: 'communityRecord',
          visibility: 'gated',
          group: 'group-1',
          createdAt: '2026-01-01T00:00:00Z',
        },
      },
      `at://${ALICE_DID}/app.bsky.feed.post/3k2`,
      'bafyrei456',
    )

    const admitReq = native.calls.find(c =>
      new URL(c.url).pathname.endsWith('community.blacksky.feed.admitPost'),
    )
    expect(admitReq).toBeDefined()
    expect(admitReq!.headers.get('authorization')).toBe(
      'Bearer native-bff-session-token',
    )
    expect(admitReq!.headers.get('atproto-proxy')).toBe(
      `${feedServiceDid}#bsky_fg`,
    )
  })

  it('supports raw client.agent.fetchHandler for communityXrpc (with proxy) and space-write (no proxy + 404 SpaceUnsupportedError)', async () => {
    const {mockFetch, calls} = makeMockFetch(req => {
      const path = new URL(req.url).pathname
      if (path.endsWith('com.atproto.space.createRecord')) {
        return jsonResp({error: 'NotFound'}, 404)
      }
      return jsonResp({feed: []})
    })

    const handle = createBffSessionHandle({
      did: ALICE_DID,
      auth: {mode: 'cookie'},
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    const appviewClient = buildAppviewClient(buildOAuthAgent(handle))
    const pdsClient = buildPdsClient(buildOAuthAgent(handle))

    await communityXrpc(appviewClient, 'community.blacksky.feed.getSpaceFeed', {
      params: {feed: 'at://did:plc:x/app.bsky.feed.generator/priv'},
    })
    expect(calls[0].headers.get('atproto-proxy')).toBe(HOME_PROXY_HEADER)
    expect(calls[0].headers.get('x-bff-did')).toBe(ALICE_DID)

    await expect(
      spaceCreateRecord(
        pdsClient,
        'space://blacksky.app/g1',
        'app.bsky.feed.post',
        {
          $type: 'app.bsky.feed.post',
          text: 'private post',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ),
    ).rejects.toBeInstanceOf(SpaceUnsupportedError)

    const spaceReq = calls[1]
    expect(new URL(spaceReq.url).pathname).toBe(
      '/bff/xrpc/com.atproto.space.createRecord',
    )
    expect(spaceReq.headers.get('atproto-proxy')).toBeNull()
    expect(spaceReq.headers.get('x-bff-did')).toBe(ALICE_DID)
  })

  it('preserves pdsClient writes (com.atproto.repo.createRecord) without atproto-proxy', async () => {
    const {mockFetch, calls} = makeMockFetch(() =>
      jsonResp({
        uri: `at://${ALICE_DID}/app.bsky.feed.post/3k1`,
        cid: VALID_CID,
      }),
    )
    const handle = createBffSessionHandle({
      did: ALICE_DID,
      auth: {mode: 'cookie'},
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    const pdsClient = buildPdsClient(buildOAuthAgent(handle))

    await pdsClient.call(com.atproto.repo.createRecord, {
      repo: ALICE_DID,
      collection: 'app.bsky.feed.post',
      record: {
        $type: 'app.bsky.feed.post',
        text: 'hello through BFF',
        createdAt: '2026-01-01T00:00:00Z',
      },
    })

    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('POST')
    expect(new URL(calls[0].url).pathname).toBe(
      '/bff/xrpc/com.atproto.repo.createRecord',
    )
    expect(calls[0].headers.get('atproto-proxy')).toBeNull()
    expect(calls[0].headers.get('content-type')).toBe('application/json')
  })

  it('fails closed on non-XRPC, foreign query-smuggled, and traversal URLs in rewriteXrpcPathToBffUrl', async () => {
    expect(
      rewriteXrpcPathToBffUrl(
        'https://blacksky.app/xrpc/com.atproto.server.getSession?foo=1&foo=2',
        BFF_ORIGIN,
      ),
    ).toBe(`${BFF_ORIGIN}/bff/xrpc/com.atproto.server.getSession?foo=1&foo=2`)

    expect(() =>
      rewriteXrpcPathToBffUrl(
        'https://evil.example/steal?next=/xrpc/com.atproto.server.getSession',
        BFF_ORIGIN,
      ),
    ).toThrow(/Refusing to route non-XRPC/)

    expect(() =>
      rewriteXrpcPathToBffUrl('/xrpc/../auth/logout', BFF_ORIGIN),
    ).toThrow(/Refusing to route non-XRPC/)

    expect(() =>
      rewriteXrpcPathToBffUrl('/bff/auth/logout', BFF_ORIGIN),
    ).toThrow(/Refusing to route non-XRPC/)

    expect(() =>
      rewriteXrpcPathToBffUrl('/xrpc/%2e%2e/auth/logout', BFF_ORIGIN),
    ).toThrow(/Refusing to route non-XRPC/)

    expect(() => rewriteXrpcPathToBffUrl('/xrpc/', BFF_ORIGIN)).toThrow(
      /Refusing to route non-XRPC/,
    )

    expect(() =>
      rewriteXrpcPathToBffUrl(
        '/xrpc/com.atproto.server.getSession/extra',
        BFF_ORIGIN,
      ),
    ).toThrow(/Refusing to route non-XRPC/)

    const {mockFetch, calls} = makeMockFetch(() => jsonResp({}))
    const handle = createBffSessionHandle({
      did: ALICE_DID,
      auth: {
        mode: 'bearer',
        getToken: () => Promise.resolve('secret-native-token'),
      },
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })

    await expect(
      handle.fetchHandler(
        'https://evil.example/steal?next=/xrpc/com.atproto.server.getSession',
      ),
    ).rejects.toThrow(/Refusing to route non-XRPC/)
    expect(calls).toHaveLength(0)
  })

  it('disables further requests after disposeBundle triggers the BFF kill switch', async () => {
    const {mockFetch, calls} = makeMockFetch(() =>
      jsonResp({did: ALICE_DID, handle: 'alice.blacksky.app', active: true}),
    )
    const handle = createBffSessionHandle({
      did: ALICE_DID,
      auth: {mode: 'cookie'},
      bffOrigin: BFF_ORIGIN,
      fetch: mockFetch,
    })
    const bundle = buildOAuthBundle(handle, REAL_PDS_URL)

    await bundle.pdsClient.call(com.atproto.server.getSession, {})
    expect(calls).toHaveLength(1)

    disposeBundle(bundle)
    expect(bundle.session.destroyed).toBe(true)

    await expect(
      bundle.pdsClient.call(com.atproto.server.getSession, {}),
    ).rejects.toThrow(/session disposed|Unable to fulfill XRPC request/)
    expect(calls).toHaveLength(1)
  })
})
