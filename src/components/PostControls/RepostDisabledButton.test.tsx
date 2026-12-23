import {act, fireEvent, render} from '@testing-library/react-native'

import {RepostDisabledButton} from './RepostDisabledButton'

jest.mock('@lingui/react', () => ({
  useLingui: () => ({
    _: (message: {message?: string} | string) =>
      typeof message === 'string' ? message : message.message,
  }),
}))
jest.mock('#/alf', () => ({
  useTheme: () => ({palette: {contrast_300: '#4a4a79'}}),
}))
const mockLeave: {screen: () => void} = {screen: () => {}}
jest.mock('#/components/hooks/useOnScreenBlur', () => ({
  useOnScreenBlur: (onBlur: () => void) => {
    mockLeave.screen = onBlur
  },
}))
jest.mock('#/components/icons/Repost', () => ({
  Repost_Stroke2_Corner3_Rounded: () => null,
}))
jest.mock('./PostControlButton', () => {
  const {Pressable, View} = require('react-native')
  return {
    PostControlButton: ({
      testID,
      label,
      onPress,
      children,
    }: {
      testID: string
      label: string
      onPress: () => void
      children: React.ReactNode
    }) => (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint=""
        onPress={onPress}>
        {children}
      </Pressable>
    ),
    PostControlButtonIcon: ({style}: {style: {color: string}}) => (
      <View testID="repostDisabledIcon" style={style} />
    ),
  }
})
jest.mock('#/components/Tooltip', () => {
  const {Text, View} = require('react-native')
  const {createContext, useContext} =
    jest.requireActual<typeof import('react')>('react')
  const Shown = createContext(false)
  return {
    Outer: ({
      visible,
      children,
    }: {
      visible: boolean
      children: React.ReactNode
    }) => (
      <Shown.Provider value={visible}>
        <View>{children}</View>
      </Shown.Provider>
    ),
    Target: ({children}: {children: React.ReactNode}) => children,
    BubbleText: ({children}: {children: React.ReactNode}) =>
      useContext(Shown) ? <Text testID="tooltip">{children}</Text> : null,
  }
})

describe('RepostDisabledButton', () => {
  it('shows the repost icon in the disabled colour and says why when tapped', () => {
    const {getByTestId, queryByTestId} = render(<RepostDisabledButton />)

    expect(getByTestId('repostDisabledBtn').props.accessibilityLabel).toBe(
      'Reposts disabled',
    )
    expect(getByTestId('repostDisabledIcon').props.style).toEqual({
      color: '#4a4a79',
    })
    expect(queryByTestId('tooltip')).toBeNull()

    fireEvent.press(getByTestId('repostDisabledBtn'))
    expect(getByTestId('tooltip').props.children).toBe('Reposts disabled')

    fireEvent.press(getByTestId('repostDisabledBtn'))
    expect(queryByTestId('tooltip')).toBeNull()
  })

  it('puts its note away when the screen is left', () => {
    const {getByTestId, queryByTestId} = render(<RepostDisabledButton />)
    fireEvent.press(getByTestId('repostDisabledBtn'))
    expect(getByTestId('tooltip')).toBeTruthy()

    act(() => mockLeave.screen())

    expect(queryByTestId('tooltip')).toBeNull()
  })
})
