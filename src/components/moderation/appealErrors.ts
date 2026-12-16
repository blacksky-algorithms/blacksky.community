import {type I18n} from '@lingui/core'
import {msg} from '@lingui/core/macro'

import {isNetworkError} from '#/lib/strings/errors'
import {getErrorName, getErrorStatus, matchXrpcError} from '#/lib/xrpc-error'
import {tools} from '#/lexicons'

export type AppealErrorKind =
  | 'pending'
  | 'recorded'
  | 'alreadyAppealed'
  | 'decided'
  | 'notAppealable'
  | 'windowClosed'
  | 'invalidSubject'
  | 'unavailable'
  | 'signInAgain'
  | 'network'
  | 'unknown'

export function classifyAppealError(e: unknown): AppealErrorKind {
  const message = e instanceof Error ? e.message : ''
  switch (matchXrpcError(e, tools.ozone.inbox.appealActionedSubject)) {
    case 'AlreadyAppealed':
      // Ozone reuses this code for three situations; only the message tells them apart.
      if (message.includes('Awaiting decision')) return 'pending'
      if (message.includes('No new appealable action')) return 'decided'
      return 'alreadyAppealed'
    case 'NotAppealable':
      return 'notAppealable'
    case 'AppealWindowExpired':
      return 'windowClosed'
    case 'InvalidAppealSubject':
      return 'invalidSubject'
  }
  const status = getErrorStatus(e)
  if (status === 500 && message.includes('Appeal was recorded')) {
    return 'recorded'
  }
  if (
    status === 502 ||
    status === 503 ||
    status === 504 ||
    getErrorName(e) === 'UpstreamFailure'
  ) {
    return 'unavailable'
  }
  if (getErrorName(e) === 'InvalidToken') return 'signInAgain'
  if (isNetworkError(e)) return 'network'
  return 'unknown'
}

/** Copy for the kinds that are shown as errors. */
export function appealErrorMessage(i18n: I18n, kind: AppealErrorKind): string {
  switch (kind) {
    case 'pending':
    case 'alreadyAppealed':
      return i18n._(msg`You've already appealed this decision.`)
    case 'decided':
      return i18n._(
        msg`Your earlier appeal has been decided. There's nothing new to appeal.`,
      )
    case 'notAppealable':
      return i18n._(msg`This decision can't be appealed in the app.`)
    case 'windowClosed':
      return i18n._(msg`The time to appeal this decision has passed.`)
    case 'invalidSubject':
      return i18n._(
        msg`This content couldn't be appealed. Reload and try again.`,
      )
    case 'unavailable':
      return i18n._(
        msg`Moderation isn't responding right now. Try again in a few minutes.`,
      )
    case 'signInAgain':
      return i18n._(msg`Sign out, then sign in again with your password.`)
    case 'network':
      return i18n._(
        msg`Unable to connect. Please check your internet connection and try again.`,
      )
    default:
      return i18n._(msg`Couldn't send your appeal. Please try again.`)
  }
}

export type AppealOutcome =
  | {status: 'sent'}
  | {status: 'pending'; message: string}
  | {
      status: 'error'
      kind: AppealErrorKind
      message: string
      /** Sending the same appeal again cannot succeed. */
      isFinal: boolean
    }

const FINAL_KINDS = new Set<AppealErrorKind>([
  'alreadyAppealed',
  'decided',
  'notAppealable',
  'windowClosed',
  'invalidSubject',
])

/** What a failed appealActionedSubject call means for the person appealing. */
export function getAppealOutcome(i18n: I18n, e: unknown): AppealOutcome {
  const kind = classifyAppealError(e)
  if (kind === 'recorded') return {status: 'sent'}
  if (kind === 'pending') {
    return {
      status: 'pending',
      message: i18n._(msg`You've already appealed and it's being reviewed.`),
    }
  }
  return {
    status: 'error',
    kind,
    message: appealErrorMessage(i18n, kind),
    isFinal: FINAL_KINDS.has(kind),
  }
}
