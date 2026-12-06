// The repo-wide stub of this module cannot encode a space write body.
jest.unmock('multiformats/cid')

import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook} from '@testing-library/react-native'

import {useToggleQuoteDetachmentMutation} from '#/state/queries/postgate'
import {
  createThreadgateRecordQueryKey,
  useSetThreadgateAllowMutation,
} from '#/state/queries/threadgate'

// Flush mutation state inside act rather than on a timer after it.
notifyManager.setScheduler(fn => fn())

const SPACE = 'at:space/did:plc:community/community.blacksky.feed/blacksky'
const QUOTE = `${SPACE}/did:plc:me/app.bsky.feed.post/3kquote`
const QUOTING = `${SPACE}/did:plc:them/app.bsky.feed.post/3kquoting`

const mockGetPost = jest.fn()
const mockRequests: string[] = []
let mockStored: unknown

jest.mock('#/state/queries/post', () => ({
  useGetPost: () => mockGetPost,
}))
jest.mock('#/state/queries/usePostThread', () => ({
  useUpdatePostThreadThreadgateQueryCache: () => jest.fn(),
}))
jest.mock('#/state/threadgate-hidden-replies', () => ({
  useThreadgateHiddenReplyUrisAPI: () => ({}),
}))
jest.mock('#/state/session', () => ({
  usePdsClient: () => ({
    did: 'did:plc:me',
    assertDid: 'did:plc:me',
    call: () => {
      throw new Error('unexpected repo call')
    },
    agent: {
      fetchHandler: (path: string) => {
        mockRequests.push(new URL(path, 'https://pds.test').pathname)
        const reply = path.includes('getRecord')
          ? mockStored
            ? {status: 200, body: {uri: 'x', cid: 'c', value: mockStored}}
            : {status: 400, body: {error: 'RecordNotFound'}}
          : {status: 200, body: {uri: 'x', cid: 'bafygate'}}
        return Promise.resolve({
          ok: reply.status < 400,
          status: reply.status,
          json: () => Promise.resolve(reply.body),
        })
      },
    },
  }),
}))

function render<T>(hook: () => T) {
  const queryClient = new QueryClient({
    defaultOptions: {mutations: {retry: false}},
  })
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries')
  const result = renderHook(hook, {
    wrapper: ({children}) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  }).result
  return {result, invalidate}
}

describe('gate mutations on space posts', () => {
  beforeEach(() => {
    mockRequests.length = 0
    mockStored = undefined
    mockGetPost.mockReset()
  })

  it('saves a space threadgate without waiting on the AppView view', async () => {
    const {result, invalidate} = render(() => useSetThreadgateAllowMutation())

    await act(async () => {
      await result.current.mutateAsync({
        postUri: QUOTE,
        allow: [{type: 'mention'}],
      })
    })

    expect(mockRequests).toEqual([
      '/xrpc/com.atproto.space.getRecord',
      '/xrpc/com.atproto.space.putRecord',
    ])
    expect(mockGetPost).not.toHaveBeenCalled()
    const keys = invalidate.mock.calls.map(([f]) => f?.queryKey)
    expect(keys).toContainEqual([createThreadgateRecordQueryKey(QUOTE)[0]])
  })

  it('rehydrates a reattached space quote through the gated post read', async () => {
    mockStored = {
      $type: 'app.bsky.feed.postgate',
      post: QUOTE,
      createdAt: '2026-12-06T00:00:00.000Z',
      detachedEmbeddingUris: [QUOTING],
    }
    mockGetPost.mockResolvedValue({uri: QUOTE, cid: 'c'})
    const {result} = render(() => useToggleQuoteDetachmentMutation())

    await act(async () => {
      await result.current.mutateAsync({
        post: {uri: QUOTING, cid: 'q', embed: undefined} as never,
        quoteUri: QUOTE,
        action: 'reattach',
      })
    })

    expect(mockRequests).toEqual([
      '/xrpc/com.atproto.space.getRecord',
      '/xrpc/com.atproto.space.putRecord',
    ])
    expect(mockGetPost).toHaveBeenCalledWith({uri: QUOTE})
  })
})
