import {render} from '@testing-library/react-native'

let mockEnabled = true
const mockUseMutualsQuery = jest.fn()
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    features: {
      AudienceMutualsEnable: 'audience:mutuals:enable',
      enabled: () => mockEnabled,
    },
  }),
}))
jest.mock('@lingui/react', () => ({
  useLingui: () => ({
    _: (message: {message?: string} | string) =>
      typeof message === 'string' ? message : message.message,
  }),
  Trans: ({message, id}: {message?: string; id: string}) => message ?? id,
}))
jest.mock('#/alf', () => ({atoms: new Proxy({}, {get: () => ({})})}))
jest.mock('#/lib/hooks/useInitialNumToRender', () => ({
  useInitialNumToRender: () => 10,
}))
jest.mock('#/lib/strings/errors', () => ({
  cleanError: (error?: Error | null) => error?.message ?? '',
}))
jest.mock('#/view/screens/NotFound', () => {
  const {View} = require('react-native')
  return {NotFoundScreen: () => <View testID="notFoundView" />}
})
jest.mock('#/state/queries/audience', () => ({
  useMutualsQuery: (q?: string) => mockUseMutualsQuery(q),
}))
jest.mock('#/view/com/profile/ProfileCard', () => {
  const {Text} = require('react-native')
  return {
    ProfileCardWithFollowBtn: ({profile}: {profile: {handle: string}}) => (
      <Text testID="mutual">{profile.handle}</Text>
    ),
  }
})
jest.mock('#/view/com/util/List', () => {
  const {View} = require('react-native')
  return {
    List: ({
      data,
      renderItem,
    }: {
      data: unknown[]
      renderItem: (row: {item: unknown; index: number}) => React.ReactNode
    }) => <View>{data.map((item, index) => renderItem({item, index}))}</View>,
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
jest.mock('#/components/Layout', () => {
  const {Text, View} = require('react-native')
  const shown = ({children}: {children?: React.ReactNode}) => (
    <View>{children}</View>
  )
  const text = ({children}: {children: React.ReactNode}) => (
    <Text>{children}</Text>
  )
  return {
    Screen: shown,
    Center: shown,
    Header: {
      Outer: shown,
      Content: shown,
      BackButton: () => null,
      Slot: () => null,
      TitleText: text,
      SubtitleText: ({children}: {children: React.ReactNode}) => (
        <Text testID="mutualsCount">{children}</Text>
      ),
    },
  }
})

import {ManageMutualsScreen} from '../ManageMutuals'

const PROPS = {} as React.ComponentProps<typeof ManageMutualsScreen>
const answer = (pages?: unknown[]) => ({
  data: pages ? {pages} : undefined,
  isLoading: false,
  isFetchingNextPage: false,
  hasNextPage: false,
  fetchNextPage: jest.fn(),
  error: null,
  refetch: jest.fn(),
})

describe('ManageMutualsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockEnabled = true
  })

  it('is not there, and asks for nothing, without the feature', () => {
    mockEnabled = false
    const view = render(<ManageMutualsScreen {...PROPS} />)

    expect(view.getByTestId('notFoundView')).toBeTruthy()
    expect(mockUseMutualsQuery).not.toHaveBeenCalled()
  })

  it('lists the mutuals in the order they come, with how many there are', () => {
    mockUseMutualsQuery.mockReturnValue(
      answer([
        {count: 2, mutuals: [{did: 'did:plc:bob', handle: 'bob.test'}]},
        {mutuals: [{did: 'did:plc:carol', handle: 'carol.test'}]},
      ]),
    )
    const view = render(<ManageMutualsScreen {...PROPS} />)

    expect(
      view.getAllByTestId('mutual').map(row => row.props.children as string),
    ).toEqual(['bob.test', 'carol.test'])
    expect(view.getByTestId('mutualsCount')).toBeTruthy()
  })

  it('says so when there are none', () => {
    mockUseMutualsQuery.mockReturnValue(answer([{count: 0, mutuals: []}]))
    const view = render(<ManageMutualsScreen {...PROPS} />)

    expect(view.getByTestId('placeholder').props.children).toContain(
      'You have no mutuals yet',
    )
  })
})
