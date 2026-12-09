/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- Expo OAuth types do not resolve in Linux CI */
import {useEffect} from 'react'
import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {useNavigation} from '@react-navigation/native'

import {getHomeNavigationAction} from '#/lib/routes/navigation'
import {type NavigationProp} from '#/lib/routes/types'
import {logger} from '#/logger'
import {useSessionApi} from '#/state/session'
import {
  completeBffWebCallback,
  consumePendingBffWebLogin,
} from '#/state/session/bff-session'
import {getOAuthClient} from '#/state/session/oauth-client'
import * as Toast from '#/components/Toast'

export function AuthCallback() {
  const {_} = useLingui()
  const {login} = useSessionApi()
  const navigation = useNavigation<NavigationProp>()

  useEffect(() => {
    void (async () => {
      try {
        const client = getOAuthClient()
        const result = await client.init()
        if (result?.session) {
          await login(
            {
              service: '',
              identifier: '',
              password: '',
              oauthSession: result.session,
            },
            'LoginForm',
          )
        }
        navigation.replace('Home')
      } catch (e) {
        logger.error('OAuth callback failed', {
          error: e instanceof Error ? e.message : String(e),
        })
        Toast.show(_(msg`Sign-in failed. Please try again.`), {type: 'error'})
        navigation.replace('Home')
      }
    })()
  }, [_, login, navigation])

  return null
}

export function BffAuthCallback() {
  const {_} = useLingui()
  const {login} = useSessionApi()
  const navigation = useNavigation<NavigationProp>()

  useEffect(() => {
    void (async () => {
      try {
        const params = new URLSearchParams(window.location.search)
        const authError = params.get('auth_error')
        if (authError) {
          consumePendingBffWebLogin()
          logger.error('BFF OAuth callback returned error', {authError})
          const message =
            authError === 'account_limit_exceeded'
              ? _(
                  msg`You have reached the maximum number of signed-in accounts. Please sign out of an account before adding another.`,
                )
              : _(msg`Sign-in failed. Please try again.`)
          Toast.show(message, {type: 'error'})
          navigation.dispatch(
            getHomeNavigationAction(navigation.getState(), 'replace'),
          )
          return
        }
        if (!consumePendingBffWebLogin()) {
          navigation.dispatch(
            getHomeNavigationAction(navigation.getState(), 'replace'),
          )
          return
        }
        const did = params.get('did') ?? undefined
        const bffSession = await completeBffWebCallback({did})
        await login(
          {
            service: '',
            identifier: '',
            password: '',
            bffSession,
          },
          'LoginForm',
        )
        navigation.dispatch(
          getHomeNavigationAction(navigation.getState(), 'replace'),
        )
      } catch (e) {
        logger.error('BFF OAuth callback failed', {
          error: e instanceof Error ? e.message : String(e),
        })
        Toast.show(_(msg`Sign-in failed. Please try again.`), {type: 'error'})
        navigation.dispatch(
          getHomeNavigationAction(navigation.getState(), 'replace'),
        )
      }
    })()
  }, [_, login, navigation])

  return null
}
