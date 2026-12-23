import {useContext, useEffect} from 'react'
import {NavigationContext} from '@react-navigation/native'

import {useNonReactiveCallback} from '#/lib/hooks/useNonReactiveCallback'

/**
 * Calls `onBlur` when the screen this is on is left. A screen stays mounted
 * behind the next one, so anything it floats over the page has to be put away.
 * Does nothing outside a screen.
 */
export function useOnScreenBlur(onBlur: () => void) {
  const navigation = useContext(NavigationContext)
  const blurred = useNonReactiveCallback(onBlur)
  useEffect(
    () => navigation?.addListener('blur', blurred),
    [navigation, blurred],
  )
}
