import {type OAuthSession} from '@atproto/oauth-client'

import {logger} from '#/logger'
import {features} from '#/analytics'
import {
  completeBffWebCallback,
  consumePendingBffWebLogin,
  hasBffSessionHintCookie,
  recoverBffWebSessionFromCookie,
} from './bff-client.web'
import {isBffOAuthEnabled} from './bff-config'
import {type OAuthSessionInput} from './oauth-agent'
import {getOAuthClient} from './oauth-client.web'

export type WebOAuthLaunchResult =
  | {
      kind: 'session'
      input: OAuthSessionInput
      source: 'callback' | 'cookie_recovery'
    }
  | {kind: 'error'; authError: string}
  | {kind: 'none'}

function hasOAuthCallbackParams(): boolean {
  if (window.parent !== window) return false
  const hash = new URLSearchParams(window.location.hash.slice(1))
  const query = new URLSearchParams(window.location.search)
  const params = hash.has('state') ? hash : query
  return params.has('state') && (params.has('code') || params.has('error'))
}

function isBffAuthCallbackPath(): boolean {
  return (
    window.parent === window &&
    window.location.pathname === '/auth/bff/callback'
  )
}

export async function resolveWebOAuthLaunch({
  hasStoredAccount,
  hasPersistedAccounts,
}: {
  hasStoredAccount: boolean
  hasPersistedAccounts: boolean
}): Promise<WebOAuthLaunchResult> {
  if (hasOAuthCallbackParams()) {
    const client = getOAuthClient()
    const result: {session?: OAuthSession} | undefined = await client.init()
    if (result?.session) {
      window.history.replaceState(null, '', window.location.pathname)
      return {
        kind: 'session',
        input: {kind: 'public', session: result.session},
        source: 'callback',
      }
    }
  }

  if (isBffAuthCallbackPath()) {
    const params = new URLSearchParams(window.location.search)
    const authError = params.get('auth_error')
    const wasPending = consumePendingBffWebLogin()
    window.history.replaceState(null, '', '/')

    // Ignore unsolicited `/auth/bff/callback` navigations (including spoofed `?auth_error=`).
    if (!wasPending) {
      return {kind: 'none'}
    }
    if (authError) {
      logger.error('BFF OAuth callback returned error', {authError})
      return {kind: 'error', authError}
    }
    try {
      const input = await completeBffWebCallback({
        did: params.get('did') ?? undefined,
      })
      return {kind: 'session', input, source: 'callback'}
    } catch (e) {
      logger.error('BFF OAuth callback failed on launch', {
        error: e instanceof Error ? e.message : String(e),
      })
      return {kind: 'error', authError: 'callback_failed'}
    }
  }

  if (!hasStoredAccount && !hasPersistedAccounts && hasBffSessionHintCookie()) {
    await features.init
    if (isBffOAuthEnabled()) {
      const recovered = await recoverBffWebSessionFromCookie()
      if (recovered) {
        return {
          kind: 'session',
          input: recovered,
          source: 'cookie_recovery',
        }
      }
    }
  }

  return {kind: 'none'}
}
