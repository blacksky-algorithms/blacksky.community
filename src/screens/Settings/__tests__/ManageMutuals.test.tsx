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
jest.mock('#/view/screens/NotFound', () => {
  const {View} = require('react-native')
  return {NotFoundScreen: () => <View testID="notFoundView" />}
})
jest.mock('#/state/queries/audience', () => ({
  useMutualsQuery: (q?: string) => mockUseMutualsQuery(q),
}))
jest.mock('#/components/audience/MutualsList', () => {
  const {View} = require('react-native')
  return {MutualsList: () => <View testID="mutualsList" />}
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

  it('shows the mutuals with how many there are', () => {
    mockUseMutualsQuery.mockReturnValue({
      data: {pages: [{count: 2, mutuals: []}]},
    })
    const view = render(<ManageMutualsScreen {...PROPS} />)

    expect(view.getByTestId('mutualsList')).toBeTruthy()
    expect(view.getByTestId('mutualsCount')).toBeTruthy()
    // The count is of everyone, not of a search.
    expect(mockUseMutualsQuery).toHaveBeenCalledWith(undefined)
  })

  it('shows no count until it is known', () => {
    mockUseMutualsQuery.mockReturnValue({data: undefined})
    const view = render(<ManageMutualsScreen {...PROPS} />)

    expect(view.getByTestId('mutualsList')).toBeTruthy()
    expect(view.queryByTestId('mutualsCount')).toBeNull()
  })
})
