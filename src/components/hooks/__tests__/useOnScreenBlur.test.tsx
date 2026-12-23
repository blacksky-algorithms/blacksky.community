import {renderHook} from '@testing-library/react-native'

jest.mock('@react-navigation/native', () => {
  const {createContext} = jest.requireActual<typeof import('react')>('react')
  return {NavigationContext: createContext(undefined)}
})

import {NavigationContext} from '@react-navigation/native'

import {useOnScreenBlur} from '../useOnScreenBlur'

type Listener = () => void

function screen() {
  const listeners = new Set<Listener>()
  const navigation = {
    addListener: (event: string, listener: Listener) => {
      if (event === 'blur') listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const wrapper = ({children}: {children: React.ReactNode}) => (
    <NavigationContext.Provider value={navigation as never}>
      {children}
    </NavigationContext.Provider>
  )
  return {listeners, wrapper}
}

describe('useOnScreenBlur', () => {
  it('calls back each time the screen is left, until it unmounts', () => {
    const {listeners, wrapper} = screen()
    const onBlur = jest.fn()
    const {unmount} = renderHook(() => useOnScreenBlur(onBlur), {wrapper})

    listeners.forEach(listener => listener())
    listeners.forEach(listener => listener())
    expect(onBlur).toHaveBeenCalledTimes(2)

    unmount()
    expect(listeners.size).toBe(0)
  })

  it('calls the newest callback without listening again', () => {
    const {listeners, wrapper} = screen()
    const first = jest.fn()
    const second = jest.fn()
    const {rerender} = renderHook(
      ({onBlur}: {onBlur: () => void}) => useOnScreenBlur(onBlur),
      {wrapper, initialProps: {onBlur: first}},
    )
    const listening = [...listeners]

    rerender({onBlur: second})
    expect([...listeners]).toEqual(listening)
    listeners.forEach(listener => listener())

    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('does nothing outside a screen', () => {
    const onBlur = jest.fn()

    expect(() => renderHook(() => useOnScreenBlur(onBlur))).not.toThrow()
    expect(onBlur).not.toHaveBeenCalled()
  })
})
