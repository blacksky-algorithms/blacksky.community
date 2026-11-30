import {useCallback, useEffect, useRef} from 'react'
import {AppState} from 'react-native'
import {useQueryClient} from '@tanstack/react-query'

import {fallbackTargetHeader, setFallbackTarget} from '#/state/appview-fallback'
import {probeFallbackEligibility} from '#/state/appview-fallback-probe'
import {useAppviewClient, useSession} from '#/state/session'
import {
  Features,
  features,
  init as featuresInit,
  refresh as refreshFeatures,
} from '#/analytics/features'

const RECHECK_INTERVAL = 3 * 60e3

export function AppviewFallbackController() {
  const client = useAppviewClient()
  const queryClient = useQueryClient()
  const {hasSession} = useSession()
  const epochRef = useRef(0)

  const evaluate = useCallback(
    async (refetch: boolean) => {
      // Evaluations await network (flag refresh, eligibility probe) and can
      // overlap. Only the newest run may apply a result: a stale run resolving
      // late would otherwise overwrite a fresher decision.
      const epoch = ++epochRef.current

      // The flag reads as unset until GrowthBook has loaded; acting on that
      // would move a client off an operator-set target during launch.
      await featuresInit
      // GrowthBook only fetches at launch and on session changes, so a running
      // app would otherwise never see the flag change.
      if (refetch) {
        await refreshFeatures({strategy: 'prefer-fresh-gates'}).catch(() => {})
      }

      let target = hasSession
        ? fallbackTargetHeader(
            features.getFeatureValue(Features.AppviewFallbackTarget, ''),
          )
        : null
      if (
        target &&
        (await probeFallbackEligibility(client, target)) !== 'eligible'
      ) {
        target = null
      }

      if (epoch !== epochRef.current) return
      setFallbackTarget(target, queryClient)
    },
    [client, queryClient, hasSession],
  )

  useEffect(() => {
    void evaluate(false)

    const interval = setInterval(() => void evaluate(true), RECHECK_INTERVAL)
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') void evaluate(true)
    })
    return () => {
      clearInterval(interval)
      sub.remove()
    }
  }, [evaluate])

  return null
}
