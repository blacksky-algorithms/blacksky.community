import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook} from '@testing-library/react-native'

import {detachAudienceQuote} from '#/lib/api/audience'
import {useToggleQuoteDetachmentMutation} from '#/state/queries/postgate'

// Flush mutation state inside act rather than on a timer after it.
notifyManager.setScheduler(fn => fn())

const mockPdsCall = jest.fn()
const mockAppviewClient = {call: jest.fn()}

jest.mock('#/lib/api/audience', () => ({
  ...jest.requireActual<typeof import('#/lib/api/audience')>(
    '#/lib/api/audience',
  ),
  detachAudienceQuote: jest.fn(),
}))
jest.mock('#/state/session', () => ({
  usePdsClient: () => ({call: mockPdsCall, assertDid: 'did:plc:me'}),
  useAppviewClient: () => mockAppviewClient,
}))
jest.mock('#/state/cache/post-shadow', () => ({updatePostShadow: jest.fn()}))
jest.mock('#/state/queries/post', () => ({
  useGetPosts: () => jest.fn(() => Promise.resolve([{uri: 'quote'}])),
}))
jest.mock('#/state/queries/postgate/util', () => ({
  ...jest.requireActual<typeof import('#/state/queries/postgate/util')>(
    '#/state/queries/postgate/util',
  ),
  createMaybeDetachedQuoteEmbed: jest.fn(),
}))

const AUDIENCE_POST =
  'at:space/did:plc:alice/community.blacksky.audience/mutuals/did:plc:alice/app.bsky.feed.post/3kquoting'
const MY_POST = 'at://did:plc:me/app.bsky.feed.post/3kquoted'

function render() {
  const queryClient = new QueryClient({
    defaultOptions: {mutations: {retry: false}},
  })
  return renderHook(() => useToggleQuoteDetachmentMutation(), {
    wrapper: ({children}) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  }).result
}

describe('taking a post out of a post for mutuals that quotes it', () => {
  beforeEach(() => {
    jest.mocked(detachAudienceQuote).mockReset().mockResolvedValue(undefined)
    mockPdsCall.mockReset()
    mockAppviewClient.call.mockReset()
  })

  it.each([
    ['detach', true],
    ['reattach', false],
  ] as const)(
    'asks the appview to %s it and writes no public gate',
    async (action, detached) => {
      const result = render()

      await act(async () => {
        await result.current.mutateAsync({
          post: {uri: AUDIENCE_POST} as never,
          quoteUri: MY_POST,
          action,
        })
      })

      expect(detachAudienceQuote).toHaveBeenCalledTimes(1)
      expect(detachAudienceQuote).toHaveBeenCalledWith(
        mockAppviewClient,
        AUDIENCE_POST,
        detached,
      )
      expect(mockPdsCall).not.toHaveBeenCalled()
    },
  )

  it('surfaces a refusal and still writes no public gate', async () => {
    jest.mocked(detachAudienceQuote).mockRejectedValue(new Error('NotFound'))
    const result = render()

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          post: {uri: AUDIENCE_POST} as never,
          quoteUri: MY_POST,
          action: 'detach',
        }),
      ).rejects.toThrow('NotFound')
    })

    expect(mockPdsCall).not.toHaveBeenCalled()
  })
})
