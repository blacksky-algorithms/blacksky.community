import {type Agent, type Service} from '@atproto/lex'
import {type QueryClient} from '@tanstack/react-query'

import {BLUESKY_PROXY_HEADER, HOME_PROXY_HEADER} from '#/lib/constants'
import {buildAppviewClient} from '#/state/session/clients'
import {app} from '#/lexicons'
import {
  fallbackTargetHeader,
  isFallbackActive,
  setFallbackTarget,
  subscribe,
} from '../appview-fallback'

jest.mock('#/analytics/metrics', () => ({metrics: {track: jest.fn()}}))
jest.mock('#/analytics/identifiers', () => ({
  getDeviceId: jest.fn(),
  getSessionId: jest.fn(),
}))

const TARGET = 'did:web:appview.example#bsky_appview' as Service
const OTHER_TARGET = 'did:web:other.example#bsky_appview' as Service

function mocks() {
  const resetQueries = jest.fn().mockResolvedValue(undefined)
  return {
    queryClient: {resetQueries} as unknown as QueryClient,
    resetQueries,
  }
}

function liveClient() {
  const fetchHandler = jest.fn<Promise<Response>, [string, RequestInit]>(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({did: 'did:plc:alice', handle: 'alice.test'}),
        {headers: {'content-type': 'application/json'}},
      ),
    ),
  )
  const client = buildAppviewClient({
    did: 'did:plc:me',
    fetchHandler,
  } as unknown as Agent)
  const proxyOf = async () => {
    fetchHandler.mockClear()
    await client.call(app.bsky.actor.getProfile, {actor: 'alice.test'})
    return new Headers(fetchHandler.mock.calls[0][1].headers).get(
      'atproto-proxy',
    )
  }
  return {proxyOf}
}

describe('appview fallback state', () => {
  afterEach(() => {
    setFallbackTarget(null, mocks().queryClient)
    BLUESKY_PROXY_HEADER.set(HOME_PROXY_HEADER)
  })

  it('setting a target moves the global header and resets the cache', () => {
    const {queryClient, resetQueries} = mocks()

    setFallbackTarget(TARGET, queryClient)

    expect(isFallbackActive()).toBe(true)
    expect(BLUESKY_PROXY_HEADER.get()).toBe(TARGET)
    expect(resetQueries).toHaveBeenCalledTimes(1)
  })

  it('clearing the target restores the home appview header', () => {
    setFallbackTarget(TARGET, mocks().queryClient)
    setFallbackTarget(null, mocks().queryClient)

    expect(isFallbackActive()).toBe(false)
    expect(BLUESKY_PROXY_HEADER.get()).toBe(HOME_PROXY_HEADER)
  })

  it('an unchanged target skips the reset', () => {
    const {queryClient, resetQueries} = mocks()

    setFallbackTarget(null, queryClient)
    expect(resetQueries).not.toHaveBeenCalled()

    setFallbackTarget(TARGET, queryClient)
    setFallbackTarget(TARGET, queryClient)
    expect(resetQueries).toHaveBeenCalledTimes(1)
  })

  it('a change between targets moves the header and resets the cache', () => {
    const {queryClient, resetQueries} = mocks()
    setFallbackTarget(TARGET, queryClient)

    setFallbackTarget(OTHER_TARGET, queryClient)

    expect(isFallbackActive()).toBe(true)
    expect(BLUESKY_PROXY_HEADER.get()).toBe(OTHER_TARGET)
    expect(resetQueries).toHaveBeenCalledTimes(2)
  })

  it('moves a live appview client with each change', async () => {
    const {proxyOf} = liveClient()
    expect(await proxyOf()).toBe(HOME_PROXY_HEADER)

    setFallbackTarget(TARGET, mocks().queryClient)
    expect(await proxyOf()).toBe(TARGET)

    setFallbackTarget(null, mocks().queryClient)
    expect(await proxyOf()).toBe(HOME_PROXY_HEADER)
  })

  it('a client built after a target is set uses that appview', async () => {
    setFallbackTarget(TARGET, mocks().queryClient)

    expect(await liveClient().proxyOf()).toBe(TARGET)
  })

  it('notifies subscribers on change and stops after unsubscribe', () => {
    const {queryClient} = mocks()
    const fn = jest.fn()
    const unsub = subscribe(fn)

    setFallbackTarget(TARGET, queryClient)
    expect(fn).toHaveBeenCalledTimes(1)

    unsub()
    setFallbackTarget(null, queryClient)
    expect(fn).toHaveBeenCalledTimes(1)
  })
})

describe('fallbackTargetHeader', () => {
  it('builds the proxy header from a service DID', () => {
    expect(fallbackTargetHeader('did:web:appview.example')).toBe(TARGET)
  })

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['not a DID', 'appview.example'],
    ['a URL', 'https://appview.example'],
    ['a DID with a fragment', 'did:web:appview.example#bsky_appview'],
    ['a DID with whitespace', 'did:web:appview.example '],
    ['a DID with a line break', 'did:web:appview.example\r\nx-evil: 1'],
    ['a non-string', {did: 'did:web:appview.example'}],
    ['the home appview', HOME_PROXY_HEADER.split('#')[0]],
  ])('gives no target on %s', (_name, value) => {
    expect(fallbackTargetHeader(value)).toBeNull()
  })
})
