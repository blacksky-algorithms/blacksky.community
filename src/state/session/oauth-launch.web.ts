import {type OAuthSession} from '@atproto/oauth-client'

import {logger} from '#/logger'
import {features} from '#/analytics'
import {
  completeBffWebCallback,
  consumePendingBffWebLogin,
  recoverBffWebSessionFromCookie,
} from './bff-client.web'
import {isBffOAuthEnabled} from './bff-config'
import {type OAuthSessionInput} from './oauth-agent'
import {getOAuthClient} from './oauth-client.web'

export type WebOAuthLaunchResult =
  | {kind: 'session'; input: OAuthSessionInput}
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
      return {kind: 'session', input: {kind: 'public', session: result.session}}
    }
  }

  if (isBffAuthCallbackPath()) {
    const params = new URLSearchParams(window.location.search)
    const authError = params.get('auth_error')
    if (authError) {
      consumePendingBffWebLogin()
      logger.error('BFF OAuth callback returned error', {authError})
      window.history.replaceState(null, '', '/')
      return {kind: 'error', authError}
    }
    if (consumePendingBffWebLogin()) {
      try {
        const input = await completeBffWebCallback({
          did: params.get('did') ?? undefined,
        })
        await features.init
        window.history.replaceState(null, '', '/')
        return {kind: 'session', input}
      } catch (e) {
        logger.error('BFF OAuth callback failed on launch', {
          error: e instanceof Error ? e.message : String(e),
        })
        window.history.replaceState(null, '', '/')
        return {kind: 'error', authError: 'callback_failed'}
      }
    }
    // Ignore unsolicited `/auth/bff/callback` links not initiated by this tab.
    window.history.replaceState(null, '', '/')
    return {kind: 'none'}
  }

  if (!hasStoredAccount) {
    await features.init
    if (isBffOAuthEnabled() && !hasPersistedAccounts) {
      const recovered = await recoverBffWebSessionFromCookie()
      if (recovered) {
        return {kind: 'session', input: recovered}
      }
    }
  }

  return {kind: 'none'}
}
