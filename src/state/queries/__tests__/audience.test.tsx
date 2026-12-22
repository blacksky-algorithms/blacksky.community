import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook, waitFor} from '@testing-library/react-native'

import {
  audienceAppRuleQueryKey,
  findAllProfilesInQueryData,
  mutualsSpaceQueryKey,
  useAudienceAppRuleQuery,
  useAudienceAppsQuery,
  useDeleteMutualsSpaceMutation,
  useMutualsQuery,
  useMutualsSpaceQuery,
  useRevokeAudienceAppMutation,
} from '#/state/queries/audience'

notifyManager.setScheduler(fn => fn())

const ME = 'did:plc:me'
const SPACE = `at:space/${ME}/community.blacksky.audience/mutuals`
const BOB = {did: 'did:plc:bob', handle: 'bob.test'}
const CAROL = {did: 'did:plc:carol', handle: 'carol.test'}

const mockFetchMutuals = jest.fn()
const mockFetchSpace = jest.fn()
const mockDeleteSpace = jest.fn()
const mockFetchApps = jest.fn()
const mockFetchRule = jest.fn()
const mockRevoke = jest.fn()
const TWINKL = {
  clientId: 'https://twinkl.social/client.json',
  grantedAt: '2027-05-23T00:00:00.000Z',
}
const MU = {
  clientId: 'https://mu.social/client.json',
  grantedAt: '2027-05-23T00:00:00.000Z',
}
let mockDid: string | undefined = ME
const mockAppview = {name: 'appview'}
const mockPds = {name: 'pds'}

jest.mock('#/lib/api/audience', () => ({
  fetchMutuals: (...args: unknown[]) => mockFetchMutuals(...args),
  fetchAudienceSpace: (...args: unknown[]) => mockFetchSpace(...args),
  fetchAudienceApps: (...args: unknown[]) => mockFetchApps(...args),
  fetchAudienceAppRule: (...args: unknown[]) => mockFetchRule(...args),
  revokeAudienceApp: (...args: unknown[]) => mockRevoke(...args),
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

  it('reads the apps that may read a page at a time', async () => {
    mockFetchApps
      .mockResolvedValueOnce({cursor: TWINKL.clientId, apps: [TWINKL]})
      .mockResolvedValueOnce({apps: [MU]})
    const {result} = render(() => useAudienceAppsQuery())

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.hasNextPage).toBe(true)
    await act(() => result.current.fetchNextPage())

    expect(mockFetchApps.mock.calls).toEqual([
      [mockAppview, {limit: 50, cursor: undefined}],
      [mockAppview, {limit: 50, cursor: TWINKL.clientId}],
    ])
    expect(result.current.hasNextPage).toBe(false)
    expect(result.current.data?.pages.flatMap(page => page.apps)).toEqual([
      TWINKL,
      MU,
    ])
  })

  it('reads the account’s own rule for apps from its own host', async () => {
    const rule = {block: [MU.clientId], createdAt: MU.grantedAt}
    mockFetchSpace.mockResolvedValue(SPACE)
    mockFetchRule.mockResolvedValue(rule)
    const {result} = render(() => useAudienceAppRuleQuery())

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(result.current.data).toEqual(rule)
    expect(mockFetchRule).toHaveBeenCalledWith(mockPds, SPACE)
  })

  it('asks for no rule, and makes no space, for an account without one', async () => {
    mockFetchSpace.mockResolvedValue(undefined)
    const space = render(() => useMutualsSpaceQuery())
    const {result} = render(() => useAudienceAppRuleQuery())
    await waitFor(() => expect(space.result.current.isSuccess).toBe(true))
    await waitFor(() => expect(mockFetchSpace).toHaveBeenCalledTimes(2))

    expect(result.current.fetchStatus).toBe('idle')
    expect(result.current.isLoading).toBe(false)
    await act(() => result.current.refetch())
    expect(result.current.data).toBeNull()
    expect(mockFetchRule).not.toHaveBeenCalled()

    const revoke = render(() => useRevokeAudienceAppMutation())
    await waitFor(() => expect(mockFetchSpace).toHaveBeenCalledTimes(3))
    await expect(
      act(() => revoke.result.current.mutateAsync(TWINKL.clientId)),
    ).rejects.toThrow('no Mutuals posts')
    expect(mockRevoke).not.toHaveBeenCalled()
  })

  it('asks for neither apps nor a rule while nobody is signed in', () => {
    mockDid = undefined
    render(() => useAudienceAppsQuery())
    render(() => useAudienceAppRuleQuery())

    expect(mockFetchApps).not.toHaveBeenCalled()
    expect(mockFetchRule).not.toHaveBeenCalled()
    expect(mockFetchSpace).not.toHaveBeenCalled()
  })

  it('revokes an app on the account’s own host and keeps the rule that results', async () => {
    const rule = {block: [TWINKL.clientId], createdAt: TWINKL.grantedAt}
    mockFetchSpace.mockResolvedValue(SPACE)
    mockFetchRule.mockResolvedValue(null)
    mockRevoke.mockResolvedValue(rule)
    const {result, queryClient} = render(() => ({
      rule: useAudienceAppRuleQuery(),
      revoke: useRevokeAudienceAppMutation(),
    }))
    await waitFor(() => expect(result.current.rule.isSuccess).toBe(true))
    expect(result.current.rule.data).toBeNull()

    await act(() => result.current.revoke.mutateAsync(TWINKL.clientId))

    expect(mockRevoke).toHaveBeenCalledWith(mockPds, SPACE, TWINKL.clientId)
    expect(
      queryClient.getQueryData(audienceAppRuleQueryKey(ME, SPACE)),
    ).toEqual(rule)
    await waitFor(() => expect(result.current.rule.data).toEqual(rule))
    expect(mockFetchApps).not.toHaveBeenCalled()
  })

  it('keeps the rule it knows when the app cannot be revoked', async () => {
    const rule = {block: [MU.clientId], createdAt: MU.grantedAt}
    mockFetchSpace.mockResolvedValue(SPACE)
    mockFetchRule.mockResolvedValue(rule)
    mockRevoke.mockRejectedValue(new Error('the host is away'))
    const {result, queryClient} = render(() => ({
      rule: useAudienceAppRuleQuery(),
      revoke: useRevokeAudienceAppMutation(),
    }))
    await waitFor(() => expect(result.current.rule.isSuccess).toBe(true))

    await expect(
      act(() => result.current.revoke.mutateAsync(TWINKL.clientId)),
    ).rejects.toThrow('the host is away')
    expect(
      queryClient.getQueryData(audienceAppRuleQueryKey(ME, SPACE)),
    ).toEqual(rule)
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
