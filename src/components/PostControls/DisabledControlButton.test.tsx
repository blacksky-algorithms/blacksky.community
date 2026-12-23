import {render} from '@testing-library/react-native'

import {DisabledControlButton} from './DisabledControlButton'

jest.mock('#/alf', () => ({
  useTheme: () => ({palette: {contrast_300: '#4a4a79'}}),
}))
jest.mock('./PostControlButton', () => {
  const {Pressable, View} = require('react-native')
  return {
    PostControlButton: ({
      testID,
      label,
      disabled,
      big,
      children,
    }: {
      testID: string
      label: string
      disabled?: boolean
      big?: boolean
      children: React.ReactNode
    }) => (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint=""
        accessibilityState={{disabled}}
        disabled={disabled}
        // @ts-expect-error carried through for the assertion below
        big={big}>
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
  }
})

describe('DisabledControlButton', () => {
  it('shows its icon in the disabled colour and cannot be pressed', () => {
    const Icon = () => null
    const {getByTestId} = render(
      <DisabledControlButton
        testID="postShareDisabledBtn"
        label="Sharing disabled"
        icon={Icon}
        big
      />,
    )

    expect(getByTestId('postShareDisabledBtn').props).toMatchObject({
      accessibilityLabel: 'Sharing disabled',
      accessibilityState: {disabled: true},
      big: true,
    })
    expect(getByTestId('disabledIcon').props).toMatchObject({
      style: {color: '#4a4a79'},
      icon: Icon,
    })
  })
})
