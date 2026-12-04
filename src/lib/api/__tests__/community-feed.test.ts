import {type Client, XrpcResponseError} from '@atproto/lex'

import {createLexClient} from '#/lib/lexClient'
import {resolvePdsServiceUrl} from '#/state/queries/resolve-identity'
import {com} from '#/lexicons'
import {
  ADMIT_FEED_POST,
  admitFeedPost,
  CHECK_FEED_PERMISSIONS,
  fetchCommunityFeedConfig,
  fetchCommunityFeedConfigStrict,
  fetchCommunityFeedTarget,
  fetchFeedPermissions,
  fetchFeedServiceDid,
} from '../community-feed'
import {getServiceAuthToken} from '../service-auth'

jest.mock('../service-auth', () => ({
  getServiceAuthToken: jest.fn(),
}))
jest.mock('#/lib/lexClient', () => ({
  createLexClient: jest.fn(),
}))
jest.mock('#/state/queries/resolve-identity', () => ({
  resolvePdsServiceUrl: jest.fn(),
}))

const ownerPds = 'https://pds.community.example'

/**
 * The feed owner's own PDS, where its config record lives. A viewer whose PDS
 * does not host the owner reaches it only this way.
 */
function mockOwnerPds() {
  const getRecord = jest.fn((_params: {collection: string}) =>
    Promise.resolve({value: config}),
  )
  jest.mocked(resolvePdsServiceUrl).mockReset()
  jest.mocked(createLexClient).mockReset()
  jest.mocked(resolvePdsServiceUrl).mockResolvedValue(ownerPds)
  jest.mocked(createLexClient).mockReturnValue({
    call: (_method: unknown, params: {collection: string}) => getRecord(params),
  } as unknown as Client)
  return {getRecord}
}

const feed = 'at://did:plc:community/app.bsky.feed.generator/3m2communityfeed'
const serviceDid = 'did:web:feeds.example.com'
const config = {
  $type: 'community.blacksky.feed.config',
  contentType: 'publicRecord',
  visibility: 'public',
  policyMode: 'public',
  group: 'at://did:plc:community/community.blacksky.group/community',
  createdAt: '2026-08-06T12:00:00.000Z',
} as const

function xrpcError(status: number, error: string) {
  return new XrpcResponseError(
    com.atproto.repo.getRecord.main,
    new Response(null, {status}),
    {encoding: 'application/json', body: {error, message: error}},
  )
}

function mockClient() {
  const getRecord = jest.fn(({collection}: {collection: string}) => {
    if (collection === 'community.blacksky.feed.config') {
      return Promise.resolve({value: config})
    }
    return Promise.resolve({value: {$type: collection, did: serviceDid}})
  })
  const fetchHandler = jest.fn<Promise<Response>, [string, RequestInit?]>()
  return {
    client: {
      call: (_method: unknown, params: {collection: string}) =>
        getRecord(params),
      agent: {fetchHandler},
    } as unknown as Client,
    fetchHandler,
    getRecord,
  }
}

describe('community feed API', () => {
  beforeEach(() => {
    jest.mocked(getServiceAuthToken).mockReset()
    jest.mocked(getServiceAuthToken).mockResolvedValue('service-token')
  })

  it('loads config and generator records from the feed owner at the same rkey', async () => {
    const {client, getRecord} = mockClient()

    await expect(fetchCommunityFeedConfig(client, feed)).resolves.toEqual(
      config,
    )
    await expect(fetchFeedServiceDid(client, feed)).resolves.toBe(serviceDid)

    expect(getRecord).toHaveBeenNthCalledWith(1, {
      repo: 'did:plc:community',
      collection: 'community.blacksky.feed.config',
      rkey: '3m2communityfeed',
    })
    expect(getRecord).toHaveBeenNthCalledWith(2, {
      repo: 'did:plc:community',
      collection: 'app.bsky.feed.generator',
      rkey: '3m2communityfeed',
    })
  })

  // A viewer whose PDS does not host the feed owner: that PDS forwards
  // getRecord to the AppView, which serves only the app.bsky records it
  // indexes and answers RecordNotFound for the config, so the feed was taken
  // for an ordinary one.
  it("reads the config from the feed owner's PDS, whatever PDS the viewer is on", async () => {
    const {client, getRecord: viewerGetRecord} = mockClient()
    viewerGetRecord.mockRejectedValue(xrpcError(400, 'RecordNotFound'))
    const {getRecord: ownerGetRecord} = mockOwnerPds()

    await expect(fetchCommunityFeedConfigStrict(client, feed)).resolves.toEqual(
      config,
    )

    expect(resolvePdsServiceUrl).toHaveBeenCalledWith('did:plc:community')
    expect(jest.mocked(createLexClient).mock.calls[0][0]).toMatchObject({
      service: ownerPds,
    })
    expect(ownerGetRecord).toHaveBeenCalledWith({
      repo: 'did:plc:community',
      collection: 'community.blacksky.feed.config',
      rkey: '3m2communityfeed',
    })
  })

  // Most feeds have no config, so the owner's PDS is only a second look: an
  // owner whose PDS cannot be found leaves the answer "no config", as before,
  // and an ordinary feed never fails on it.
  it('treats an owner PDS that cannot be found as no config', async () => {
    const {client, getRecord} = mockClient()
    getRecord.mockRejectedValue(xrpcError(400, 'RecordNotFound'))
    jest
      .mocked(resolvePdsServiceUrl)
      .mockRejectedValue(new Error('could not find a service'))

    await expect(
      fetchCommunityFeedConfigStrict(client, feed),
    ).resolves.toBeNull()
    await expect(fetchCommunityFeedConfig(client, feed)).resolves.toBeNull()
  })

  it("reads a config the viewer's PDS finds without asking the owner's", async () => {
    const {client} = mockClient()
    const {getRecord: ownerGetRecord} = mockOwnerPds()

    await expect(fetchCommunityFeedConfigStrict(client, feed)).resolves.toEqual(
      config,
    )
    expect(resolvePdsServiceUrl).not.toHaveBeenCalled()
    expect(ownerGetRecord).not.toHaveBeenCalled()
  })

  it('distinguishes an absent config from a failed config read', async () => {
    const {client, getRecord} = mockClient()
    // Absent: the owner's PDS confirms it.
    mockOwnerPds().getRecord.mockRejectedValue(xrpcError(400, 'RecordNotFound'))
    getRecord.mockRejectedValueOnce(xrpcError(400, 'RecordNotFound'))

    await expect(
      fetchCommunityFeedConfigStrict(client, feed),
    ).resolves.toBeNull()

    getRecord.mockRejectedValueOnce(xrpcError(503, 'UpstreamFailure'))
    await expect(fetchCommunityFeedConfigStrict(client, feed)).rejects.toThrow(
      'UpstreamFailure',
    )
  })

  it('checks self-scoped permissions with exact service auth and filters unknown values', async () => {
    const {client, fetchHandler} = mockClient()
    fetchHandler.mockResolvedValue(
      new Response(
        JSON.stringify({
          permissions: ['canView', 'futurePermission', 'canPost'],
        }),
      ),
    )

    await expect(fetchFeedPermissions(client, feed)).resolves.toEqual([
      'canView',
      'canPost',
    ])
    expect(getServiceAuthToken).toHaveBeenCalledWith(
      expect.objectContaining({
        client,
        aud: serviceDid,
        lxm: CHECK_FEED_PERMISSIONS,
      }),
    )
    expect(fetchHandler).toHaveBeenCalledWith(
      `/xrpc/${CHECK_FEED_PERMISSIONS}?feed=${encodeURIComponent(feed)}`,
      {
        headers: {
          Authorization: 'Bearer service-token',
          'atproto-proxy': `${serviceDid}#bsky_fg`,
        },
      },
    )
  })

  it('fails closed when the permission service rejects the request', async () => {
    const {client, fetchHandler} = mockClient()
    fetchHandler.mockResolvedValue(new Response('{}', {status: 403}))

    await expect(fetchFeedPermissions(client, feed)).resolves.toEqual([])
  })

  it('resolves a post target only when the user can post', async () => {
    const {client, fetchHandler} = mockClient()
    fetchHandler.mockResolvedValue(
      new Response(JSON.stringify({permissions: ['canView', 'canPost']})),
    )

    await expect(fetchCommunityFeedTarget(client, feed)).resolves.toEqual({
      feed,
      name: feed,
      serviceDid,
      config,
    })
  })

  it('fails closed when resolving a post target without canPost', async () => {
    const {client, fetchHandler} = mockClient()
    fetchHandler.mockResolvedValue(
      new Response(JSON.stringify({permissions: ['canView']})),
    )

    await expect(fetchCommunityFeedTarget(client, feed)).resolves.toBeNull()
  })

  it('admits a canonical record through the feed generator service', async () => {
    const {client, fetchHandler} = mockClient()
    fetchHandler.mockResolvedValue(new Response('{}'))
    const post = 'at://did:plc:author/app.bsky.feed.post/3m2post'

    await admitFeedPost(
      client,
      {feed, name: 'Community', serviceDid, config},
      post,
      'bafyrecordcid',
    )

    expect(getServiceAuthToken).toHaveBeenCalledWith(
      expect.objectContaining({client, aud: serviceDid, lxm: ADMIT_FEED_POST}),
    )
    expect(fetchHandler).toHaveBeenCalledWith(`/xrpc/${ADMIT_FEED_POST}`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer service-token',
        'Content-Type': 'application/json',
        'atproto-proxy': `${serviceDid}#bsky_fg`,
      },
      body: JSON.stringify({feed, post, cid: 'bafyrecordcid'}),
    })
  })
})
