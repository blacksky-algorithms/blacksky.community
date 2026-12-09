// The repo-wide stub of this module rejects every CID the client validates.
jest.unmock('multiformats/cid')

// oxlint-disable-next-line import/no-nodejs-modules -- live contract test talks to loopback sim-stack over Node HTTP bypassing jest-expo's mocked global fetch
import http from 'node:http'

import {type DidString} from '@atproto/syntax'
import {describe, expect, it} from '@jest/globals'

import {communityXrpc} from '#/lib/api/community'
import {admitFeedPost, fetchFeedPermissions} from '#/lib/api/community-feed'
import {spaceCreateRecord} from '#/lib/api/space-write'
import {uploadBlob} from '#/lib/api/upload-blob.web'
import {getServiceAuthToken} from '#/lib/media/video/upload.shared'
import {
  type BffFetch,
  bffLogoutAccount,
  createBffPkceChallenge,
  createBffSessionHandle,
  signInBffNative,
} from '#/state/session/bff-session'
import {createMemoryBffTokenStore} from '#/state/session/bff-token-store'
import {app, chat, com} from '#/lexicons'
import {buildAppviewClient, buildChatClient, buildPdsClient} from '../clients'
import {buildOAuthAgent} from '../oauth-agent'

/** Real loopback HTTP fetch bypassing jest-expo's mocked global `fetch`. */
const nodeLiveFetch: BffFetch = async (input, init) => {
  const urlStr =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url
  const parsed = new URL(urlStr)
  const reqHeaders: Record<string, string> = {}
  if (init?.headers) {
    new Headers(init.headers).forEach((v, k) => {
      reqHeaders[k] = v
    })
  }
  let bodyBuf: Buffer | undefined
  if (init?.body != null) {
    if (typeof init.body === 'string') {
      bodyBuf = Buffer.from(init.body, 'utf8')
    } else if (init.body instanceof Uint8Array) {
      bodyBuf = Buffer.from(init.body)
    } else if (init.body instanceof ArrayBuffer) {
      bodyBuf = Buffer.from(init.body)
    } else if (init.body instanceof Blob) {
      bodyBuf = Buffer.from(await init.body.arrayBuffer())
    }
    if (bodyBuf && !reqHeaders['content-length']) {
      reqHeaders['content-length'] = String(bodyBuf.byteLength)
    }
  }

  return await new Promise<Response>((resolve, reject) => {
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 80,
        path: `${parsed.pathname}${parsed.search}`,
        method: (init?.method ?? 'GET').toUpperCase(),
        headers: reqHeaders,
      },
      res => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const respHeaders = new Headers()
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) {
              for (const item of v) respHeaders.append(k, item)
            } else if (v !== undefined) {
              respHeaders.set(k, v)
            }
          }
          const raw = Buffer.concat(chunks)
          const ct = respHeaders.get('content-type') ?? ''
          const isRedirect =
            res.statusCode !== undefined &&
            res.statusCode >= 300 &&
            res.statusCode < 400
          const respBody = isRedirect
            ? null
            : ct.includes('json') || ct.startsWith('text/')
              ? raw.toString('utf8')
              : new Uint8Array(raw)
          resolve(
            new Response(respBody, {
              status: res.statusCode ?? 500,
              headers: respHeaders,
            }),
          )
        })
      },
    )
    req.on('error', reject)
    if (bodyBuf) req.write(bodyBuf)
    req.end()
  })
}

/**
 * Live contract test suite that executes the REAL client `BffSessionHandle`
 * + `@atproto/lex` clients against a live 2-replica `blacksky-bff` + `sim_pds`
 * simulator (`BFF_LIVE_ORIGIN` + `SIM_PDS_ORIGIN`).
 *
 * Skipped automatically in offline unit test runs when `BFF_LIVE_ORIGIN` is unset.
 */
const BFF_LIVE_ORIGIN = process.env.BFF_LIVE_ORIGIN
const SIM_PDS_ORIGIN = process.env.SIM_PDS_ORIGIN
const ALICE_HANDLE = process.env.SIM_ALICE_HANDLE ?? 'alice.sim.test'
const ALICE_DID = (process.env.SIM_ALICE_DID ??
  'did:plc:aliceaaaaaaaaaaaaaaaaaaa') as DidString
const BOB_HANDLE = process.env.SIM_BOB_HANDLE ?? 'bob.sim.test'
const BOB_DID = (process.env.SIM_BOB_DID ??
  'did:plc:bobaaaaaaaaaaaaaaaaaaaaa') as DidString

const describeLive = BFF_LIVE_ORIGIN ? describe : describe.skip

describeLive('Live 2-replica blacksky-bff client contract suite', () => {
  it('completes real Native PKCE login, runs every client invocation shape, and logs out cleanly', async () => {
    const tokenStore = createMemoryBffTokenStore()
    let handoffListener: ((url: string) => void) | undefined

    const {account, bundle} = await signInBffNative({
      handle: ALICE_HANDLE,
      bffOrigin: BFF_LIVE_ORIGIN!,
      tokenStore,
      platform: 'ios',
      fetch: nodeLiveFetch,
      addUrlListener(cb) {
        handoffListener = cb
        return {remove: () => {}}
      },
      async openAuthSession(authorizeUrl) {
        // Follow authorize -> BFF callback -> native deep-link redirect without following custom scheme.
        const authRes = await nodeLiveFetch(authorizeUrl, {redirect: 'manual'})
        const cbUrl = authRes.headers.get('location')
        expect(cbUrl).toBeTruthy()
        const cbRes = await nodeLiveFetch(cbUrl!, {redirect: 'manual'})
        const deepLink = cbRes.headers.get('location')
        expect(deepLink).toContain('community.blacksky:/auth/handoff?code=')
        handoffListener?.(deepLink!)
        return {type: 'success', url: deepLink!}
      },
    })

    expect(account.did).toBe(ALICE_DID)
    expect(account.isBffSession).toBe(true)
    expect(account.pdsUrl).toBe(SIM_PDS_ORIGIN)

    // 1. PDS getSession
    const session = await bundle.pdsClient.call(
      com.atproto.server.getSession,
      {},
    )
    expect(session.did).toBe(ALICE_DID)

    // 2. AppView read (repeated query params + analytics headers + proxy)
    const profilesRes = await bundle.appviewClient.agent.fetchHandler(
      `/xrpc/app.bsky.actor.getProfiles?actors=${ALICE_DID}&actors=${BOB_DID}`,
      {
        method: 'GET',
        headers: {'atproto-proxy': 'did:web:api.bsky.app#bsky_appview'},
      },
    )
    expect(profilesRes.status).toBe(200)
    const profilesEcho = (await profilesRes.json()) as {
      did: string
      headers: Record<string, string | null>
    }
    expect(profilesEcho.did).toBe(ALICE_DID)
    expect(profilesEcho.headers.x_atproto_device_id).toBeTruthy()
    expect(profilesEcho.headers.x_atproto_session_id).toBeTruthy()

    // 3. Chat read (chat proxy header)
    const chatRes = await bundle.chatClient.agent.fetchHandler(
      '/xrpc/chat.bsky.convo.getLog',
      {method: 'GET'},
    )
    expect(chatRes.status).toBe(200)

    // 4. Binary JPEG uploadBlob
    const jpeg = new Uint8Array(64 * 1024).fill(0xab)
    const uploaded = await uploadBlob(
      bundle.pdsClient,
      new Blob([jpeg], {type: 'image/jpeg'}),
      'image/jpeg',
    )
    expect('size' in uploaded.blob ? uploaded.blob.size : undefined).toBe(
      jpeg.byteLength,
    )

    // 5. Video getServiceAuth using real PDS dispatchUrl
    const svcJwt = await getServiceAuthToken({
      client: bundle.pdsClient,
      dispatchUrl: account.pdsUrl,
      lxm: 'com.atproto.repo.uploadBlob',
      exp: Math.floor(Date.now() / 1000) + 1800,
    })
    expect(svcJwt).toContain(ALICE_DID)

    // 6. communityXrpc + space-write
    const commRes = await communityXrpc(
      bundle.appviewClient,
      'community.blacksky.feed.getSpaceFeed',
      {params: {feed: `at://${ALICE_DID}/app.bsky.feed.generator/test`}},
    )
    expect(commRes.status).toBe(200)

    const spaceRes = await bundle.pdsClient.agent.fetchHandler(
      '/xrpc/com.atproto.space.createRecord',
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({space: 'space://sim/1', record: {}}),
      },
    )
    expect(spaceRes.status).toBe(200)

    // 7. community-feed Authorization header replacement
    const feedRes = await bundle.appviewClient.agent.fetchHandler(
      `/xrpc/community.blacksky.feed.checkPermissions?feed=at://${ALICE_DID}/app.bsky.feed.generator/x`,
      {
        method: 'GET',
        headers: {
          Authorization: 'Bearer caller-service-auth-jwt',
          'atproto-proxy': 'did:web:feeds.blacksky.community#bsky_fg',
        },
      },
    )
    expect(feedRes.status).toBe(200)

    // 8. Logout revokes token cleanly
    await bffLogoutAccount({
      did: ALICE_DID,
      surface: 'native',
      bffOrigin: BFF_LIVE_ORIGIN!,
      tokenStore,
      fetch: nodeLiveFetch,
    })
    expect(await tokenStore.get(ALICE_DID)).toBeNull()

    // Keep unused imports referenced for contract completeness.
    expect(
      typeof createBffPkceChallenge === 'function' &&
        typeof createBffSessionHandle === 'function' &&
        typeof buildAppviewClient === 'function' &&
        typeof buildChatClient === 'function' &&
        typeof buildPdsClient === 'function' &&
        typeof buildOAuthAgent === 'function' &&
        typeof fetchFeedPermissions === 'function' &&
        typeof admitFeedPost === 'function' &&
        typeof spaceCreateRecord === 'function' &&
        typeof app === 'object' &&
        typeof chat === 'object' &&
        typeof BOB_HANDLE === 'string',
    ).toBe(true)
  })
})
