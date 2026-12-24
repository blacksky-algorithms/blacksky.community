import {fireEvent, render} from '@testing-library/react-native'

jest.mock('@lingui/react', () => ({
  useLingui: () => ({
    _: (message: {message?: string} | string) =>
      typeof message === 'string' ? message : message.message,
  }),
  Trans: ({
    id,
    message,
    values,
  }: {
    id: string
    message?: string
    values?: Record<string, unknown>
  }) => `${message ?? id}${values ? ` ${JSON.stringify(values)}` : ''}`,
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({atoms: {text_contrast_medium: {}}}),
}))
let mockEnabled = true
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    features: {
      AudienceMutualsEnable: 'audience:mutuals:enable',
      enabled: () => mockEnabled,
    },
  }),
}))
jest.mock('#/view/screens/NotFound', () => {
  const {View} = require('react-native')
  return {NotFoundScreen: () => <View testID="notFoundView" />}
})
jest.mock('#/lib/strings/errors', () => ({
  cleanError: (error: Error) => error.message,
}))
jest.mock('#/components/icons/Group', () => ({}))
jest.mock('#/components/icons/Trash', () => ({
  Trash_Stroke2_Corner0_Rounded: 'Trash',
}))
jest.mock('#/components/Loader', () => ({Loader: () => null}))
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native')
  return {Text}
})
jest.mock('#/components/Layout', () => {
  const {Text, View} = require('react-native')
  const shown = ({children}: {children?: React.ReactNode}) => (
    <View>{children}</View>
  )
  return {
    Screen: shown,
    Content: shown,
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
jest.mock('#/screens/Settings/components/SettingsList', () => {
  const {Pressable, Text, View} = require('react-native')
  const shown = ({children}: {children?: React.ReactNode}) => (
    <View>{children}</View>
  )
  const pressed = ({
    children,
    disabled,
    label,
    onPress,
    testID,
    to,
  }: {
    children: React.ReactNode
    disabled?: boolean
    label: string
    onPress?: () => void
    testID: string
    to?: {screen: string}
  }) => (
    <Pressable
      accessibilityHint={to?.screen ?? 'Does what its label says'}
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      testID={testID}>
      {children}
    </Pressable>
  )
  return {
    Container: shown,
    Item: shown,
    Divider: () => null,
    ItemIcon: () => null,
    LinkItem: pressed,
    PressableItem: pressed,
    ItemText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
    BadgeText: ({children}: {children: React.ReactNode}) => (
      <Text testID="mutualsCount">{children}</Text>
    ),
  }
})
const mockPrompt = {open: jest.fn()}
jest.mock('#/components/Prompt', () => {
  const {Pressable, Text} = require('react-native')
  return {
    usePromptControl: () => mockPrompt,
    Basic: ({
      title,
      description,
      onConfirm,
    }: {
      title: string
      description: string
      onConfirm: () => void
    }) => (
      <Pressable
        accessibilityHint={description}
        accessibilityLabel={title}
        accessibilityRole="button"
        onPress={onConfirm}
        testID="confirmDelete">
        <Text>{title}</Text>
      </Pressable>
    ),
  }
})
const mockToast = jest.fn()
jest.mock('#/components/Toast', () => {
  const {Text} = require('react-native')
  return {
    show: (...args: unknown[]) => mockToast(...args),
    Outer: ({children}: {children: React.ReactNode}) => children,
    Icon: ({icon}: {icon: string}) => <Text>{`icon ${icon}`}</Text>,
    Text,
  }
})

const SPACE = 'at:space/did:plc:me/community.blacksky.audience/mutuals'
const mockDelete = jest.fn()
const mockState: {
  space?: string | null
  count?: number
  isDeleting: boolean
} = {isDeleting: false}
jest.mock('#/state/queries/audience', () => ({
  useMutualsQuery: () => ({
    data:
      mockState.count === undefined
        ? undefined
        : {pages: [{count: mockState.count, mutuals: []}]},
  }),
  useMutualsSpaceQuery: () => ({data: mockState.space}),
  useDeleteMutualsSpaceMutation: () => ({
    mutate: mockDelete,
    isPending: mockState.isDeleting,
  }),
}))

import {MutualsSettingsScreen} from '../MutualsSettings'

const PROPS = {} as React.ComponentProps<typeof MutualsSettingsScreen>
const screen = () => render(<MutualsSettingsScreen {...PROPS} />)

describe('MutualsSettingsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    Object.assign(mockState, {space: SPACE, count: 417, isDeleting: false})
    mockEnabled = true
  })

  it('is not there for someone without the feature', () => {
    mockEnabled = false
    const view = screen()

    expect(view.getByTestId('notFoundView')).toBeTruthy()
    expect(view.queryByTestId('manageMutualsLink')).toBeNull()
    expect(view.queryByTestId('deleteMutualsPostsButton')).toBeNull()
    expect(view.queryByTestId('confirmDelete')).toBeNull()
  })

  it('says how many mutuals there are and leads to them', () => {
    const {getByTestId} = screen()

    expect(getByTestId('mutualsCount').props.children).toBeTruthy()
    expect(getByTestId('manageMutualsLink').props).toMatchObject({
      accessibilityHint: 'ManageMutuals',
    })
  })

  it('leaves the count out until it is known', () => {
    mockState.count = undefined

    expect(screen().queryByTestId('mutualsCount')).toBeNull()
  })

  it.each([null, undefined])(
    'offers no delete to someone who has not posted for mutuals: %s',
    space => {
      mockState.space = space

      expect(screen().queryByTestId('deleteMutualsPostsButton')).toBeNull()
    },
  )

  it('deletes only once that is confirmed, and says how it went', () => {
    const {getByTestId} = screen()

    fireEvent.press(getByTestId('deleteMutualsPostsButton'))
    expect(mockPrompt.open).toHaveBeenCalledTimes(1)
    expect(mockDelete).not.toHaveBeenCalled()
    fireEvent.press(getByTestId('confirmDelete'))

    expect(mockDelete).toHaveBeenCalledTimes(1)
    const [space, {onSuccess, onError}] = mockDelete.mock.calls[0] as [
      string,
      {onSuccess: () => void; onError: (error: Error) => void},
    ]
    expect(space).toBe(SPACE)
    onSuccess()
    const [shown] = mockToast.mock.lastCall as [React.ReactElement]
    const toast = render(shown)
    expect(toast.getByText('icon Trash')).toBeTruthy()
    expect(toast.getByText('Mutuals posts deleted')).toBeTruthy()
    onError(new Error('the host is away'))
    expect(mockToast).toHaveBeenLastCalledWith('the host is away', {
      type: 'error',
    })
  })

  it('says what a delete removes, and that it cannot be undone', () => {
    expect(screen().getByTestId('confirmDelete').props).toMatchObject({
      accessibilityLabel: 'Delete all your Mutuals posts?',
      accessibilityHint:
        'All Mutuals posts will be deleted. This cannot be undone.',
    })
  })

  it('cannot be asked twice while it is deleting', () => {
    mockState.isDeleting = true

    expect(
      screen().getByTestId('deleteMutualsPostsButton').props,
    ).toMatchObject({accessibilityState: {disabled: true}})
  })

  it('does nothing if the space went away before the confirmation', () => {
    const view = screen()
    mockState.space = null
    view.rerender(<MutualsSettingsScreen {...PROPS} />)

    expect(view.queryByTestId('deleteMutualsPostsButton')).toBeNull()
    fireEvent.press(view.getByTestId('confirmDelete'))

    expect(mockDelete).not.toHaveBeenCalled()
  })
})
