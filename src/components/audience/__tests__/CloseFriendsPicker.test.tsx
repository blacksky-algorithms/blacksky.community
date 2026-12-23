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
jest.mock('#/lib/api/audience', () => ({MAX_CLOSE_FRIENDS: 3}))
jest.mock('#/lib/api/space-write', () => ({
  SpacePermissionError: class SpacePermissionError extends Error {},
}))
jest.mock('#/lib/hooks/useDebouncedValue', () => ({
  useDebouncedValue: (value: string) => value,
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
const mockQuery = jest.fn()
const mockChoose = jest.fn()
let mockPending = false
jest.mock('#/state/queries/audience', () => ({
  useCloseFriendsQuery: (q?: string) => mockQuery(q),
  useChooseCloseFriendsMutation: () => ({
    mutate: mockChoose,
    isPending: mockPending,
  }),
}))
type ListProps = {
  testID: string
  data: unknown[]
  renderItem: (row: {item: unknown; index: number}) => React.ReactNode
  ListHeaderComponent: React.ReactNode
  ListEmptyComponent: React.ReactNode
  onEndReached: () => void
  onRefresh: () => void
}
const mockRenderList = (
  kind: string,
  {testID, data, renderItem, ...props}: ListProps,
) => {
  const {View} = require('react-native')
  return (
    <View
      accessibilityHint={kind}
      onEndReached={props.onEndReached}
      onRefresh={props.onRefresh}
      testID={testID}>
      {props.ListHeaderComponent}
      {data.length
        ? data.map((item, index) => renderItem({item, index}))
        : props.ListEmptyComponent}
    </View>
  )
}
jest.mock('#/view/com/util/List', () => ({
  List: (props: ListProps) => mockRenderList('page', props),
}))
const mockCloseDialog = jest.fn()
jest.mock('#/components/Dialog', () => ({
  InnerFlatList: (props: ListProps) => mockRenderList('dialog', props),
  useDialogContext: () => ({close: mockCloseDialog}),
}))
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
    ButtonText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
  }
})
jest.mock('#/components/forms/SearchInput', () => {
  const {TextInput} = require('react-native')
  return {
    SearchInput: ({
      testID,
      label,
      value,
      onChangeText,
    }: {
      testID: string
      label: string
      value: string
      onChangeText: (text: string) => void
    }) => (
      <TextInput
        accessibilityHint="Filters the list"
        accessibilityLabel={label}
        onChangeText={onChangeText}
        testID={testID}
        value={value}
      />
    ),
  }
})
jest.mock('#/components/forms/Toggle', () => {
  const {Pressable} = require('react-native')
  return {
    Item: ({
      name,
      label,
      value,
      onChange,
      children,
    }: {
      name: string
      label: string
      value: boolean
      onChange: (value: boolean) => void
      children: React.ReactNode
    }) => (
      <Pressable
        accessibilityHint="Chooses this mutual"
        accessibilityLabel={label}
        accessibilityRole="checkbox"
        accessibilityState={{checked: value}}
        onPress={() => onChange(!value)}
        testID={name}>
        {children}
      </Pressable>
    ),
    Checkbox: () => null,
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
const mockToast = jest.fn()
jest.mock('#/components/Toast', () => ({
  show: (...args: unknown[]) => mockToast(...args),
}))
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native')
  return {Text}
})

import {CloseFriendsPicker} from '../CloseFriendsPicker'

const {SpacePermissionError} = jest.requireMock<{
  SpacePermissionError: new (message: string) => Error
}>('#/lib/api/space-write')

const choice = (name: string, closeFriend = false) => ({
  actor: {did: `did:plc:${name}`, handle: `${name}.test`, displayName: name},
  closeFriend,
})
const BOB = choice('bob', true)
const CAROL = choice('carol')
const DANA = choice('dana')

type Answer = ReturnType<typeof answer>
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
/** Answers the whole list with `whole`, and a search with `found`. */
const answers = (whole: Answer, found: Answer = whole) =>
  mockQuery.mockImplementation((q?: string) => (q ? found : whole))

describe('CloseFriendsPicker', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockPending = false
  })

  it('lists mutuals in the order they come and marks those chosen', () => {
    answers(answer([{count: 1, mutuals: [BOB, CAROL]}, {mutuals: [DANA]}]))
    const view = render(<CloseFriendsPicker />)

    expect(view.getByTestId('closeFriendsList').props.accessibilityHint).toBe(
      'page',
    )
    expect(view.getByText('Suggestions')).toBeTruthy()
    expect(
      ['bob', 'carol', 'dana'].map(
        name => view.getByTestId(`did:plc:${name}`).props.accessibilityState,
      ),
    ).toEqual([{checked: true}, {checked: false}, {checked: false}])
    expect(view.getByTestId('did:plc:bob').props.accessibilityLabel).toBe(
      'Close friend: bob',
    )
  })

  it('goes in a dialog when asked to', () => {
    answers(answer([{count: 0, mutuals: [CAROL]}]))
    const view = render(<CloseFriendsPicker inDialog />)

    expect(view.getByTestId('closeFriendsList').props.accessibilityHint).toBe(
      'dialog',
    )
    expect(view.getByText('Close Friends')).toBeTruthy()
    fireEvent.press(view.getByTestId('closeFriendsDoneButton'))
    expect(mockCloseDialog).toHaveBeenCalledTimes(1)
  })

  it('has no title or way out of its own on a page, which has them already', () => {
    answers(answer([{count: 0, mutuals: [CAROL]}]))
    const view = render(<CloseFriendsPicker />)

    expect(view.queryByTestId('closeFriendsDoneButton')).toBeNull()
    expect(view.queryByText('Close Friends')).toBeNull()
  })

  it('saves a change as it is made', () => {
    answers(answer([{count: 1, mutuals: [BOB, CAROL]}]))
    const view = render(<CloseFriendsPicker />)

    fireEvent.press(view.getByTestId('did:plc:carol'))
    expect(mockChoose).toHaveBeenLastCalledWith(
      {choices: [CAROL], closeFriend: true},
      expect.anything(),
    )
    fireEvent.press(view.getByTestId('did:plc:bob'))
    expect(mockChoose).toHaveBeenLastCalledWith(
      {choices: [BOB], closeFriend: false},
      expect.anything(),
    )
    expect(mockToast).not.toHaveBeenCalled()
  })

  it('searches the mutuals, and keeps the count of the whole list', () => {
    answers(
      answer([{count: 3, mutuals: [BOB, CAROL]}]),
      answer([{mutuals: [DANA]}]),
    )
    const view = render(<CloseFriendsPicker />)

    fireEvent.changeText(view.getByTestId('closeFriendsSearchInput'), ' da ')

    expect(mockQuery).toHaveBeenCalledWith('da')
    expect(view.getByText('Results')).toBeTruthy()
    expect(view.queryByTestId('did:plc:bob')).toBeNull()
    // The list is full, though the search found one page with no count.
    fireEvent.press(view.getByTestId('did:plc:dana'))
    expect(mockChoose).not.toHaveBeenCalled()
  })

  it('selects everyone shown who is not chosen yet', () => {
    answers(answer([{count: 1, mutuals: [BOB, CAROL, DANA]}]))
    const view = render(<CloseFriendsPicker />)

    fireEvent.press(view.getByTestId('closeFriendsSelectAll'))

    expect(mockChoose).toHaveBeenCalledTimes(1)
    expect(mockChoose).toHaveBeenCalledWith(
      {choices: [CAROL, DANA], closeFriend: true},
      expect.anything(),
    )
  })

  it.each([
    ['everyone shown is chosen', [BOB], false],
    ['a change is being saved', [BOB, CAROL], true],
  ])('has nothing to select when %s', (_when, mutuals, pending) => {
    mockPending = pending
    answers(answer([{count: 1, mutuals}]))
    const view = render(<CloseFriendsPicker />)

    expect(view.getByTestId('closeFriendsSelectAll').props).toMatchObject({
      accessibilityState: {disabled: true},
    })
  })

  it('adds only as many as there is room for, and says so', () => {
    answers(answer([{count: 2, mutuals: [BOB, CAROL, DANA]}]))
    const view = render(<CloseFriendsPicker />)

    fireEvent.press(view.getByTestId('closeFriendsSelectAll'))

    expect(mockChoose).toHaveBeenCalledWith(
      {choices: [CAROL], closeFriend: true},
      expect.anything(),
    )
    expect(mockToast).toHaveBeenCalledWith(
      'You can have up to 3 close friends. Remove someone to add more.',
      {type: 'info'},
    )
  })

  it('adds no one to a full list, and still lets someone be removed', () => {
    answers(answer([{count: 3, mutuals: [BOB, CAROL]}]))
    const view = render(<CloseFriendsPicker />)

    fireEvent.press(view.getByTestId('did:plc:carol'))
    expect(mockChoose).not.toHaveBeenCalled()
    expect(mockToast).toHaveBeenCalledTimes(1)
    fireEvent.press(view.getByTestId('did:plc:bob'))

    expect(mockChoose).toHaveBeenCalledWith(
      {choices: [BOB], closeFriend: false},
      expect.anything(),
    )
    expect(mockToast).toHaveBeenCalledTimes(1)
  })

  it('says why a change was not saved', () => {
    answers(answer([{count: 0, mutuals: [CAROL]}]))
    const view = render(<CloseFriendsPicker />)
    fireEvent.press(view.getByTestId('did:plc:carol'))
    const [, {onError}] = mockChoose.mock.calls[0] as [
      unknown,
      {onError: (error: Error) => void},
    ]

    onError(new SpacePermissionError('no'))
    expect(mockToast).toHaveBeenLastCalledWith(
      "Close Friends needs a permission this sign-in doesn't have yet. Sign out and sign in again to allow it.",
      {type: 'error'},
    )
    onError(new Error('the host is away'))
    expect(mockToast).toHaveBeenLastCalledWith('the host is away', {
      type: 'error',
    })
  })

  it.each([
    ['there is another', {hasNextPage: true}, 1],
    ['there is no other', {}, 0],
    ['one is on its way', {hasNextPage: true, isFetchingNextPage: true}, 0],
    ['the last one failed', {hasNextPage: true, error: new Error('no')}, 0],
  ])('asks for the next page when %s', (_when, over, times) => {
    const whole = answer([{count: 0, mutuals: [CAROL]}], over)
    answers(whole)
    const view = render(<CloseFriendsPicker />)

    fireEvent(view.getByTestId('closeFriendsList'), 'endReached')

    expect(whole.fetchNextPage).toHaveBeenCalledTimes(times)
  })

  it('asks again when pulled down', () => {
    const whole = answer([{count: 0, mutuals: [CAROL]}])
    answers(whole)
    const view = render(<CloseFriendsPicker />)

    fireEvent(view.getByTestId('closeFriendsList'), 'refresh')

    expect(whole.refetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['', 'You have no mutuals yet'],
    ['zed', 'None of your mutuals match that search'],
  ])('says so when there is no one to show: %j', (search, message) => {
    answers(answer([{count: 0, mutuals: []}]))
    const view = render(<CloseFriendsPicker />)
    if (search) {
      fireEvent.changeText(view.getByTestId('closeFriendsSearchInput'), search)
    }

    expect(view.getByTestId('placeholder').props.children).toContain(message)
  })

  it('says what went wrong when the list cannot be read', () => {
    answers(answer(undefined, {error: new Error('the host is away')}))
    const view = render(<CloseFriendsPicker />)

    expect(view.getByTestId('placeholder').props.children).toBe(
      'the host is away',
    )
  })
})
