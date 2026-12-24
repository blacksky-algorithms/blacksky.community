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
  useTheme: () => ({atoms: {text_contrast_medium: {}}}),
}))
let mockEnabled = ['audience:mutuals:enable', 'audience:closeFriends:enable']
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    features: {
      AudienceCloseFriendsEnable: 'audience:closeFriends:enable',
      enabled: (flag: string) => mockEnabled.includes(flag),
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
jest.mock('#/components/icons/PeopleRemove2', () => ({}))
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

const SPACE = 'at:space/did:plc:me/community.blacksky.audience/close-friends'
const mockDelete = jest.fn()
const mockAsked = jest.fn()
const mockState: {space?: string | null; isDeleting: boolean} = {
  isDeleting: false,
}
jest.mock('#/state/queries/audience', () => ({
  useAudienceSpaceQuery: (audience: string) => {
    mockAsked('space', audience)
    return {data: mockState.space}
  },
  useDeleteAudienceSpaceMutation: (audience: string) => {
    mockAsked('delete', audience)
    return {mutate: mockDelete, isPending: mockState.isDeleting}
  },
}))

import {CloseFriendsSettingsScreen} from '../CloseFriendsSettings'

const PROPS = {} as React.ComponentProps<typeof CloseFriendsSettingsScreen>
const screen = () => render(<CloseFriendsSettingsScreen {...PROPS} />)

describe('CloseFriendsSettingsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    Object.assign(mockState, {space: SPACE, isDeleting: false})
    mockEnabled = ['audience:mutuals:enable', 'audience:closeFriends:enable']
  })

  it.each([
    ['neither feature', []],
    ['only posts for mutuals', ['audience:mutuals:enable']],
    ['only posts for close friends', ['audience:closeFriends:enable']],
  ])('is not there, and asks for nothing, with %s', (_with, enabled) => {
    mockEnabled = enabled
    const view = screen()

    expect(view.getByTestId('notFoundView')).toBeTruthy()
    expect(view.queryByTestId('closeFriendsLeftLink')).toBeNull()
    expect(view.queryByTestId('confirmDelete')).toBeNull()
    expect(mockAsked).not.toHaveBeenCalled()
  })

  it('leads to the lists left', () => {
    const {getByTestId} = screen()

    expect(getByTestId('closeFriendsLeftLink').props).toMatchObject({
      accessibilityHint: 'CloseFriendsLeft',
    })
  })

  it('is about the space for close friends, not the one for mutuals', () => {
    screen()

    expect(mockAsked.mock.calls).toEqual([
      ['space', 'close-friends'],
      ['delete', 'close-friends'],
    ])
  })

  it.each([null, undefined])(
    'offers no delete to someone who has not posted for close friends: %s',
    space => {
      mockState.space = space

      expect(screen().queryByTestId('deleteCloseFriendsPostsButton')).toBeNull()
    },
  )

  it('deletes only once that is confirmed, and says how it went', () => {
    const {getByTestId} = screen()

    fireEvent.press(getByTestId('deleteCloseFriendsPostsButton'))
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
    expect(toast.getByText('Close Friends posts deleted')).toBeTruthy()
    onError(new Error('the host is away'))
    expect(mockToast).toHaveBeenLastCalledWith('the host is away', {
      type: 'error',
    })
  })

  it('says what a delete removes and what it keeps', () => {
    expect(screen().getByTestId('confirmDelete').props).toMatchObject({
      accessibilityLabel: 'Delete all your Close Friends posts?',
      accessibilityHint:
        'All Close Friends posts will be deleted. Who you chose stays as it is. This cannot be undone.',
    })
  })

  it('cannot be asked twice while it is deleting', () => {
    mockState.isDeleting = true

    expect(
      screen().getByTestId('deleteCloseFriendsPostsButton').props,
    ).toMatchObject({accessibilityState: {disabled: true}})
  })

  it('does nothing if the space went away before the confirmation', () => {
    const view = screen()
    mockState.space = null
    view.rerender(<CloseFriendsSettingsScreen {...PROPS} />)

    expect(view.queryByTestId('deleteCloseFriendsPostsButton')).toBeNull()
    fireEvent.press(view.getByTestId('confirmDelete'))

    expect(mockDelete).not.toHaveBeenCalled()
  })
})
