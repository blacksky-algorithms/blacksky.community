// The repo-wide stub of this module cannot encode a space write body.
jest.unmock('multiformats/cid')

import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook} from '@testing-library/react-native'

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

const MUTUALS = 'at:space/did:plc:author/community.blacksky.audience/mutuals'
const AUDIENCE_POST = `${MUTUALS}/did:plc:author/app.bsky.feed.post/3kpost`
const AUDIENCE_REPOST = `${MUTUALS}/did:plc:me/app.bsky.feed.repost/3krepost`
const OTHER_SPACE_POSTS = [
  'at:space/did:plc:other/community.blacksky.feed/private/did:plc:author/app.bsky.feed.post/3kpost',
  'at://did:plc:other/space/community.blacksky.feed/private/did:plc:author/app.bsky.feed.post/3kpost',
  'at://did:plc:author/space/community.blacksky.audience/mutuals/did:plc:author/app.bsky.feed.post/3kpost',
]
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

describe('usePostRepostMutationQueue on posts for an audience', () => {
  beforeEach(() => {
    mockRequests.length = 0
    mockRepoCall.mockReset().mockResolvedValue({uri: 'at://repost'})
  })

  it('reposts a post for an audience inside its space, never in public', async () => {
    const result = setup(AUDIENCE_POST)

    await act(async () => {
      await result.current[0]()
    })

    expect(mockRepoCall).not.toHaveBeenCalled()
    expect(mockRequests).toEqual([
      {
        path: '/xrpc/com.atproto.space.createRecord',
        body: expect.objectContaining({
          space: MUTUALS,
          repo: 'did:plc:me',
          collection: 'app.bsky.feed.repost',
          record: expect.objectContaining({
            $type: 'app.bsky.feed.repost',
            subject: {uri: AUDIENCE_POST, cid: CID},
          }),
        }),
      },
    ])
  })

  it('undoes that repost inside its space', async () => {
    const result = setup(AUDIENCE_POST, AUDIENCE_REPOST)

    await act(async () => {
      await result.current[1]()
    })

    expect(mockRepoCall).not.toHaveBeenCalled()
    expect(mockRequests).toEqual([
      {
        path: '/xrpc/com.atproto.space.deleteRecord',
        body: {
          space: MUTUALS,
          repo: 'did:plc:me',
          collection: 'app.bsky.feed.repost',
          rkey: '3krepost',
        },
      },
    ])
  })

  it.each(OTHER_SPACE_POSTS)(
    'refuses to repost %s, which is no post for an audience',
    async uri => {
      const result = setup(uri)

      await act(async () => {
        await expect(result.current[0]()).rejects.toThrow('cannot be reposted')
      })

      expect(mockRequests).toEqual([])
      expect(mockRepoCall).not.toHaveBeenCalled()
    },
  )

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
