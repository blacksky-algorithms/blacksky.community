import {t} from '@lingui/core/macro'

export class BffHttpError extends Error {
  readonly status: number
  readonly error?: string
  readonly fromBffAuthHeader: boolean
  readonly fromSessionEndpoint: boolean

  constructor(
    status: number,
    message: string,
    options?: {
      error?: string
      fromBffAuthHeader?: boolean
      fromSessionEndpoint?: boolean
    },
  ) {
    super(message)
    this.name = 'BffHttpError'
    this.status = status
    this.error = options?.error
    this.fromBffAuthHeader = options?.fromBffAuthHeader ?? false
    this.fromSessionEndpoint = options?.fromSessionEndpoint ?? false
  }
}

export function formatBffErrorCode(
  code: string | undefined,
): string | undefined {
  switch (code) {
    case 'identity_resolution_failed':
      return t`We couldn't find that account. Check your handle and try again.`
    case 'upstream_oauth_error':
    case 'token_exchange_failed':
    case 'upstream_unavailable':
    case 'database_unavailable':
      return t`Unable to connect to your hosting provider right now. Please try again in a moment.`
    case 'access_denied':
      return t`Sign-in was canceled.`
    case 'invalid_state':
      return t`Sign-in timed out. Please try signing in again.`
    case 'login_csrf_rejected':
      return t`Sign-in couldn't be completed. Make sure cookies are enabled and try again.`
    case 'account_limit_exceeded':
      return t`You've reached the maximum number of signed-in accounts on this browser. Sign out of an account to add another.`
    case 'session_revoked':
    case 'session_expired':
    case 'invalid_session':
      return t`Your session has expired. Please sign in again.`
    case 'issuer_verification_failed':
    case 'invalid_oauth_response':
    case 'missing_refresh_token':
    case 'oauth_error':
    case 'internal_error':
      return t`Sign-in failed. Please try again.`
    default:
      return undefined
  }
}

export function formatBffError(err: BffHttpError): string | undefined {
  const mapped = formatBffErrorCode(err.error)
  if (mapped) {
    return mapped
  }
  if (err.message.includes('authorization server discovery or PAR failed')) {
    return t`Unable to connect to your hosting provider right now. Please try again in a moment.`
  }
  return undefined
}
