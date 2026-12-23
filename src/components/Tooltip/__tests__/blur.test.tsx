import {act, render} from '@testing-library/react-native'

const mockLeave: {screen: () => void} = {screen: () => {}}
jest.mock('#/components/hooks/useOnScreenBlur', () => ({
  useOnScreenBlur: (onBlur: () => void) => {
    mockLeave.screen = onBlur
  },
}))
jest.mock('@radix-ui/react-popover', () => ({
  Root: ({children}: {children: React.ReactNode}) => children,
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  flattenToCSS: () => ({}),
  useTheme: () => ({}),
}))
jest.mock('#/lib/hooks/useIsKeyboardVisible', () => ({
  useIsKeyboardVisible: () => false,
}))
jest.mock('#/state/global-gesture-events', () => ({
  GlobalGestureEventsProvider: ({children}: {children: React.ReactNode}) =>
    children,
}))
jest.mock('#/components/hooks/useOnGesture', () => ({useOnGesture: jest.fn()}))
jest.mock('#/components/Portal', () => ({
  createPortalGroup: () => ({}),
  Portal: () => null,
}))
jest.mock('#/components/Typography', () => ({Text: () => null}))

import {Outer as NativeOuter} from '#/components/Tooltip/index'
import {Outer as WebOuter} from '#/components/Tooltip/index.web'

describe.each([
  ['native', NativeOuter],
  ['web', WebOuter],
])('a %s tooltip', (_, Outer) => {
  it('is put away when its screen is left', () => {
    const onVisibleChange = jest.fn()
    render(
      <Outer visible onVisibleChange={onVisibleChange}>
        {null}
      </Outer>,
    )

    act(() => mockLeave.screen())

    expect(onVisibleChange).toHaveBeenCalledTimes(1)
    expect(onVisibleChange).toHaveBeenCalledWith(false)
  })

  it('is not reported as dismissed when it was not showing', () => {
    const onVisibleChange = jest.fn()
    render(
      <Outer visible={false} onVisibleChange={onVisibleChange}>
        {null}
      </Outer>,
    )

    act(() => mockLeave.screen())

    expect(onVisibleChange).not.toHaveBeenCalled()
  })
})
