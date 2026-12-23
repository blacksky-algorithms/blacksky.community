import {fireEvent, render} from '@testing-library/react-native'

import {DisabledControlButton} from './DisabledControlButton'

jest.mock('#/alf', () => ({
  useTheme: () => ({palette: {contrast_300: '#4a4a79'}}),
}))
jest.mock('./PostControlButton', () => {
  const {Pressable, Text, View} = require('react-native')
  return {
    PostControlButton: ({
      testID,
      label,
      big,
      onPress,
      children,
    }: {
      testID: string
      label: string
      big?: boolean
      onPress: () => void
      children: React.ReactNode
    }) => (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint=""
        big={big}
        onPress={onPress}>
        {children}
      </Pressable>
    ),
    PostControlButtonIcon: ({
      icon,
      style,
    }: {
      icon: () => null
      style: {color: string}
    }) => <View testID="disabledIcon" style={style} icon={icon} />,
    PostControlButtonText: ({
      style,
      children,
    }: {
      style: {color: string}
      children: string
    }) => (
      <Text testID="disabledCount" style={style}>
        {children}
      </Text>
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

describe('DisabledControlButton', () => {
  const Icon = () => null
  const button = (
    <DisabledControlButton
      testID="postShareDisabledBtn"
      label="Sharing disabled"
      icon={Icon}
      big
    />
  )

  it('shows its icon in the disabled colour', () => {
    const {getByTestId} = render(button)

    expect(getByTestId('postShareDisabledBtn').props).toMatchObject({
      accessibilityLabel: 'Sharing disabled',
      big: true,
    })
    expect(getByTestId('disabledIcon').props).toMatchObject({
      style: {color: '#4a4a79'},
      icon: Icon,
    })
  })

  it('shows no count unless it is given one', () => {
    expect(render(button).queryByTestId('disabledCount')).toBeNull()
  })

  it('shows the count it is given in the disabled colour', () => {
    const {getByTestId} = render(
      <DisabledControlButton
        testID="repostDisabledBtn"
        label="Reposts disabled"
        icon={Icon}
        count="4"
      />,
    )

    expect(getByTestId('disabledCount').props).toMatchObject({
      children: '4',
      style: {color: '#4a4a79'},
    })
  })

  it('takes the press and says why it does nothing, until pressed again', () => {
    const {getByTestId, queryByTestId} = render(button)

    expect(queryByTestId('tooltip')).toBeNull()

    fireEvent.press(getByTestId('postShareDisabledBtn'))
    expect(getByTestId('tooltip').props.children).toBe('Sharing disabled')

    fireEvent.press(getByTestId('postShareDisabledBtn'))
    expect(queryByTestId('tooltip')).toBeNull()
  })
})
