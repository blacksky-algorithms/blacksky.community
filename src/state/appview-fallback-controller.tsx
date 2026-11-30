import {useCallback, useEffect} from 'react'
import {AppState} from 'react-native'
import {useQueryClient} from '@tanstack/react-query'

import {fallbackTargetHeader, setFallbackTarget} from '#/state/appview-fallback'
import {useSession} from '#/state/session'
import {Features, features, init as featuresInit} from '#/analytics/features'

const RECHECK_INTERVAL = 3 * 60e3

export function AppviewFallbackController() {
  const queryClient = useQueryClient()
  const {hasSession} = useSession()

  const evaluate = useCallback(async () => {
    // The flag reads as unset until GrowthBook has loaded; acting on that
    // would move a client off an operator-set target during launch.
    await featuresInit

    setFallbackTarget(
      hasSession
        ? fallbackTargetHeader(
            features.getFeatureValue(Features.AppviewFallbackTarget, ''),
          )
        : null,
      queryClient,
    )
  }, [queryClient, hasSession])

  useEffect(() => {
    void evaluate()

    const interval = setInterval(() => void evaluate(), RECHECK_INTERVAL)
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') void evaluate()
    })
    return () => {
      clearInterval(interval)
      sub.remove()
    }
  }, [evaluate])

  return null
}
