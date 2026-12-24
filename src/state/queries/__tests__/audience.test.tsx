import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook, waitFor} from '@testing-library/react-native'

import {type CloseFriendChoice} from '#/lib/api/audience'
import {
  audienceAppRuleQueryKey,
  audienceSpaceQueryKey,
  closeFriendsLeftQueryKey,
  closeFriendsQueryKey,
  findAllProfilesInQueryData,
  mutualsSpaceQueryKey,
  useAudienceAppRuleQuery,
  useAudienceAppsQuery,
  useAudiencePermittedQuery,
  useAudienceSpaceQuery,
  useAudienceSupportedQuery,
  useChooseCloseFriendsMutation,
  useCloseFriendsLeftQuery,
  useCloseFriendsQuery,
  useDeleteAudienceSpaceMutation,
  useDeleteMutualsSpaceMutation,
  useLeaveCloseFriendsMutation,
  useMutualsQuery,
  useMutualsSpaceQuery,
  useRememberedAudience,
  useRevokeAudienceAppMutation,
} from '#/state/queries/audience'

notifyManager.setScheduler(fn => fn())

const onlyMutuals = () =>
  mockFetchSpace.mockImplementation((_client, _did, audience) =>
    Promise.resolve(audience === 'mutuals' ? SPACE : undefined),
  )

const ME = 'did:plc:me'
const SPACE = `at:space/${ME}/community.blacksky.audience/mutuals`
const CHOSEN = `at:space/${ME}/community.blacksky.audience/close-friends`
const LISTS = `at:space/${ME}/community.blacksky.audience/lists`
const BOB = {did: 'did:plc:bob', handle: 'bob.test'}
const CAROL = {did: 'did:plc:carol', handle: 'carol.test'}

const mockFetchMutuals = jest.fn()
const mockFetchSpace = jest.fn()
const mockDeleteSpace = jest.fn()
const mockSupported = jest.fn()
const mockPermitted = jest.fn()
const mockFetchApps = jest.fn()
const mockFetchRule = jest.fn()
const mockRevoke = jest.fn()
const mockKeepRule = jest.fn()
const mockEnsure = jest.fn()
const mockFetchCloseFriends = jest.fn()
const mockAdd = jest.fn()
const mockRemove = jest.fn()
const mockLeave = jest.fn()
const mockFetchLeft = jest.fn()
const mockSetLeft = jest.fn()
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
  keepAudienceAppRule: (...args: unknown[]) => mockKeepRule(...args),
  ensureAudienceSpace: (...args: unknown[]) => mockEnsure(...args),
  fetchCloseFriends: (...args: unknown[]) => mockFetchCloseFriends(...args),
  addCloseFriend: (...args: unknown[]) => mockAdd(...args),
  removeCloseFriend: (...args: unknown[]) => mockRemove(...args),
  leaveCloseFriends: (...args: unknown[]) => mockLeave(...args),
  fetchCloseFriendsLeft: (...args: unknown[]) => mockFetchLeft(...args),
  closeFriendsOffered: () => mockCloseFriendsOffered,
  AUDIENCE_SPACE_TYPE: 'community.blacksky.audience',
  MUTUALS: 'mutuals',
  CLOSE_FRIENDS: 'close-friends',
  LISTS: 'lists',
  SHARED_AUDIENCES: ['mutuals', 'close-friends'],
}))
jest.mock('#/state/cache/audience-left', () => ({
  setCloseFriendsLeft: (...args: unknown[]) => mockSetLeft(...args),
}))
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    features: {
      AudienceCloseFriendsEnable: 'audience:closeFriends:enable',
      enabled: () => false,
    },
  }),
}))
jest.mock('#/lib/api/space-write', () => ({
  spaceDeleteSpace: (...args: unknown[]) => mockDeleteSpace(...args),
  spacesSupported: (...args: unknown[]) => mockSupported(...args),
  spacesPermitted: (...args: unknown[]) => mockPermitted(...args),
}))
let mockCloseFriendsOffered = true
let mockStored: string | undefined
const mockStore = jest.fn()
const mockStoredAt = jest.fn()
jest.mock('#/storage', () => ({
  account: {name: 'account'},
  useStorage: (store: unknown, scopes: unknown[]) => {
    mockStoredAt(store, scopes)
    return [mockStored, mockStore]
  },
}))
jest.mock('#/state/session', () => ({
  useAppviewClient: () => mockAppview,
  usePdsClient: () => mockPds,
  useSession: () => ({currentAccount: mockDid ? {did: mockDid} : undefined}),
}))

const newQueryClient = () =>
  new QueryClient({
    defaultOptions: {queries: {retry: false}, mutations: {retry: false}},
  })

function render<T>(hook: () => T, queryClient = newQueryClient()) {
  const {result, unmount} = renderHook(hook, {
    wrapper: ({children}) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  })
  return {result, queryClient, unmount}
}

describe('audience queries', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    for (const mock of [
      mockFetchMutuals,
      mockFetchSpace,
      mockDeleteSpace,
      mockFetchApps,
      mockFetchRule,
      mockRevoke,
      mockKeepRule,
      mockEnsure,
      mockFetchCloseFriends,
      mockAdd,
      mockRemove,
      mockLeave,
      mockFetchLeft,
      mockPermitted,
    ]) {
      mock.mockReset()
    }
    mockPermitted.mockResolvedValue(true)
    mockDid = ME
    mockStored = undefined
    mockCloseFriendsOffered = true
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
    expect(mockFetchSpace).toHaveBeenCalledWith(mockAppview, ME, 'mutuals')
  })

  it('deletes the space on the account’s own host and forgets what was read', async () => {
    mockDeleteSpace.mockResolvedValue(undefined)
    const {result, queryClient} = render(() => useDeleteMutualsSpaceMutation())
    queryClient.setQueryData(mutualsSpaceQueryKey(ME), SPACE)
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries')

    await act(() => result.current.mutateAsync(SPACE))

    expect(mockFetchSpace.mock.calls).toEqual([
      [mockAppview, ME, 'close-friends'],
    ])
    expect(mockKeepRule).toHaveBeenCalledWith(mockPds, SPACE, [])
    expect(mockDeleteSpace).toHaveBeenCalledWith(mockPds, SPACE)
    expect(queryClient.getQueryData(mutualsSpaceQueryKey(ME))).toBeNull()
    expect(invalidate).toHaveBeenCalledWith()
  })

  it.each([
    ['mutuals', SPACE, 'close-friends', CHOSEN],
    ['close-friends', CHOSEN, 'mutuals', SPACE],
  ] as const)(
    'gives the space that stays the rule for apps before it deletes the one for %s',
    async (audience, leaving, other, staying) => {
      const order: string[] = []
      mockFetchSpace.mockResolvedValue(staying)
      mockKeepRule.mockImplementation(() => {
        order.push('keep')
        return Promise.resolve()
      })
      mockDeleteSpace.mockImplementation(() => {
        order.push('delete')
        return Promise.resolve()
      })
      const {result, queryClient} = render(() =>
        useDeleteAudienceSpaceMutation(audience),
      )
      queryClient.setQueryData(audienceSpaceQueryKey(ME, audience), leaving)

      await act(() => result.current.mutateAsync(leaving))

      expect(mockFetchSpace.mock.calls).toEqual([[mockAppview, ME, other]])
      expect(mockKeepRule).toHaveBeenCalledWith(mockPds, leaving, [staying])
      expect(order).toEqual(['keep', 'delete'])
      expect(
        queryClient.getQueryData(audienceSpaceQueryKey(ME, audience)),
      ).toBeNull()
    },
  )

  it('has no rule to pass on when no other space is shared', async () => {
    mockFetchSpace.mockResolvedValue(undefined)
    const {result} = render(() => useDeleteMutualsSpaceMutation())

    await act(() => result.current.mutateAsync(SPACE))

    expect(mockKeepRule).toHaveBeenCalledWith(mockPds, SPACE, [])
    expect(mockDeleteSpace).toHaveBeenCalledWith(mockPds, SPACE)
  })

  it('deletes nothing when the rule for apps cannot be passed on', async () => {
    mockFetchSpace.mockResolvedValue(CHOSEN)
    mockKeepRule.mockRejectedValue(new Error('the host is away'))
    const {result, queryClient} = render(() => useDeleteMutualsSpaceMutation())
    queryClient.setQueryData(mutualsSpaceQueryKey(ME), SPACE)

    await expect(act(() => result.current.mutateAsync(SPACE))).rejects.toThrow(
      'the host is away',
    )
    expect(mockDeleteSpace).not.toHaveBeenCalled()
    expect(queryClient.getQueryData(mutualsSpaceQueryKey(ME))).toBe(SPACE)
  })

  it('knows the account’s space for close friends apart from the one for mutuals', async () => {
    mockFetchSpace.mockResolvedValue(CHOSEN)
    const {result, queryClient} = render(() =>
      useAudienceSpaceQuery('close-friends'),
    )

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(mockFetchSpace).toHaveBeenCalledWith(
      mockAppview,
      ME,
      'close-friends',
    )
    expect(
      queryClient.getQueryData(audienceSpaceQueryKey(ME, 'close-friends')),
    ).toBe(CHOSEN)
    expect(queryClient.getQueryData(mutualsSpaceQueryKey(ME))).toBeUndefined()
  })

  it.each([true, false])(
    'asks the account’s own host whether it can hold posts for an audience: %s',
    async supported => {
      mockSupported.mockResolvedValue(supported)
      const {result} = render(() => useAudienceSupportedQuery())

      await waitFor(() => expect(result.current.isSuccess).toBe(true))

      expect(result.current.data).toBe(supported)
      expect(mockSupported).toHaveBeenCalledWith(mockPds)
    },
  )

  it('does not know what the host can do when it could not be asked', async () => {
    mockSupported.mockRejectedValue(new Error('offline'))
    const {result} = render(() => useAudienceSupportedQuery())

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.data).toBeUndefined()
  })

  it('does not ask the host when told not to, or while nobody is signed in', () => {
    render(() => useAudienceSupportedQuery(false))
    mockDid = undefined
    render(() => useAudienceSupportedQuery())

    expect(mockSupported).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'asks the account’s own pds whether this sign-in was granted its audience spaces: %s',
    async permitted => {
      mockPermitted.mockResolvedValue(permitted)
      const {result} = render(() => useAudiencePermittedQuery())

      await waitFor(() => expect(result.current.isSuccess).toBe(true))

      expect(result.current.data).toBe(permitted)
      expect(mockPermitted).toHaveBeenCalledWith(
        mockPds,
        'community.blacksky.audience',
      )
    },
  )

  it('does not know what the sign-in was granted when the pds could not be asked', async () => {
    mockPermitted.mockRejectedValue(new Error('offline'))
    const {result} = render(() => useAudiencePermittedQuery())

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.data).toBeUndefined()
  })

  it('does not ask what the sign-in was granted when told not to, or while nobody is signed in', () => {
    render(() => useAudiencePermittedQuery(false))
    mockDid = undefined
    render(() => useAudiencePermittedQuery())

    expect(mockPermitted).not.toHaveBeenCalled()
  })

  it('asks again each time after a refusal, since the next sign-in may be granted it', async () => {
    mockPermitted.mockResolvedValue(false)
    const first = render(() => useAudiencePermittedQuery())
    await waitFor(() => expect(first.result.current.data).toBe(false))
    first.unmount()

    mockPermitted.mockResolvedValue(true)
    const second = render(() => useAudiencePermittedQuery(), first.queryClient)

    expect(second.result.current.data).toBe(false)
    await waitFor(() => expect(second.result.current.data).toBe(true))
    expect(mockPermitted).toHaveBeenCalledTimes(2)
  })

  it('does not ask again within the hour once the sign-in is known to be granted it', async () => {
    mockPermitted.mockResolvedValue(true)
    const first = render(() => useAudiencePermittedQuery())
    await waitFor(() => expect(first.result.current.data).toBe(true))
    first.unmount()

    const second = render(() => useAudiencePermittedQuery(), first.queryClient)

    expect(second.result.current.data).toBe(true)
    expect(mockPermitted).toHaveBeenCalledTimes(1)
  })

  it('starts a post for the public, and forgets nothing, when the sign-in was not granted the permission', async () => {
    mockStored = 'mutuals'
    mockSupported.mockResolvedValue(true)
    mockPermitted.mockResolvedValue(false)
    const {result} = render(() => useRememberedAudience())

    await waitFor(() => expect(result.current.permitted).toBe(false))

    expect(result.current.remembered).toBe('public')
    expect(mockStore).not.toHaveBeenCalled()
  })

  it('does not ask what the sign-in was granted on a pds that cannot hold the post', async () => {
    mockSupported.mockResolvedValue(false)
    const {result} = render(() => useRememberedAudience())

    await waitFor(() => expect(result.current.supported).toBe(false))

    expect(result.current.permitted).toBeUndefined()
    expect(mockPermitted).not.toHaveBeenCalled()
  })

  it('starts a post for the public until an audience is chosen', async () => {
    mockSupported.mockResolvedValue(true)
    const {result} = render(() => useRememberedAudience())

    await waitFor(() => expect(result.current.supported).toBe(true))

    expect(result.current.remembered).toBe('public')
    expect(mockStoredAt).toHaveBeenCalledWith({name: 'account'}, [
      ME,
      'lastAudience',
    ])
    expect(mockStore).not.toHaveBeenCalled()
  })

  it('starts a post where the last one went, on a PDS that holds it', async () => {
    mockStored = 'closeFriends'
    mockSupported.mockResolvedValue(true)
    const {result} = render(() => useRememberedAudience())

    // It was kept on a PDS that held it, so the post never shows as public first.
    expect(result.current.remembered).toBe('closeFriends')
    await waitFor(() => expect(result.current.supported).toBe(true))

    expect(result.current.remembered).toBe('closeFriends')
    expect(mockStore).not.toHaveBeenCalled()
  })

  it('starts a post for the public while close friends are not offered, and forgets nothing', async () => {
    mockStored = 'closeFriends'
    mockCloseFriendsOffered = false
    mockSupported.mockResolvedValue(true)
    const {result} = render(() => useRememberedAudience())

    await waitFor(() => expect(result.current.supported).toBe(true))

    expect(result.current.remembered).toBe('public')
    expect(mockStore).not.toHaveBeenCalled()
  })

  it('starts a post for the public, and forgets the audience, on a PDS that no longer holds it', async () => {
    mockStored = 'mutuals'
    mockSupported.mockResolvedValue(false)
    const {result} = render(() => useRememberedAudience())

    await waitFor(() => expect(result.current.supported).toBe(false))

    expect(result.current.remembered).toBe('public')
    expect(mockStore.mock.calls).toEqual([['public']])
  })

  it('keeps an audience only once the PDS is known to hold it', async () => {
    let answer: (supported: boolean) => void = () => {}
    mockSupported.mockReturnValue(
      new Promise<boolean>(resolve => (answer = resolve)),
    )
    const {result} = render(() => useRememberedAudience())

    act(() => result.current.remember('mutuals'))
    expect(mockStore).not.toHaveBeenCalled()
    act(() => result.current.remember('public'))
    expect(mockStore.mock.calls).toEqual([['public']])

    act(() => answer(true))
    await waitFor(() => expect(result.current.supported).toBe(true))
    act(() => result.current.remember('mutuals'))

    expect(mockStore.mock.calls).toEqual([['public'], ['mutuals']])
  })

  it('keeps no audience on a PDS that cannot hold it, or one that could not be asked', async () => {
    mockSupported.mockResolvedValue(false)
    const unsupported = render(() => useRememberedAudience())
    await waitFor(() =>
      expect(unsupported.result.current.supported).toBe(false),
    )
    act(() => unsupported.result.current.remember('closeFriends'))

    mockSupported.mockRejectedValue(new Error('offline'))
    const unknown = render(() => useRememberedAudience())
    await waitFor(() => expect(mockSupported).toHaveBeenCalledTimes(2))
    act(() => unknown.result.current.remember('mutuals'))

    expect(mockStore).not.toHaveBeenCalled()
  })

  it('does not ask the PDS when told not to, and keeps what it holds', () => {
    mockStored = 'mutuals'
    const {result} = render(() => useRememberedAudience(false))

    expect(mockSupported).not.toHaveBeenCalled()
    expect(result.current.remembered).toBe('mutuals')
    expect(mockStore).not.toHaveBeenCalled()
  })

  it('keeps what it holds when the PDS could not be asked', async () => {
    mockStored = 'mutuals'
    mockSupported.mockRejectedValue(new Error('offline'))
    const {result} = render(() => useRememberedAudience())

    await waitFor(() => expect(mockSupported).toHaveBeenCalled())

    expect(result.current.remembered).toBe('mutuals')
    expect(mockStore).not.toHaveBeenCalled()
  })

  it('does not ask for a space it was told to leave alone', () => {
    const {result} = render(() => useAudienceSpaceQuery('close-friends', false))

    expect(result.current.fetchStatus).toBe('idle')
    expect(mockFetchSpace).not.toHaveBeenCalled()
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
    onlyMutuals()
    mockFetchRule.mockResolvedValue(rule)
    const {result} = render(() => useAudienceAppRuleQuery())

    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(result.current.data).toEqual(rule)
    expect(mockFetchRule).toHaveBeenCalledWith(mockPds, [SPACE])
    expect(mockFetchSpace.mock.calls).toEqual([
      [mockAppview, ME, 'mutuals'],
      [mockAppview, ME, 'close-friends'],
    ])
  })

  it('asks for no rule, and makes no space, for an account without one', async () => {
    mockFetchSpace.mockResolvedValue(undefined)
    const space = render(() => useMutualsSpaceQuery())
    const {result} = render(() => useAudienceAppRuleQuery())
    await waitFor(() => expect(space.result.current.isSuccess).toBe(true))
    await waitFor(() => expect(mockFetchSpace).toHaveBeenCalledTimes(3))

    expect(result.current.fetchStatus).toBe('idle')
    expect(result.current.isLoading).toBe(false)
    await act(() => result.current.refetch())
    expect(result.current.data).toBeNull()
    expect(mockFetchRule).not.toHaveBeenCalled()

    const revoke = render(() => useRevokeAudienceAppMutation())
    await waitFor(() => expect(mockFetchSpace).toHaveBeenCalledTimes(5))
    await expect(
      act(() => revoke.result.current.mutateAsync(TWINKL.clientId)),
    ).rejects.toThrow('There are no posts to protect yet')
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
    onlyMutuals()
    mockFetchRule.mockResolvedValue(null)
    mockRevoke.mockResolvedValue(rule)
    const {result, queryClient} = render(() => ({
      rule: useAudienceAppRuleQuery(),
      revoke: useRevokeAudienceAppMutation(),
    }))
    await waitFor(() => expect(result.current.rule.isSuccess).toBe(true))
    expect(result.current.rule.data).toBeNull()

    await act(() => result.current.revoke.mutateAsync(TWINKL.clientId))

    expect(mockRevoke).toHaveBeenCalledWith(mockPds, [SPACE], TWINKL.clientId)
    expect(
      queryClient.getQueryData(audienceAppRuleQueryKey(ME, [SPACE])),
    ).toEqual(rule)
    await waitFor(() => expect(result.current.rule.data).toEqual(rule))
    expect(mockFetchApps).not.toHaveBeenCalled()
  })

  it('keeps the rule it knows when the app cannot be revoked', async () => {
    const rule = {block: [MU.clientId], createdAt: MU.grantedAt}
    onlyMutuals()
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
      queryClient.getQueryData(audienceAppRuleQueryKey(ME, [SPACE])),
    ).toEqual(rule)
  })

  it.each<[string, string | undefined, string[]]>([
    ['both spaces', CHOSEN, [SPACE, CHOSEN]],
    ['the one space there is', undefined, [SPACE]],
  ])(
    'keeps one rule for apps across %s, whether or not close friends are still offered',
    async (_name, chosen, spaces) => {
      const rule = {block: [TWINKL.clientId], createdAt: TWINKL.grantedAt}
      mockFetchSpace.mockImplementation((_client, _did, audience) =>
        Promise.resolve(audience === 'mutuals' ? SPACE : chosen),
      )
      mockFetchRule.mockResolvedValue(null)
      mockRevoke.mockResolvedValue(rule)
      const {result, queryClient} = render(() => ({
        rule: useAudienceAppRuleQuery(),
        revoke: useRevokeAudienceAppMutation(),
      }))
      await waitFor(() => expect(result.current.rule.isSuccess).toBe(true))

      await act(() => result.current.revoke.mutateAsync(TWINKL.clientId))

      expect(mockFetchRule).toHaveBeenCalledWith(mockPds, spaces)
      expect(mockRevoke).toHaveBeenCalledWith(mockPds, spaces, TWINKL.clientId)
      expect(
        queryClient.getQueryData(audienceAppRuleQueryKey(ME, spaces)),
      ).toEqual(rule)
    },
  )

  it('reads no rule until it knows every space the rule may be in', async () => {
    let known: (space: string) => void = () => {}
    mockFetchSpace.mockImplementation((_client, _did, audience) =>
      audience === 'mutuals'
        ? Promise.resolve(SPACE)
        : new Promise<string>(resolve => (known = resolve)),
    )
    mockFetchRule.mockResolvedValue(null)
    const {result} = render(() => useAudienceAppRuleQuery())
    await waitFor(() => expect(mockFetchSpace).toHaveBeenCalledTimes(2))

    expect(result.current.fetchStatus).toBe('idle')
    expect(mockFetchRule).not.toHaveBeenCalled()

    await act(() => Promise.resolve(known(CHOSEN)))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(mockFetchRule).toHaveBeenCalledWith(mockPds, [SPACE, CHOSEN])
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

  const choice = (
    actor: typeof BOB,
    closeFriend: boolean,
    record?: string,
  ): CloseFriendChoice => ({
    actor: actor as CloseFriendChoice['actor'],
    closeFriend,
    ...(record ? {record} : {}),
  })

  it('reads the mutuals and who among them is chosen, and finds them for the follow button', async () => {
    mockFetchCloseFriends
      .mockResolvedValueOnce({
        count: 1,
        cursor: 'next',
        mutuals: [choice(BOB, true, 'r')],
      })
      .mockResolvedValueOnce({mutuals: [choice(CAROL, false)]})
    const {result, queryClient} = render(() => useCloseFriendsQuery('o'))

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.hasNextPage).toBe(true)
    await act(() => result.current.fetchNextPage())

    expect(mockFetchCloseFriends.mock.calls).toEqual([
      [mockAppview, {q: 'o', limit: 50, cursor: undefined}],
      [mockAppview, {q: 'o', limit: 50, cursor: 'next'}],
    ])
    expect(result.current.hasNextPage).toBe(false)
    expect([...findAllProfilesInQueryData(queryClient, CAROL.did)]).toEqual([
      CAROL,
    ])
  })

  it('asks for no close friends while nobody is signed in', () => {
    mockDid = undefined
    render(() => useCloseFriendsQuery())
    render(() => useCloseFriendsLeftQuery())

    expect(mockFetchCloseFriends).not.toHaveBeenCalled()
    expect(mockFetchLeft).not.toHaveBeenCalled()
  })

  it('chooses close friends in the lists space, made on first use, and shows them chosen at once', async () => {
    mockEnsure.mockResolvedValue(LISTS)
    mockAdd.mockResolvedValue('uri')
    const {result, queryClient} = render(() => useChooseCloseFriendsMutation())
    const [all, search] = [
      closeFriendsQueryKey(ME, ''),
      closeFriendsQueryKey(ME, 'b'),
    ]
    const stale = choice(CAROL, false, 'stale')
    queryClient.setQueryData(all, {
      pages: [{count: 0, mutuals: [choice(BOB, false), stale]}],
      pageParams: [undefined],
    })
    queryClient.setQueryData(search, {
      pages: [{mutuals: [choice(BOB, false)]}],
      pageParams: [undefined],
    })
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries')

    await act(() =>
      result.current.mutateAsync({
        choices: [choice(BOB, false), stale],
        closeFriend: true,
      }),
    )

    expect(mockEnsure).toHaveBeenCalledTimes(1)
    expect(mockEnsure).toHaveBeenCalledWith(mockAppview, mockPds, 'lists')
    expect(mockAdd.mock.calls).toEqual([
      [mockPds, LISTS, BOB],
      [mockPds, LISTS, CAROL],
    ])
    // Carol's record was there already, so only Bob's is one more.
    expect(queryClient.getQueryData(all)).toEqual({
      pages: [
        {count: 1, mutuals: [choice(BOB, true), choice(CAROL, true, 'stale')]},
      ],
      pageParams: [undefined],
    })
    expect(queryClient.getQueryData(search)).toEqual({
      pages: [{count: undefined, mutuals: [choice(BOB, true)]}],
      pageParams: [undefined],
    })
    expect(invalidate).not.toHaveBeenCalled()
  })

  it('stops choosing a close friend by deleting their record', async () => {
    mockEnsure.mockResolvedValue(LISTS)
    const {result, queryClient} = render(() => useChooseCloseFriendsMutation())
    const key = closeFriendsQueryKey(ME, '')
    const chosen = choice(BOB, true, 'r')
    queryClient.setQueryData(key, {
      pages: [{count: 2, mutuals: [chosen, choice(CAROL, true, 'c')]}],
      pageParams: [undefined],
    })

    await act(() =>
      result.current.mutateAsync({choices: [chosen], closeFriend: false}),
    )

    expect(mockRemove.mock.calls).toEqual([[mockPds, LISTS, BOB.did]])
    expect(mockAdd).not.toHaveBeenCalled()
    expect(queryClient.getQueryData(key)).toEqual({
      pages: [
        {count: 1, mutuals: [choice(BOB, false), choice(CAROL, true, 'c')]},
      ],
      pageParams: [undefined],
    })
  })

  it('counts nothing twice when a choice is made again or was never made', async () => {
    mockEnsure.mockResolvedValue(LISTS)
    const {result, queryClient} = render(() => useChooseCloseFriendsMutation())
    const key = closeFriendsQueryKey(ME, '')
    queryClient.setQueryData(key, {
      pages: [
        {count: 1, mutuals: [choice(BOB, true, 'r'), choice(CAROL, false)]},
      ],
      pageParams: [undefined],
    })

    await act(() =>
      result.current.mutateAsync({
        choices: [choice(BOB, true, 'r')],
        closeFriend: true,
      }),
    )
    await act(() =>
      result.current.mutateAsync({
        choices: [choice(CAROL, false)],
        closeFriend: false,
      }),
    )

    expect(
      queryClient.getQueryData<{pages: {count: number}[]}>(key)?.pages[0].count,
    ).toBe(1)
  })

  it('saves one change at a time, in the order they were made', async () => {
    mockEnsure.mockResolvedValue(LISTS)
    let finishAdding = (_uri: string) => {}
    mockAdd.mockReturnValueOnce(
      new Promise<string>(resolve => {
        finishAdding = resolve
      }),
    )
    const {result} = render(() => useChooseCloseFriendsMutation())

    let saves: Promise<unknown>[] = []
    act(() => {
      saves = [
        result.current.mutateAsync({
          choices: [choice(BOB, false)],
          closeFriend: true,
        }),
        result.current.mutateAsync({
          choices: [choice(BOB, true, 'r')],
          closeFriend: false,
        }),
      ]
    })
    await waitFor(() => expect(mockAdd).toHaveBeenCalledTimes(1))
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    expect(mockRemove).not.toHaveBeenCalled()

    await act(async () => {
      finishAdding('uri')
      await Promise.all(saves)
    })
    expect(mockRemove.mock.calls).toEqual([[mockPds, LISTS, BOB.did]])
  })

  it('reads the list again when a choice cannot be saved', async () => {
    mockEnsure.mockResolvedValue(LISTS)
    mockAdd.mockResolvedValueOnce('uri').mockRejectedValueOnce(new Error('no'))
    const {result, queryClient} = render(() => useChooseCloseFriendsMutation())
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries')

    await expect(
      act(() =>
        result.current.mutateAsync({
          choices: [choice(BOB, false), choice(CAROL, false)],
          closeFriend: true,
        }),
      ),
    ).rejects.toThrow('no')

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: ['audience-close-friends', ME],
      }),
    )
  })

  it('saves no choice when the lists space cannot be made', async () => {
    mockEnsure.mockRejectedValue(new Error('RetiredSpace'))
    const {result} = render(() => useChooseCloseFriendsMutation())

    await expect(
      act(() =>
        result.current.mutateAsync({
          choices: [choice(BOB, false)],
          closeFriend: true,
        }),
      ),
    ).rejects.toThrow('RetiredSpace')
    expect(mockAdd).not.toHaveBeenCalled()
  })

  it('reads whose close friends the account left, and finds them for the follow button', async () => {
    mockFetchLeft
      .mockResolvedValueOnce({cursor: 'next', actors: [BOB]})
      .mockResolvedValueOnce({actors: [CAROL]})
    const {result, queryClient} = render(() => useCloseFriendsLeftQuery())

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.hasNextPage).toBe(true)
    await act(() => result.current.fetchNextPage())

    expect(mockFetchLeft.mock.calls).toEqual([
      [mockAppview, {limit: 50, cursor: undefined}],
      [mockAppview, {limit: 50, cursor: 'next'}],
    ])
    expect([...findAllProfilesInQueryData(queryClient, CAROL.did)]).toEqual([
      CAROL,
    ])
  })

  it.each([true, false])(
    'leaves someone’s close friends, or undoes that, and hides or shows their posts at once: %s',
    async left => {
      mockLeave.mockResolvedValue(undefined)
      const {result, queryClient} = render(() => useLeaveCloseFriendsMutation())
      const invalidate = jest.spyOn(queryClient, 'invalidateQueries')

      await act(() => result.current.mutateAsync({owner: BOB.did, left}))

      expect(mockLeave).toHaveBeenCalledWith(mockAppview, BOB.did, left)
      expect(mockSetLeft).toHaveBeenCalledWith(ME, BOB.did, left)
      expect(invalidate).toHaveBeenCalledWith({
        queryKey: closeFriendsLeftQueryKey(ME),
      })
    },
  )

  it('hides nothing when leaving is refused', async () => {
    mockLeave.mockRejectedValue(new Error('no'))
    const {result} = render(() => useLeaveCloseFriendsMutation())

    await expect(
      act(() => result.current.mutateAsync({owner: BOB.did, left: true})),
    ).rejects.toThrow('no')
    expect(mockSetLeft).not.toHaveBeenCalled()
  })
})
