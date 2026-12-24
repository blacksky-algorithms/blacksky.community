import {render} from '@testing-library/react-native'

let mockEnabled = ['audience:mutuals:enable', 'audience:closeFriends:enable']
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    features: {
      AudienceCloseFriendsEnable: 'audience:closeFriends:enable',
      enabled: (flag: string) => mockEnabled.includes(flag),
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
jest.mock('#/components/icons/SettingsGear2', () => ({}))
jest.mock('#/components/Button', () => ({ButtonIcon: () => null}))
jest.mock('#/components/Link', () => {
  const {Pressable} = require('react-native')
  return {
    Link: ({
      label,
      testID,
      to,
    }: {
      label: string
      testID: string
      to: {screen: string}
    }) => (
      <Pressable
        accessibilityHint={to.screen}
        accessibilityLabel={label}
        accessibilityRole="link"
        testID={testID}
      />
    ),
  }
})
jest.mock('#/view/screens/NotFound', () => {
  const {View} = require('react-native')
  return {NotFoundScreen: () => <View testID="notFoundView" />}
})
const mockPicker = jest.fn()
jest.mock('#/components/audience/CloseFriendsPicker', () => {
  const {View} = require('react-native')
  return {
    CloseFriendsPicker: (props: {inDialog?: boolean}) => {
      mockPicker(props)
      return <View testID="closeFriendsPicker" />
    },
  }
})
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
      Slot: shown,
      TitleText: ({children}: {children: React.ReactNode}) => (
        <Text>{children}</Text>
      ),
    },
  }
})

import {ManageCloseFriendsScreen} from '../ManageCloseFriends'

const PROPS = {} as React.ComponentProps<typeof ManageCloseFriendsScreen>

describe('ManageCloseFriendsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockEnabled = ['audience:mutuals:enable', 'audience:closeFriends:enable']
  })

  it.each([
    ['neither feature', []],
    ['only posts for mutuals', ['audience:mutuals:enable']],
    ['only posts for close friends', ['audience:closeFriends:enable']],
  ])('is not there, and asks for nothing, with %s', (_with, enabled) => {
    mockEnabled = enabled
    const view = render(<ManageCloseFriendsScreen {...PROPS} />)

    expect(view.getByTestId('notFoundView')).toBeTruthy()
    expect(mockPicker).not.toHaveBeenCalled()
  })

  it('shows the mutuals to choose from, on a page of its own', () => {
    const view = render(<ManageCloseFriendsScreen {...PROPS} />)

    expect(view.getByText('Close friends')).toBeTruthy()
    expect(view.getByTestId('closeFriendsPicker')).toBeTruthy()
    expect(mockPicker).toHaveBeenCalledWith({})
  })

  it('leads to the settings for close friends', () => {
    const view = render(<ManageCloseFriendsScreen {...PROPS} />)

    expect(view.getByTestId('closeFriendsSettingsLink').props).toMatchObject({
      accessibilityHint: 'CloseFriendsSettings',
      accessibilityLabel: 'Close Friends settings',
    })
  })
})
