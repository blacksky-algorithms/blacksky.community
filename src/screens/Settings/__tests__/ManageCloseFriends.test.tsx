import {render} from '@testing-library/react-native'

let mockEnabled = true
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    features: {
      AudienceCloseFriendsEnable: 'audience:closeFriends:enable',
      enabled: (flag: string) =>
        flag === 'audience:closeFriends:enable' && mockEnabled,
    },
  }),
}))
jest.mock('@lingui/react', () => ({
  Trans: ({message, id}: {message?: string; id: string}) => message ?? id,
}))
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
      Slot: () => null,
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
    mockEnabled = true
  })

  it('is not there, and asks for nothing, without the feature', () => {
    mockEnabled = false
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
})
