import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook, waitFor} from '@testing-library/react-native'

import {HOME_APPVIEW_PINNED_OPTS} from '#/lib/constants'
import {app} from '#/lexicons'
import {usePostQuery, useThreadMuteMutationQueue} from '../post'

// Flush mutation state inside act rather than on a timer after it.
notifyManager.setScheduler(fn => fn())

const mockCall = jest.fn()
const mockFetchCommunityPostView = jest.fn()
const mockSetSpaceThreadMute = jest.fn()

jest.mock('#/analytics', () => ({useAnalytics: () => ({metric: jest.fn()})}))
jest.mock('#/state/session', () => ({
  usePdsClient: () => ({}),
  useAppviewClient: () => ({call: mockCall}),
  useSession: () => ({currentAccount: {did: 'did:plc:me'}}),
}))
jest.mock('#/lib/api/community-post', () => ({
  fetchCommunityPostView: (...args: unknown[]) =>
    mockFetchCommunityPostView(...args),
}))
jest.mock('#/lib/api/community-thread', () => ({
  setSpaceThreadMute: (...args: unknown[]) => mockSetSpaceThreadMute(...args),
}))
jest.mock('../../cache/thread-mutes', () => ({
  useIsThreadMuted: () => false,
  useSetThreadMute: () => jest.fn(),
}))

const MUTUALS = 'at:space/did:plc:alice/community.blacksky.audience/mutuals'
const AUDIENCE_POST = `${MUTUALS}/did:plc:alice/app.bsky.feed.post/3kpost`
const COMMUNITY_POST =
  'at://did:plc:c/space/community.blacksky.feed/private/did:plc:alice/app.bsky.feed.post/3kpost'
const PUBLIC_POST = 'at://did:plc:alice/app.bsky.feed.post/3kpost'

function render<T>(hook: () => T) {
  const queryClient = new QueryClient({
    defaultOptions: {queries: {retry: false}, mutations: {retry: false}},
  })
  return renderHook(hook, {
    wrapper: ({children}) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  }).result
}

beforeEach(() => {
  mockCall.mockReset()
  mockFetchCommunityPostView.mockReset()
  mockSetSpaceThreadMute.mockReset().mockResolvedValue({})
})

describe('reading one post', () => {
  it('reads a post for an audience as an ordinary post on the home appview', async () => {
    mockCall.mockResolvedValue({posts: [{uri: AUDIENCE_POST}]})

    const result = render(() => usePostQuery(AUDIENCE_POST))

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual({uri: AUDIENCE_POST})
    expect(mockCall).toHaveBeenCalledTimes(1)
    expect(mockCall).toHaveBeenCalledWith(
      app.bsky.feed.getPosts,
      {uris: [AUDIENCE_POST]},
      HOME_APPVIEW_PINNED_OPTS,
    )
    expect(mockFetchCommunityPostView).not.toHaveBeenCalled()
  })

  it('has nothing to show when the reader may not see it', async () => {
    mockCall.mockResolvedValue({posts: []})

    const result = render(() => usePostQuery(AUDIENCE_POST))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error).toEqual(new Error('No data'))
  })

  it('leaves a post in a community space on its own route', async () => {
    mockFetchCommunityPostView.mockResolvedValue({uri: COMMUNITY_POST})

    const result = render(() => usePostQuery(COMMUNITY_POST))

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mockFetchCommunityPostView).toHaveBeenCalledTimes(1)
    expect(mockFetchCommunityPostView).toHaveBeenCalledWith(
      expect.anything(),
      COMMUNITY_POST,
    )
    expect(mockCall).not.toHaveBeenCalled()
  })
})

describe('muting a thread', () => {
  const queueFor = (rootUri: string) =>
    render(() => useThreadMuteMutationQueue({uri: rootUri} as never, rootUri))

  it.each([
    ['mutes', 1, app.bsky.graph.muteThread],
    ['unmutes', 2, app.bsky.graph.unmuteThread],
  ] as const)(
    '%s a thread for an audience on the home appview',
    async (_name, index, method) => {
      mockCall.mockResolvedValue(undefined)
      const result = queueFor(AUDIENCE_POST)

      await act(async () => {
        await result.current[index]()
      })

      expect(mockSetSpaceThreadMute).not.toHaveBeenCalled()
      expect(mockCall).toHaveBeenCalledTimes(1)
      expect(mockCall).toHaveBeenCalledWith(
        method,
        {root: AUDIENCE_POST},
        HOME_APPVIEW_PINNED_OPTS,
      )
    },
  )

  it('leaves a community space thread on its own route', async () => {
    const result = queueFor(COMMUNITY_POST)

    await act(async () => {
      await result.current[1]()
    })

    expect(mockCall).not.toHaveBeenCalled()
    expect(mockSetSpaceThreadMute).toHaveBeenCalledTimes(1)
    expect(mockSetSpaceThreadMute).toHaveBeenCalledWith(
      expect.anything(),
      COMMUNITY_POST,
      true,
    )
  })

  it('leaves a public thread where it was', async () => {
    mockCall.mockResolvedValue(undefined)
    const result = queueFor(PUBLIC_POST)

    await act(async () => {
      await result.current[1]()
    })

    expect(mockSetSpaceThreadMute).not.toHaveBeenCalled()
    expect(mockCall).toHaveBeenCalledWith(
      app.bsky.graph.muteThread,
      {root: PUBLIC_POST},
      undefined,
    )
  })
})
