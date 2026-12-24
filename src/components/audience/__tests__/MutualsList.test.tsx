import {fireEvent, render} from '@testing-library/react-native'

jest.mock('@lingui/react', () => ({
  useLingui: () => ({
    _: (message: {message?: string} | string) =>
      typeof message === 'string' ? message : message.message,
  }),
  Trans: ({message, id}: {message?: string; id: string}) => message ?? id,
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({atoms: {border_contrast_low: {}}}),
}))
jest.mock('#/lib/hooks/useDebouncedValue', () => ({
  useDebouncedValue: (value: string) => value,
}))
jest.mock('#/lib/hooks/useInitialNumToRender', () => ({
  useInitialNumToRender: () => 10,
}))
jest.mock('#/lib/strings/errors', () => ({
  cleanError: (error?: Error | null) => error?.message ?? '',
}))
let mockModerationOpts: object | undefined = {}
jest.mock('#/state/preferences/moderation-opts', () => ({
  useModerationOpts: () => mockModerationOpts,
}))
const mockUseMutualsQuery = jest.fn()
jest.mock('#/state/queries/audience', () => ({
  useMutualsQuery: (q?: string) => mockUseMutualsQuery(q),
}))
jest.mock('#/view/com/profile/ProfileCard', () => {
  const {Text} = require('react-native')
  return {
    ProfileCardWithFollowBtn: ({profile}: {profile: {handle: string}}) => (
      <Text testID="linkedMutual">{profile.handle}</Text>
    ),
  }
})
jest.mock('#/components/ProfileCard', () => {
  const {Text, View} = require('react-native')
  const shown = ({children}: {children: React.ReactNode}) => (
    <View>{children}</View>
  )
  return {
    Outer: shown,
    Header: shown,
    Avatar: ({disabledPreview}: {disabledPreview?: boolean}) => (
      <View testID="mutualAvatar" linked={!disabledPreview} />
    ),
    NameAndHandle: ({profile}: {profile: {handle: string}}) => (
      <Text testID="mutualName">{profile.handle}</Text>
    ),
    FollowButton: ({profile}: {profile: {handle: string}}) => (
      <View testID={`follow-${profile.handle}`} />
    ),
    Labels: () => null,
    Description: ({profile}: {profile: {handle: string}}) => (
      <View testID={`bio-${profile.handle}`} />
    ),
  }
})
type ListProps = {
  testID: string
  data: unknown[]
  renderItem: (row: {item: unknown; index: number}) => React.ReactNode
  ListHeaderComponent: React.ReactNode
  ListEmptyComponent: React.ReactNode
  onEndReached: () => void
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
jest.mock('#/components/Button', () => {
  const {Pressable, Text} = require('react-native')
  return {
    Button: ({
      children,
      label,
      onPress,
      testID,
    }: {
      children: React.ReactNode
      label: string
      onPress: () => void
      testID: string
    }) => (
      <Pressable
        accessibilityHint="Does what its label says"
        accessibilityLabel={label}
        accessibilityRole="button"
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
jest.mock('#/components/icons/PeopleRemove2', () => ({}))
jest.mock('#/components/Lists', () => {
  const {Text} = require('react-native')
  return {
    ListFooter: () => null,
    ListMaybePlaceholder: ({emptyMessage}: {emptyMessage: string}) => (
      <Text testID="placeholder">{emptyMessage}</Text>
    ),
  }
})
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native')
  return {Text}
})

import {MutualsList} from '../MutualsList'

const fetchNextPage = jest.fn(() => Promise.resolve())
const answer = (pages?: unknown[], more: object = {}) => ({
  data: pages ? {pages} : undefined,
  isLoading: false,
  isFetchingNextPage: false,
  hasNextPage: false,
  fetchNextPage,
  error: null,
  refetch: jest.fn(),
  ...more,
})
const TWO_PAGES = [
  {count: 2, mutuals: [{did: 'did:plc:bob', handle: 'bob.test'}]},
  {mutuals: [{did: 'did:plc:carol', handle: 'carol.test'}]},
]

describe('MutualsList', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockModerationOpts = {}
  })

  it('lists the mutuals in the order they come, each linked to their profile', () => {
    mockUseMutualsQuery.mockReturnValue(answer(TWO_PAGES))
    const view = render(<MutualsList />)

    expect(view.getByTestId('mutualsList').props.accessibilityHint).toBe('page')
    expect(
      view
        .getAllByTestId('linkedMutual')
        .map(row => row.props.children as string),
    ).toEqual(['bob.test', 'carol.test'])
    expect(view.queryByTestId('mutualsDoneButton')).toBeNull()
  })

  it('searches as the box is typed in', () => {
    mockUseMutualsQuery.mockReturnValue(answer([{mutuals: []}]))
    const view = render(<MutualsList />)

    fireEvent.changeText(view.getByTestId('mutualsSearchInput'), ' bo ')

    expect(mockUseMutualsQuery).toHaveBeenLastCalledWith('bo')
    expect(view.getByTestId('placeholder').props.children).toBe(
      'None of your mutuals match that search',
    )
  })

  it('says so when there are none', () => {
    mockUseMutualsQuery.mockReturnValue(answer([{count: 0, mutuals: []}]))
    const view = render(<MutualsList />)

    expect(view.getByTestId('placeholder').props.children).toContain(
      'You have no mutuals yet',
    )
  })

  it('asks for the next page only when there is one and nothing failed', () => {
    mockUseMutualsQuery.mockReturnValue(answer(TWO_PAGES))
    const view = render(<MutualsList />)
    fireEvent(view.getByTestId('mutualsList'), 'endReached')
    expect(fetchNextPage).not.toHaveBeenCalled()

    mockUseMutualsQuery.mockReturnValue(answer(TWO_PAGES, {hasNextPage: true}))
    view.rerender(<MutualsList />)
    fireEvent(view.getByTestId('mutualsList'), 'endReached')
    expect(fetchNextPage).toHaveBeenCalledTimes(1)

    mockUseMutualsQuery.mockReturnValue(
      answer(TWO_PAGES, {hasNextPage: true, error: new Error('down')}),
    )
    view.rerender(<MutualsList />)
    fireEvent(view.getByTestId('mutualsList'), 'endReached')
    expect(fetchNextPage).toHaveBeenCalledTimes(1)
  })

  it('in a dialog, lists them without a link that would open behind it', () => {
    mockUseMutualsQuery.mockReturnValue(answer(TWO_PAGES))
    const view = render(<MutualsList inDialog />)

    expect(view.getByTestId('mutualsList').props.accessibilityHint).toBe(
      'dialog',
    )
    expect(view.queryByTestId('linkedMutual')).toBeNull()
    expect(
      view
        .getAllByTestId('mutualName')
        .map(row => row.props.children as string),
    ).toEqual(['bob.test', 'carol.test'])
    expect(
      view
        .getAllByTestId('mutualAvatar')
        .map(row => row.props.linked as boolean),
    ).toEqual([false, false])
    // Unfollowing is still one press away.
    expect(view.getByTestId('follow-bob.test')).toBeTruthy()
    expect(view.getByTestId('mutualRow-bob.test')).toBeTruthy()
    expect(view.getByTestId('bio-bob.test')).toBeTruthy()
  })

  it('in a dialog, closes when done', () => {
    mockUseMutualsQuery.mockReturnValue(answer(TWO_PAGES))
    const view = render(<MutualsList inDialog />)

    fireEvent.press(view.getByTestId('mutualsDoneButton'))

    expect(mockCloseDialog).toHaveBeenCalledTimes(1)
  })

  it('in a dialog, waits for the moderation settings before drawing anyone', () => {
    mockModerationOpts = undefined
    mockUseMutualsQuery.mockReturnValue(answer(TWO_PAGES))
    const view = render(<MutualsList inDialog />)

    expect(view.queryByTestId('mutualName')).toBeNull()
  })
})
