import {beforeEach, describe, expect, it, jest} from '@jest/globals'

const mockIsOn = jest.fn((_feature: string) => false)
jest.mock('#/analytics/features', () => ({
  Features: {AudienceMutualsEnable: 'audience:mutuals:enable'},
  features: {isOn: (feature: string) => mockIsOn(feature)},
}))
jest.mock('#/analytics/identifiers', () => ({
  getDeviceId: jest.fn(),
  getSessionId: jest.fn(),
}))

import {getDeviceId, getSessionId} from '#/analytics/identifiers'
import {app} from '#/lexicons'
import {createLexClient} from './lexClient'

const fetchHandler = jest.fn(
  (_path: `/${string}`, _init: RequestInit): Promise<Response> =>
    Promise.resolve(
      new Response(
        JSON.stringify({did: 'did:plc:alice', handle: 'alice.test'}),
        {headers: {'content-type': 'application/json'}},
      ),
    ),
)

function requestHeaders(call: number): Headers {
  return new Headers(fetchHandler.mock.calls[call][1].headers)
}

describe('createLexClient', () => {
  beforeEach(() => {
    fetchHandler.mockClear()
  })

  it('sends the current device and session identifiers on every request', async () => {
    jest.mocked(getDeviceId).mockReturnValue('device-123')
    jest.mocked(getSessionId).mockReturnValue('session-123')
    const client = createLexClient(
      {fetchHandler},
      {includeDeviceSessionHeaders: true},
    )

    await client.call(app.bsky.actor.getProfile, {actor: 'alice.test'})
    jest.mocked(getSessionId).mockReturnValue('session-456')
    await client.call(app.bsky.actor.getProfile, {actor: 'alice.test'})

    expect(requestHeaders(0).get('x-atproto-device-id')).toBe('device-123')
    expect(requestHeaders(0).get('x-atproto-session-id')).toBe('session-123')
    expect(requestHeaders(1).get('x-atproto-device-id')).toBe('device-123')
    expect(requestHeaders(1).get('x-atproto-session-id')).toBe('session-456')
  })

  it('omits identifiers unless the destination explicitly opts in', async () => {
    jest.mocked(getDeviceId).mockReturnValue('device-123')
    jest.mocked(getSessionId).mockReturnValue('session-123')
    const client = createLexClient({fetchHandler})

    await client.call(app.bsky.actor.getProfile, {actor: 'alice.test'})

    expect(requestHeaders(0).get('x-atproto-device-id')).toBeNull()
    expect(requestHeaders(0).get('x-atproto-session-id')).toBeNull()
  })

  it('omits the device identifier before initialization', async () => {
    jest.mocked(getDeviceId).mockReturnValue(undefined)
    jest.mocked(getSessionId).mockReturnValue('session-123')
    const client = createLexClient(
      {fetchHandler},
      {includeDeviceSessionHeaders: true},
    )

    await client.call(app.bsky.actor.getProfile, {actor: 'alice.test'})

    expect(requestHeaders(0).get('x-atproto-device-id')).toBeNull()
    expect(requestHeaders(0).get('x-atproto-session-id')).toBe('session-123')
  })

  describe('posts for a limited audience', () => {
    const paths = [
      '/xrpc/app.bsky.feed.getTimeline?limit=30',
      '/xrpc/app.bsky.feed.getPosts',
      '/xrpc/community.blacksky.notification.listNotifications?limit=40',
      '/xrpc/community.blacksky.feed.getCommunityPost?uri=at%3A%2F%2Fa',
      '/xrpc/community.blacksky.audience.getMutuals',
      '/xrpc/com.atproto.space.createRecord',
      '/xrpc/com.atproto.repo.createRecord',
    ] as const

    async function asked() {
      const client = createLexClient({fetchHandler})
      for (const path of paths) await client.agent.fetchHandler(path, {})
      return fetchHandler.mock.calls.map(([path]) => path)
    }

    it('are not asked for until that is switched on', async () => {
      mockIsOn.mockReturnValue(false)

      expect(await asked()).toEqual([...paths])
    })

    it('are asked for only where the appview serves them', async () => {
      mockIsOn.mockImplementation(
        feature => feature === 'audience:mutuals:enable',
      )

      expect(await asked()).toEqual([
        '/xrpc/app.bsky.feed.getTimeline?limit=30&audiences=1',
        '/xrpc/app.bsky.feed.getPosts?audiences=1',
        '/xrpc/community.blacksky.notification.listNotifications?limit=40&audiences=1',
        '/xrpc/community.blacksky.feed.getCommunityPost?uri=at%3A%2F%2Fa',
        '/xrpc/community.blacksky.audience.getMutuals',
        '/xrpc/com.atproto.space.createRecord',
        '/xrpc/com.atproto.repo.createRecord',
      ])
      mockIsOn.mockReset()
    })

    it('never asks for another form of space address', async () => {
      mockIsOn.mockReturnValue(true)

      expect((await asked()).join(' ')).not.toContain('spaceUriFormat')
      mockIsOn.mockReset()
    })
  })
})
