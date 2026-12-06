// The repo-wide stub of this module cannot encode a space write body.
jest.unmock('multiformats/cid')

import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook} from '@testing-library/react-native'

import {BLACKSKY_SPACE_URI} from '#/lib/api/blacksky-only'
import {usePostDeleteMutation} from '../post'

// Flush mutation state inside act rather than on a timer after it.
notifyManager.setScheduler(fn => fn())

type Reply = {status: number; body?: unknown}

const mockRequests: {path: string; body: Record<string, unknown>}[] = []
let mockDeletePostReply: Reply = {status: 200}

jest.mock('#/state/session', () => ({
  usePdsClient: () => ({
    did: 'did:plc:me',
    xrpcDefaults: {},
    labelers: [],
    agent: {
      fetchHandler: (path: string, init: RequestInit) => {
        mockRequests.push({
          path,
          body: JSON.parse(
            typeof init.body === 'string' ? init.body : '{}',
          ) as Record<string, unknown>,
        })
        const reply = path.includes('community.blacksky.feed.deletePost')
          ? mockDeletePostReply
          : {status: 200}
        return Promise.resolve({
          ok: reply.status < 400,
          status: reply.status,
          json: () => Promise.resolve(reply.body ?? {}),
        })
      },
    },
    call: () => {
      throw new Error('unexpected repo call')
    },
  }),
  useAppviewClient: () => ({}),
  useSession: () => ({currentAccount: {did: 'did:plc:me'}}),
}))

const BLACKSKY_POST = `${BLACKSKY_SPACE_URI}/did:plc:me/app.bsky.feed.post/3kspace`
const OTHER_SPACE_POST =
  'at:space/did:plc:other/community.blacksky.feed/main/did:plc:me/app.bsky.feed.post/3kspace'

const paths = () => mockRequests.map(r => new URL(r.path, 'http://x').pathname)

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: {mutations: {retry: false}},
  })
  const {result} = renderHook(() => usePostDeleteMutation(), {
    wrapper: ({children}) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  })
  return result
}

describe('usePostDeleteMutation on a space post', () => {
  beforeEach(() => {
    mockRequests.length = 0
    mockDeletePostReply = {status: 200}
  })

  it('deletes a Blacksky space post on the PDS, then its AppView row', async () => {
    const result = setup()

    await act(() => result.current.mutateAsync({uri: BLACKSKY_POST}))

    expect(paths()).toEqual([
      '/xrpc/com.atproto.space.deleteRecord',
      '/xrpc/community.blacksky.feed.deletePost',
    ])
    expect(mockRequests[1].body).toEqual({uri: BLACKSKY_POST})
  })

  it('treats an AppView row the sync already removed as done', async () => {
    mockDeletePostReply = {status: 400, body: {error: 'PostNotFound'}}
    const result = setup()

    await act(async () => {
      await expect(
        result.current.mutateAsync({uri: BLACKSKY_POST}),
      ).resolves.toBeUndefined()
    })
  })

  it('surfaces any other AppView failure so the delete can be retried', async () => {
    mockDeletePostReply = {status: 500, body: {error: 'InternalServerError'}}
    const result = setup()

    await act(async () => {
      await expect(
        result.current.mutateAsync({uri: BLACKSKY_POST}),
      ).rejects.toThrow('InternalServerError')
    })
  })

  it('leaves the Blacksky AppView alone for another space', async () => {
    const result = setup()

    await act(() => result.current.mutateAsync({uri: OTHER_SPACE_POST}))

    expect(paths()).toEqual(['/xrpc/com.atproto.space.deleteRecord'])
  })
})
