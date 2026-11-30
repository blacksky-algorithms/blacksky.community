import {type Client, type Service, XrpcResponseError} from '@atproto/lex'

import {BLUESKY_FALLBACK_PROXY_HEADER as TARGET} from '#/lib/constants'
import {app} from '#/lexicons'
import {
  probeFallbackEligibility,
  resetProbeCacheForTesting,
} from '../appview-fallback-probe'

jest.mock('#/analytics/metrics', () => ({
  metrics: {track: jest.fn()},
}))

function clientWith(getProfile: jest.Mock, did = 'did:plc:test123'): Client {
  return {did, call: getProfile} as unknown as Client
}

function xrpcError(status: number, error: string) {
  return new XrpcResponseError(
    app.bsky.actor.getProfile.main,
    new Response(null, {status}),
    {encoding: 'application/json', body: {error, message: error}},
  )
}

describe('probeFallbackEligibility', () => {
  beforeEach(() => {
    resetProbeCacheForTesting()
  })

  it('eligible when the fallback appview serves the profile', async () => {
    const getProfile = jest.fn().mockResolvedValue({})
    expect(await probeFallbackEligibility(clientWith(getProfile), TARGET)).toBe(
      'eligible',
    )
    expect(getProfile).toHaveBeenCalledWith(
      app.bsky.actor.getProfile,
      {actor: 'did:plc:test123'},
      {service: TARGET},
    )
  })

  it.each([
    ['AccountTakedown error name', xrpcError(400, 'AccountTakedown')],
    ['AccountDeactivated error name', xrpcError(400, 'AccountDeactivated')],
    ['401 status', xrpcError(401, 'AuthenticationRequired')],
    ['403 status', xrpcError(403, 'Forbidden')],
    ['suspended message', new Error('Account has been suspended')],
    ['taken down message', new Error('this account was taken down')],
  ])('ineligible on %s', async (_name, error) => {
    const getProfile = jest.fn().mockRejectedValue(error)
    expect(await probeFallbackEligibility(clientWith(getProfile), TARGET)).toBe(
      'ineligible',
    )
  })

  it('unknown on network/transient errors, and not cached', async () => {
    const getProfile = jest
      .fn()
      .mockRejectedValueOnce(new Error('Network request failed'))
      .mockResolvedValueOnce({})
    const client = clientWith(getProfile)

    expect(await probeFallbackEligibility(client, TARGET)).toBe('unknown')
    expect(await probeFallbackEligibility(client, TARGET)).toBe('eligible')
  })

  it('caches a definitive result per DID', async () => {
    const getProfile = jest.fn().mockResolvedValue({})
    const client = clientWith(getProfile)

    await probeFallbackEligibility(client, TARGET)
    await probeFallbackEligibility(client, TARGET)
    expect(getProfile).toHaveBeenCalledTimes(1)
  })

  it('probes the given target, cached separately per target', async () => {
    const other = 'did:web:appview.example#bsky_appview' as Service
    const getProfile = jest
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(xrpcError(400, 'AccountTakedown'))
    const client = clientWith(getProfile)

    expect(await probeFallbackEligibility(client, TARGET)).toBe('eligible')
    expect(await probeFallbackEligibility(client, other)).toBe('ineligible')
    expect(getProfile).toHaveBeenLastCalledWith(
      app.bsky.actor.getProfile,
      {actor: 'did:plc:test123'},
      {service: other},
    )
    expect(await probeFallbackEligibility(client, TARGET)).toBe('eligible')
    expect(getProfile).toHaveBeenCalledTimes(2)
  })

  it('re-probes after the cache TTL expires', async () => {
    const getProfile = jest
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(xrpcError(400, 'AccountTakedown'))
    const client = clientWith(getProfile)
    const nowSpy = jest.spyOn(Date, 'now')

    nowSpy.mockReturnValue(1_000_000)
    expect(await probeFallbackEligibility(client, TARGET)).toBe('eligible')

    nowSpy.mockReturnValue(1_000_000 + 61 * 60e3)
    expect(await probeFallbackEligibility(client, TARGET)).toBe('ineligible')
    expect(getProfile).toHaveBeenCalledTimes(2)

    nowSpy.mockRestore()
  })

  it('unknown without a session', async () => {
    const getProfile = jest.fn()
    const client = {did: undefined, call: getProfile} as unknown as Client
    expect(await probeFallbackEligibility(client, TARGET)).toBe('unknown')
    expect(getProfile).not.toHaveBeenCalled()
  })
})
