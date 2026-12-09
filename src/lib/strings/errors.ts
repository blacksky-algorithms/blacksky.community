import {LexError} from '@atproto/lex'
import {t} from '@lingui/core/macro'

import {isNetworkError} from '#/lib/network-error'
import {isXrpcError} from '#/lib/xrpc-error'

export {isNetworkError} from '#/lib/network-error'

/**
 * The text to show the user when no special case applies.
 *
 * A `LexError` stringifies as `Class: [ErrorCode] message` (for example
 * `XrpcResponseError: [HandleNotAvailable] Handle already taken`), so its
 * `toString()` is never fit for display. Its `message` is the server's
 * human-readable text, so prefer that and fall back to the lexicon code for the
 * errors that carry no message.
 *
 * Everything else keeps the historical behaviour of stringifying and dropping a
 * leading `Error: `.
 */
function toDisplayString(e: unknown, str: string): string {
  if (e instanceof LexError) {
    return e.message || e.error
  }
  if (str.startsWith('Error: ')) {
    return str.slice('Error: '.length)
  }
  return str
}

function matchesErrorCode(e: unknown, str: string, code: string): boolean {
  if (str.includes(code)) {
    return true
  }
  if (e && typeof e === 'object') {
    if ('error' in e && e.error === code) {
      return true
    }
    if ('code' in e && e.code === code) {
      return true
    }
  }
  return false
}

export function cleanError(e: unknown): string {
  if (!e) {
    return ''
  }
  /*
   * Match against the full stringification rather than the display text: it
   * contains the error name and the lexicon code as well as the message, so a
   * single check covers both error shapes.
   */
  // oxlint-disable-next-line typescript/no-base-to-string
  const str = typeof e === 'string' ? e : e.toString()
  if (matchesErrorCode(e, str, 'identity_resolution_failed')) {
    return t`We couldn't find that account. Check your handle and try again.`
  }
  if (
    matchesErrorCode(e, str, 'upstream_oauth_error') ||
    matchesErrorCode(e, str, 'token_exchange_failed') ||
    matchesErrorCode(e, str, 'upstream_unavailable') ||
    matchesErrorCode(e, str, 'database_unavailable') ||
    str.includes('authorization server discovery or PAR failed')
  ) {
    return t`Unable to connect to your hosting provider right now. Please try again in a moment.`
  }
  if (matchesErrorCode(e, str, 'access_denied')) {
    return t`Sign-in was canceled.`
  }
  if (matchesErrorCode(e, str, 'invalid_state')) {
    return t`Sign-in timed out. Please try signing in again.`
  }
  if (matchesErrorCode(e, str, 'login_csrf_rejected')) {
    return t`Sign-in couldn't be completed. Make sure cookies are enabled and try again.`
  }
  if (matchesErrorCode(e, str, 'account_limit_exceeded')) {
    return t`You've reached the maximum number of signed-in accounts on this browser. Sign out of an account to add another.`
  }
  if (
    matchesErrorCode(e, str, 'issuer_verification_failed') ||
    matchesErrorCode(e, str, 'invalid_oauth_response') ||
    matchesErrorCode(e, str, 'missing_refresh_token') ||
    matchesErrorCode(e, str, 'oauth_error') ||
    matchesErrorCode(e, str, 'internal_error')
  ) {
    return t`Sign-in failed. Please try again.`
  }
  // the original value, not `str`, so wrapped causes are checked
  if (isNetworkError(e)) {
    return t`Unable to connect. Please check your internet connection and try again.`
  }
  /*
   * The legacy client named these with spaces ("Upstream Failure"); lexicon error
   * codes are space-free ("UpstreamFailure"). Match both while the app throws
   * both shapes.
   */
  if (
    str.includes('Upstream Failure') ||
    str.includes('UpstreamFailure') ||
    str.includes('NotEnoughResources') ||
    str.includes('pipethrough network error')
  ) {
    return t`The server appears to be experiencing issues. Please try again in a few moments.`
  }
  /**
   * @see https://github.com/bluesky-social/atproto/blob/255cfcebb54332a7129af768a93004e22c6858e3/packages/pds/src/actor-store/preference/transactor.ts#L24
   */
  if (
    str.includes('Do not have authorization to set preferences') &&
    str.includes('app.bsky.actor.defs#personalDetailsPref')
  ) {
    return t`You cannot update your birthdate while using an app password. Please sign in with your main password to update your birthdate.`
  }
  if (str.includes('Bad token scope') || str.includes('Bad token method')) {
    return t`This feature is not available while using an App Password. Please sign in with your main password.`
  }
  if (str.includes('OAuth credentials are not supported')) {
    return t`This feature is not available when signed in with OAuth. Please manage your account through your hosting provider's website.`
  }
  if (
    str.includes('ScopeMissingError') ||
    str.includes('Missing required scope')
  ) {
    return t`This feature is not available with your current session. Please manage your account through your hosting provider's website, or sign out and sign back in to refresh your permissions.`
  }
  if (
    str.includes('session was deleted by another process') ||
    str.includes('No refresh token available') ||
    str.includes('The session was revoked') ||
    matchesErrorCode(e, str, 'session_revoked') ||
    matchesErrorCode(e, str, 'session_expired') ||
    matchesErrorCode(e, str, 'invalid_session')
  ) {
    return t`Your session has expired. Please sign in again.`
  }
  if (
    str.includes('Database closed') ||
    str.includes('Database has been disposed')
  ) {
    return t`Session storage is unavailable. Please sign in again.`
  }
  if (str.includes('invalid_dpop_proof') && str.includes('iat claim')) {
    return t`Your device clock appears to be incorrect. Please check your system time settings and try again.`
  }
  if (str.includes('invalid_dpop_proof')) {
    return t`Authentication error. Please try signing in again.`
  }
  if (str.includes('Session resume timed out')) {
    return t`Sign in is taking too long. Please try again.`
  }
  if (
    str.includes('Token set sub mismatch') ||
    str.includes('Stored session sub mismatch')
  ) {
    return t`Session data is corrupted. Please sign in again.`
  }
  if (str.includes('Account has been suspended')) {
    return t`Account has been suspended`
  }
  if (str.includes('Account is deactivated')) {
    return t`Your account is deactivated. If you recently moved to a new hosting provider, reactivate to complete the migration.`
  }
  if (str.includes('Account has been taken down')) {
    return t`Account has been taken down`
  }
  if (str.includes('Account has been deleted')) {
    return t`Account has been deleted`
  }
  if (str.includes('Profile not found')) {
    return t`Profile not found`
  }
  if (str.includes('Unable to resolve handle')) {
    return t`Unable to resolve handle`
  }
  return toDisplayString(e, str)
}

/**
 * The PDS answers an app-password-scope rejection with the lexicon code
 * `InvalidToken` and a message of 'Bad token scope' or 'Bad token method'
 * (pipethrough), so the typed path matches the code AND the message. The
 * pre-migration check compared against 'TokenInvalid', which the PDS never
 * sends - the string fallback was doing all the work.
 */
export function isErrorMaybeAppPasswordPermissions(e: unknown) {
  if (isXrpcError(e)) {
    return (
      e.error === 'InvalidToken' &&
      (e.message.includes('Bad token scope') ||
        e.message.includes('Bad token method'))
    )
  }
  const str = String(e)
  return str.includes('Bad token scope') || str.includes('Bad token method')
}

/**
 * Intended to capture "User cancelled" or "Crop cancelled" errors
 * that we often get from expo modules such @bsky.app/expo-image-crop-tool
 *
 * The exact name has changed in the past so let's just see if the string
 * contains "cancel"
 */
export function isCancelledError(e: unknown) {
  const str = String(e).toLowerCase()
  return str.includes('cancel')
}

// TODO Replace this with error.shouldRetry() when available. -dsb
const RETRYABLE_ERRORS = [408, 425, 429, 500, 502, 503, 504, 522, 524]
export function isRetryableHttpStatus(status: number) {
  return RETRYABLE_ERRORS.includes(status)
}

export function shouldRetryError(e: unknown) {
  return isXrpcError(e) && e.shouldRetry()
}
