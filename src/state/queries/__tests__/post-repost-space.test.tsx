// The repo-wide stub of this module cannot encode a space write body.
jest.unmock('multiformats/cid')

import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook} from '@testing-library/react-native'

import {BLACKSKY_SPACE_URI} from '#/lib/api/blacksky-only'
import {usePostRepostMutationQueue} from '../post'

// Flush mutation state inside act rather than on a timer after it.
notifyManager.setScheduler(fn => fn())

const mockRequests: {path: string; body: Record<string, unknown>}[] = []
const mockRepoCall = jest.fn()

jest.mock('#/analytics', () => ({useAnalytics: () => ({metric: jest.fn()})}))
jest.mock('#/state/session', () => ({
  usePdsClient: () => ({
    did: 'did:plc:me',
    assertDid: 'did:plc:me',
    agent: {
      fetchHandler: (path: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as Record<string, unknown>
        mockRequests.push({path, body})
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              uri: `${String(body.space)}/did:plc:me/${String(body.collection)}/3krepost`,
              cid: 'bafyrepost',
            }),
        })
      },
    },
    call: (...args: unknown[]) => mockRepoCall(...args),
  }),
  useAppviewClient: () => ({}),
  useSession: () => ({currentAccount: {did: 'did:plc:me'}}),
}))

const SPACE_POST = `${BLACKSKY_SPACE_URI}/did:plc:author/app.bsky.feed.post/3kpost`
const SPACE_REPOST = `${BLACKSKY_SPACE_URI}/did:plc:me/app.bsky.feed.repost/3krepost`
const OTHER_SPACE_POST =
  'at:space/did:plc:other/community.blacksky.feed/private/did:plc:author/app.bsky.feed.post/3kpost'
const LEGACY_POST = 'at://did:plc:author/community.blacksky.feed.post/3kpost'
const CID = 'bafypost'

function setup(uri: string, repost?: string) {
  const queryClient = new QueryClient({
    defaultOptions: {mutations: {retry: false}},
  })
  const post = {
    uri,
    cid: CID,
    author: {did: 'did:plc:author'},
    viewer: repost ? {repost} : {},
  } as never
  return renderHook(
    () => usePostRepostMutationQueue(post, undefined, undefined, 'FeedItem'),
    {
      wrapper: ({children}) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    },
  ).result
}

describe('usePostRepostMutationQueue on space posts', () => {
  beforeEach(() => {
    mockRequests.length = 0
    mockRepoCall.mockReset().mockResolvedValue({uri: 'at://repost'})
  })

  it('reposts a Blacksky space post inside its space, never in public', async () => {
    const result = setup(SPACE_POST)

    await act(async () => {
      await result.current[0]()
    })

    expect(mockRepoCall).not.toHaveBeenCalled()
    expect(mockRequests).toEqual([
      {
        path: '/xrpc/com.atproto.space.createRecord',
        body: expect.objectContaining({
          space: BLACKSKY_SPACE_URI,
          repo: 'did:plc:me',
          collection: 'app.bsky.feed.repost',
          record: expect.objectContaining({
            $type: 'app.bsky.feed.repost',
            subject: {uri: SPACE_POST, cid: CID},
          }),
        }),
      },
    ])
  })

  it('undoes a space repost inside its space', async () => {
    const result = setup(SPACE_POST, SPACE_REPOST)

    await act(async () => {
      await result.current[1]()
    })

    expect(mockRepoCall).not.toHaveBeenCalled()
    expect(mockRequests).toEqual([
      {
        path: '/xrpc/com.atproto.space.deleteRecord',
        body: {
          space: BLACKSKY_SPACE_URI,
          repo: 'did:plc:me',
          collection: 'app.bsky.feed.repost',
          rkey: '3krepost',
        },
      },
    ])
  })

  it('refuses to repost a post from another space', async () => {
    const result = setup(OTHER_SPACE_POST)

    await act(async () => {
      await expect(result.current[0]()).rejects.toThrow('cannot be reposted')
    })

    expect(mockRequests).toEqual([])
    expect(mockRepoCall).not.toHaveBeenCalled()
  })

  it('still reposts a legacy Blacksky Only post through the repo', async () => {
    const result = setup(LEGACY_POST)

    await act(async () => {
      await result.current[0]()
    })

    expect(mockRequests).toEqual([])
    expect(mockRepoCall).toHaveBeenCalledWith(expect.anything(), {
      uri: LEGACY_POST,
      cid: CID,
      via: undefined,
    })
  })
})
