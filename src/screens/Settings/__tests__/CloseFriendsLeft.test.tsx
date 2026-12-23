import {fireEvent, render} from '@testing-library/react-native'

jest.mock('@lingui/react', () => ({
  useLingui: () => ({
    _: (
      message: {message?: string; values?: Record<string, unknown>} | string,
    ) =>
      typeof message === 'string'
        ? message
        : (message.message ?? '').replace(/\{(\w+)\}/g, (_all, name: string) =>
            String(message.values?.[name]),
          ),
  }),
  Trans: ({message, id}: {message?: string; id: string}) => message ?? id,
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({atoms: {text_contrast_medium: {}}}),
}))
let mockEnabled: string[] = []
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    features: {
      AudienceMutualsEnable: 'audience:mutuals:enable',
      AudienceCloseFriendsEnable: 'audience:closeFriends:enable',
      enabled: (flag: string) => mockEnabled.includes(flag),
    },
  }),
}))
jest.mock('#/lib/hooks/useInitialNumToRender', () => ({
  useInitialNumToRender: () => 10,
}))
jest.mock('#/lib/strings/display-names', () => ({
  sanitizeDisplayName: (name: string) => name,
}))
jest.mock('#/lib/strings/handles', () => ({
  sanitizeHandle: (handle: string, prefix = '') => `${prefix}${handle}`,
}))
jest.mock('#/lib/strings/errors', () => ({
  cleanError: (error?: Error | null) => error?.message ?? '',
}))
jest.mock('#/view/screens/NotFound', () => {
  const {View} = require('react-native')
  return {NotFoundScreen: () => <View testID="notFoundView" />}
})
const mockQuery = jest.fn()
const mockLeave = jest.fn()
const mockLeaving: {isPending: boolean; variables?: {owner: string}} = {
  isPending: false,
}
jest.mock('#/state/queries/audience', () => ({
  useCloseFriendsLeftQuery: () => mockQuery(),
  useLeaveCloseFriendsMutation: () => ({mutate: mockLeave, ...mockLeaving}),
}))
jest.mock('#/view/com/util/List', () => {
  const {View} = require('react-native')
  return {
    List: ({
      data,
      renderItem,
      onEndReached,
      onRefresh,
    }: {
      data: unknown[]
      renderItem: (row: {item: unknown; index: number}) => React.ReactNode
      onEndReached: () => void
      onRefresh: () => void
    }) => (
      <View onEndReached={onEndReached} onRefresh={onRefresh} testID="list">
        {data.map((item, index) => renderItem({item, index}))}
      </View>
    ),
  }
})
jest.mock('#/view/com/util/UserAvatar', () => ({UserAvatar: () => null}))
jest.mock('#/components/Button', () => {
  const {Pressable, Text} = require('react-native')
  return {
    Button: ({
      children,
      disabled,
      label,
      onPress,
      testID,
    }: {
      children: React.ReactNode
      disabled?: boolean
      label: string
      onPress: () => void
      testID: string
    }) => (
      <Pressable
        accessibilityHint="Does what its label says"
        accessibilityLabel={label}
        accessibilityRole="button"
        disabled={disabled}
        onPress={onPress}
        testID={testID}>
        {children}
      </Pressable>
    ),
    ButtonIcon: () => null,
    ButtonText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
  }
})
jest.mock('#/components/icons/PeopleRemove2', () => ({}))
jest.mock('#/components/Lists', () => {
  const {Text} = require('react-native')
  return {
    ListFooter: () => null,
    ListMaybePlaceholder: ({
      emptyMessage,
      errorMessage,
      isError,
    }: {
      emptyMessage: string
      errorMessage: string
      isError: boolean
    }) => (
      <Text testID="placeholder">{isError ? errorMessage : emptyMessage}</Text>
    ),
  }
})
jest.mock('#/components/Loader', () => ({Loader: () => null}))
jest.mock('#/components/Layout', () => {
  const {Text, View} = require('react-native')
  const shown = ({children}: {children?: React.ReactNode}) => (
    <View>{children}</View>
  )
  return {
    Screen: shown,
    Header: {
      Outer: shown,
      Content: shown,
      BackButton: () => null,
      Slot: () => null,
      TitleText: ({children}: {children: React.ReactNode}) => (
        <Text>{children}</Text>
      ),
    },
  }
})
const mockToast = jest.fn()
jest.mock('#/components/Toast', () => ({
  show: (...args: unknown[]) => mockToast(...args),
}))
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native')
  return {Text}
})

import {CloseFriendsLeftScreen} from '../CloseFriendsLeft'

const PROPS = {} as React.ComponentProps<typeof CloseFriendsLeftScreen>
const ALICE = {did: 'did:plc:alice', handle: 'alice.test', displayName: 'Alice'}
const HAL = {did: 'did:plc:hal', handle: 'hal.test'}
const answer = (pages?: unknown[], over: Record<string, unknown> = {}) => ({
  data: pages ? {pages} : undefined,
  isLoading: false,
  isFetchingNextPage: false,
  hasNextPage: false,
  fetchNextPage: jest.fn(() => Promise.resolve()),
  error: null as Error | null,
  refetch: jest.fn(() => Promise.resolve()),
  ...over,
})

describe('CloseFriendsLeftScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockEnabled = ['audience:mutuals:enable']
    Object.assign(mockLeaving, {isPending: false, variables: undefined})
  })

  it('is not there, and asks for nothing, for someone who sees no audience posts', () => {
    mockEnabled = ['audience:closeFriends:enable']
    const view = render(<CloseFriendsLeftScreen {...PROPS} />)

    expect(view.getByTestId('notFoundView')).toBeTruthy()
    expect(mockQuery).not.toHaveBeenCalled()
  })

  it('lists those whose close friends the viewer left, page after page', () => {
    mockQuery.mockReturnValue(answer([{actors: [ALICE]}, {actors: [HAL]}]))
    const view = render(<CloseFriendsLeftScreen {...PROPS} />)

    expect(view.getByText('Alice')).toBeTruthy()
    expect(view.getByText('@alice.test')).toBeTruthy()
    // With no name of their own, the handle stands for it.
    expect(view.getByText('hal.test')).toBeTruthy()
    expect(view.getAllByTestId('closeFriendsLeftRow')).toHaveLength(2)
  })

  it('says what leaving means when there is no one', () => {
    mockQuery.mockReturnValue(answer([{actors: []}]))
    const view = render(<CloseFriendsLeftScreen {...PROPS} />)

    expect(view.getByTestId('placeholder').props.children).toContain(
      "You haven't removed yourself from anyone's Close Friends",
    )
    expect(view.queryByTestId('list')).toBeNull()
  })

  it('says what went wrong when the list cannot be read', () => {
    mockQuery.mockReturnValue(
      answer(undefined, {error: new Error('the host is away')}),
    )
    const view = render(<CloseFriendsLeftScreen {...PROPS} />)

    expect(view.getByTestId('placeholder').props.children).toBe(
      'the host is away',
    )
  })

  it('lets someone add the viewer again, and says how it went', () => {
    mockQuery.mockReturnValue(answer([{actors: [ALICE]}]))
    const view = render(<CloseFriendsLeftScreen {...PROPS} />)
    const allow = view.getByTestId('closeFriendsRejoinButton')

    expect(allow.props.accessibilityLabel).toBe(
      'Let @alice.test add you to Close Friends again',
    )
    fireEvent.press(allow)

    expect(mockLeave).toHaveBeenCalledTimes(1)
    const [asked, {onSuccess, onError}] = mockLeave.mock.calls[0] as [
      unknown,
      {onSuccess: () => void; onError: (error: Error) => void},
    ]
    expect(asked).toEqual({owner: ALICE.did, left: false})
    onSuccess()
    expect(mockToast).toHaveBeenLastCalledWith(
      '@alice.test can add you to Close Friends again',
    )
    onError(new Error('the host is away'))
    expect(mockToast).toHaveBeenLastCalledWith('the host is away', {
      type: 'error',
    })
  })

  it('holds only the row that is being changed', () => {
    mockQuery.mockReturnValue(answer([{actors: [ALICE, HAL]}]))
    Object.assign(mockLeaving, {isPending: true, variables: {owner: HAL.did}})
    const view = render(<CloseFriendsLeftScreen {...PROPS} />)

    expect(
      view
        .getAllByTestId('closeFriendsRejoinButton')
        .map(
          button =>
            !!(button.props as {accessibilityState?: {disabled?: boolean}})
              .accessibilityState?.disabled,
        ),
    ).toEqual([false, true])
  })

  it.each([
    ['there is another', {hasNextPage: true}, 1],
    ['there is no other', {}, 0],
    ['one is on its way', {hasNextPage: true, isFetchingNextPage: true}, 0],
    ['the last one failed', {hasNextPage: true, error: new Error('no')}, 0],
  ])('asks for the next page when %s', (_when, over, times) => {
    const left = answer([{actors: [ALICE]}], over)
    mockQuery.mockReturnValue(left)
    const view = render(<CloseFriendsLeftScreen {...PROPS} />)

    fireEvent(view.getByTestId('list'), 'endReached')

    expect(left.fetchNextPage).toHaveBeenCalledTimes(times)
  })

  it('asks again when pulled down', () => {
    const left = answer([{actors: [ALICE]}])
    mockQuery.mockReturnValue(left)
    const view = render(<CloseFriendsLeftScreen {...PROPS} />)

    fireEvent(view.getByTestId('list'), 'refresh')

    expect(left.refetch).toHaveBeenCalledTimes(1)
  })
})
