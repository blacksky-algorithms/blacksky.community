import {Text} from 'react-native'
import {act, fireEvent, render} from '@testing-library/react-native'

jest.mock('#/components/Tooltip', () => {
  const {Text: Shown, View} = require('react-native')
  return {
    Outer: ({
      visible,
      children,
    }: {
      visible: boolean
      children: React.ReactNode
    }) => <View testID={visible ? 'noteShown' : 'noteHidden'}>{children}</View>,
    Target: ({children}: {children: React.ReactNode}) => children,
    BubbleText: ({children}: {children: React.ReactNode}) => (
      <Shown testID="note">{children}</Shown>
    ),
  }
})

import {TapForNote} from '../TapForNote'

const press = () => ({preventDefault: jest.fn(), stopPropagation: jest.fn()})

function renderMark(showAfter?: number) {
  return render(
    <TapForNote
      testID="mark"
      label="Mutuals"
      note="Only mutuals can see this"
      showAfter={showAfter}>
      <Text>mark</Text>
    </TapForNote>,
  )
}

describe('TapForNote', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('names the mark and what a press says', () => {
    const {getByTestId} = renderMark()

    expect(getByTestId('mark').props.accessibilityLabel).toBe('Mutuals')
    expect(getByTestId('mark').props.accessibilityHint).toBe(
      'Only mutuals can see this',
    )
    expect(getByTestId('note').props.children).toBe('Only mutuals can see this')
  })

  it('shows its note on a press and hides it on the next', () => {
    const {getByTestId, queryByTestId} = renderMark()
    expect(getByTestId('noteHidden')).toBeTruthy()

    fireEvent.press(getByTestId('mark'), press())
    expect(getByTestId('noteShown')).toBeTruthy()

    fireEvent.press(getByTestId('mark'), press())
    expect(queryByTestId('noteShown')).toBeNull()
  })

  it('keeps the press from what the mark sits on', () => {
    const {getByTestId} = renderMark()
    const event = press()

    fireEvent.press(getByTestId('mark'), event)

    expect(event.preventDefault).toHaveBeenCalled()
    expect(event.stopPropagation).toHaveBeenCalled()
  })

  it('stays hidden until pressed when given no delay', () => {
    const {getByTestId} = renderMark()

    act(() => jest.advanceTimersByTime(60_000))

    expect(getByTestId('noteHidden')).toBeTruthy()
  })

  it('shows its note by itself after the delay it is given', () => {
    const {getByTestId} = renderMark(1000)

    act(() => jest.advanceTimersByTime(999))
    expect(getByTestId('noteHidden')).toBeTruthy()
    act(() => jest.advanceTimersByTime(1))

    expect(getByTestId('noteShown')).toBeTruthy()
  })

  it('does not show its note after it has gone', () => {
    const view = renderMark(1000)

    view.unmount()

    expect(() => act(() => jest.advanceTimersByTime(1000))).not.toThrow()
  })
})
