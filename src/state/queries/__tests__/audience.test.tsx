import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook, waitFor} from '@testing-library/react-native'

import {
  findAllProfilesInQueryData,
  mutualsSpaceQueryKey,
  useDeleteMutualsSpaceMutation,
  useMutualsQuery,
  useMutualsSpaceQuery,
} from '#/state/queries/audience'

notifyManager.setScheduler(fn => fn())

const ME = 'did:plc:me'
const SPACE = `at:space/${ME}/community.blacksky.audience/mutuals`
const BOB = {did: 'did:plc:bob', handle: 'bob.test'}
const CAROL = {did: 'did:plc:carol', handle: 'carol.test'}

const mockFetchMutuals = jest.fn()
const mockFetchSpace = jest.fn()
const mockDeleteSpace = jest.fn()
let mockDid: string | undefined = ME
const mockAppview = {name: 'appview'}
const mockPds = {name: 'pds'}

jest.mock('#/lib/api/audience', () => ({
  fetchMutuals: (...args: unknown[]) => mockFetchMutuals(...args),
  fetchAudienceSpace: (...args: unknown[]) => mockFetchSpace(...args),
}))
jest.mock('#/lib/api/space-write', () => ({
  spaceDeleteSpace: (...args: unknown[]) => mockDeleteSpace(...args),
}))
jest.mock('#/state/session', () => ({
  useAppviewClient: () => mockAppview,
  usePdsClient: () => mockPds,
  useSession: () => ({currentAccount: mockDid ? {did: mockDid} : undefined}),
}))

function render<T>(hook: () => T) {
  const queryClient = new QueryClient({
    defaultOptions: {queries: {retry: false}, mutations: {retry: false}},
  })
  const {result} = renderHook(hook, {
    wrapper: ({children}) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  })
  return {result, queryClient}
}

describe('audience queries', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockDid = ME
  })

  it('reads the mutuals a page at a time, and finds them for the follow button', async () => {
    mockFetchMutuals
      .mockResolvedValueOnce({count: 2, cursor: 'next', mutuals: [BOB]})
      .mockResolvedValueOnce({mutuals: [CAROL]})
    const {result, queryClient} = render(() => useMutualsQuery('o'))

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.hasNextPage).toBe(true)
    await act(() => result.current.fetchNextPage())

    expect(mockFetchMutuals.mock.calls).toEqual([
      [mockAppview, {q: 'o', limit: 50, cursor: undefined}],
      [mockAppview, {q: 'o', limit: 50, cursor: 'next'}],
    ])
    expect(result.current.hasNextPage).toBe(false)
    expect([...findAllProfilesInQueryData(queryClient, CAROL.did)]).toEqual([
      CAROL,
    ])
    expect([...findAllProfilesInQueryData(queryClient, ME)]).toEqual([])
  })

  it('asks nothing while nobody is signed in', () => {
    mockDid = undefined
    render(() => useMutualsQuery())
    render(() => useMutualsSpaceQuery())

    expect(mockFetchMutuals).not.toHaveBeenCalled()
    expect(mockFetchSpace).not.toHaveBeenCalled()
  })

  it.each([
    [SPACE, SPACE],
    [undefined, null],
  ])('knows the account’s own space: %s', async (found, known) => {
    mockFetchSpace.mockResolvedValue(found)
    const {result} = render(() => useMutualsSpaceQuery())

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(result.current.data).toBe(known)
    expect(mockFetchSpace).toHaveBeenCalledWith(mockAppview, ME)
  })

  it('deletes the space on the account’s own host and forgets what was read', async () => {
    mockDeleteSpace.mockResolvedValue(undefined)
    const {result, queryClient} = render(() => useDeleteMutualsSpaceMutation())
    queryClient.setQueryData(mutualsSpaceQueryKey(ME), SPACE)
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries')

    await act(() => result.current.mutateAsync(SPACE))

    expect(mockDeleteSpace).toHaveBeenCalledWith(mockPds, SPACE)
    expect(queryClient.getQueryData(mutualsSpaceQueryKey(ME))).toBeNull()
    expect(invalidate).toHaveBeenCalledWith()
  })

  it('keeps what it knows when the host refuses', async () => {
    mockDeleteSpace.mockRejectedValue(new Error('no'))
    const {result, queryClient} = render(() => useDeleteMutualsSpaceMutation())
    queryClient.setQueryData(mutualsSpaceQueryKey(ME), SPACE)

    await expect(act(() => result.current.mutateAsync(SPACE))).rejects.toThrow(
      'no',
    )
    expect(queryClient.getQueryData(mutualsSpaceQueryKey(ME))).toBe(SPACE)
  })
})
