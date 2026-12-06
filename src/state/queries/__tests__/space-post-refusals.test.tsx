import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook} from '@testing-library/react-native'

import {useBookmarkMutation} from '#/state/queries/bookmarks/useBookmarkMutation'
import {usePinnedPostMutation} from '#/state/queries/pinned-post'
import {app} from '#/lexicons'

// Flush mutation state inside act rather than on a timer after it.
notifyManager.setScheduler(fn => fn())

const mockCall = jest.fn()
const mockProfileUpdate = jest.fn()

jest.mock('@lingui/react', () => ({
  useLingui: () => ({_: (value: unknown) => value}),
}))
jest.mock('#/components/Toast', () => ({show: jest.fn()}))
jest.mock('#/state/session', () => ({
  useAppviewClient: () => ({call: mockCall}),
  useSession: () => ({currentAccount: {did: 'did:plc:me'}}),
}))
jest.mock('#/state/queries/profile', () => ({
  useProfileUpdateMutation: () => ({mutateAsync: mockProfileUpdate}),
}))

const SPACE_POST =
  'at:space/did:plc:community/community.blacksky.feed/blacksky/did:plc:me/app.bsky.feed.post/3kspace'
const PUBLIC_POST = 'at://did:plc:me/app.bsky.feed.post/3kpost'

function render<T>(hook: () => T) {
  const queryClient = new QueryClient({
    defaultOptions: {mutations: {retry: false}},
  })
  return renderHook(hook, {
    wrapper: ({children}) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  }).result
}

describe('space posts stay out of public-only features', () => {
  beforeEach(() => {
    mockCall.mockReset().mockResolvedValue({})
    mockProfileUpdate.mockReset()
  })

  it('refuses to bookmark a space post', async () => {
    const result = render(() => useBookmarkMutation())

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          action: 'create',
          post: {uri: SPACE_POST, cid: 'bafy'} as never,
        }),
      ).rejects.toThrow('cannot be saved')
    })

    expect(mockCall).not.toHaveBeenCalled()
  })

  it('still bookmarks a public post', async () => {
    const result = render(() => useBookmarkMutation())

    await act(async () => {
      await result.current.mutateAsync({
        action: 'create',
        post: {uri: PUBLIC_POST, cid: 'bafy'} as never,
      })
    })

    expect(mockCall).toHaveBeenCalledWith(app.bsky.bookmark.createBookmark, {
      uri: PUBLIC_POST,
      cid: 'bafy',
    })
  })

  it('refuses to pin a space post', async () => {
    const result = render(() => usePinnedPostMutation())

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          postUri: SPACE_POST,
          postCid: 'bafy',
          action: 'pin',
        }),
      ).rejects.toThrow('cannot be pinned')
    })

    expect(mockCall).not.toHaveBeenCalled()
    expect(mockProfileUpdate).not.toHaveBeenCalled()
  })
})
