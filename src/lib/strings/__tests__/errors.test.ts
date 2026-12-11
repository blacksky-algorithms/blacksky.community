import {LexError, XrpcResponseError} from '@atproto/lex'
import {beforeAll, describe, expect, it} from '@jest/globals'
import {i18n} from '@lingui/core'

import {BffHttpError, formatBffErrorCode} from '#/state/session/bff-errors'
import {cleanError} from '../errors'

/*
 * `cleanError` returns translated copy, so a locale has to be active. With no
 * catalog loaded, Lingui falls back to the source message.
 */
beforeAll(() => {
  i18n.loadAndActivate({locale: 'en', messages: {}})
})

/**
 * A stand-in for the method schema an `XrpcResponseError` is built against.
 * The generated lexicons are not available yet, and `XrpcResponseError` only
 * reads `method` back out for `matchesSchemaErrors()`, which these tests never
 * call - so a minimal object is enough.
 */
const method = {
  nsid: 'com.atproto.server.createAccount',
  type: 'procedure',
  errors: ['HandleNotAvailable'],
} as unknown as ConstructorParameters<typeof XrpcResponseError>[0]

/** An error as the lex client builds one from a JSON error response body. */
function xrpcResponseError(
  error: string,
  message: string,
  status: number = 400,
) {
  return new XrpcResponseError(method, new Response(null, {status}), {
    encoding: 'application/json',
    body: {error, message},
  })
}

/**
 * An error as the lex client builds one from a response with no XRPC error
 * payload: the code is derived from the HTTP status, and the message is a
 * generic overview of the response.
 */
function xrpcStatusError(status: number) {
  return new XrpcResponseError(method, new Response(null, {status}), undefined)
}

describe('cleanError', () => {
  it('surfaces the clean message of a lex error', () => {
    const e = xrpcResponseError('HandleNotAvailable', 'Handle already taken')
    // The raw stringification is class- and code-prefixed, so it must not leak.
    expect(e.toString()).toBe(
      'XrpcResponseError: [HandleNotAvailable] Handle already taken',
    )
    expect(cleanError(e)).toBe('Handle already taken')
  })

  it('falls back to the lexicon code when a lex error has no message', () => {
    // `Error` defaults an absent message to the empty string.
    const e = new LexError('InvalidRequest')
    expect(e.toString()).toBe('LexError: [InvalidRequest] ')
    expect(cleanError(e)).toBe('InvalidRequest')
  })

  it('matches the upstream-failure branch on a lex error code', () => {
    // 502 maps to the space-free `UpstreamFailure` lexicon code.
    const e = xrpcStatusError(502)
    expect(e.error).toBe('UpstreamFailure')
    expect(cleanError(e)).toBe(
      'The server appears to be experiencing issues. Please try again in a few moments.',
    )
  })

  it('matches NotEnoughResources', () => {
    expect(cleanError(xrpcStatusError(503))).toBe(
      'The server appears to be experiencing issues. Please try again in a few moments.',
    )
  })

  it('matches the app-password branch on a lex error message', () => {
    const e = xrpcResponseError('InvalidToken', 'Bad token scope')
    expect(cleanError(e)).toBe(
      'This feature is not available while using an App Password. Please sign in with your main password.',
    )
  })

  it('matches the network-error branch on a lex error message', () => {
    const e = xrpcResponseError('InternalServerError', 'Failed to fetch', 500)
    expect(cleanError(e)).toBe(
      'Unable to connect. Please check your internet connection and try again.',
    )
  })

  it('matches Expo fetch network errors', () => {
    const e = new Error(
      'Unexpected fetchHandler() error: fetch failed: UnexpectedException: The network connection was lost. (at ExpoModulesCore/Promise.swift:56)',
    )
    expect(cleanError(e)).toBe(
      'Unable to connect. Please check your internet connection and try again.',
    )
  })

  it('surfaces the authentication-required code of a lex error', () => {
    /*
     * The lex client derives `AuthenticationRequired` from a 401 with no XRPC
     * payload, where the pre-migration client used the spaced
     * "Authentication Required".
     * Neither is special-cased in `cleanError`, so what matters is that the
     * class- and code-prefixed stringification does not reach the user.
     */
    const e = xrpcStatusError(401)
    expect(e.error).toBe('AuthenticationRequired')
    expect(cleanError(e)).toBe('Upstream server responded with a 401 error')
  })

  it('strips a leading "Error: " from a plain error', () => {
    expect(cleanError(new Error('Something broke'))).toBe('Something broke')
  })

  it('passes strings through', () => {
    expect(cleanError('Something broke')).toBe('Something broke')
    expect(cleanError('')).toBe('')
    expect(cleanError(undefined)).toBe('')
  })

  describe('BFF OAuth error mappings', () => {
    const codeCases: Array<{code: string; status: number; expected: string}> = [
      {
        code: 'identity_resolution_failed',
        status: 400,
        expected:
          "We couldn't find that account. Check your handle and try again.",
      },
      {
        code: 'upstream_oauth_error',
        status: 502,
        expected:
          'Unable to connect to your hosting provider right now. Please try again in a moment.',
      },
      {
        code: 'token_exchange_failed',
        status: 502,
        expected:
          'Unable to connect to your hosting provider right now. Please try again in a moment.',
      },
      {
        code: 'upstream_unavailable',
        status: 503,
        expected:
          'Unable to connect to your hosting provider right now. Please try again in a moment.',
      },
      {
        code: 'database_unavailable',
        status: 503,
        expected:
          'Unable to connect to your hosting provider right now. Please try again in a moment.',
      },
      {
        code: 'access_denied',
        status: 400,
        expected: 'Sign-in was canceled.',
      },
      {
        code: 'invalid_state',
        status: 400,
        expected: 'Sign-in timed out. Please try signing in again.',
      },
      {
        code: 'login_csrf_rejected',
        status: 403,
        expected:
          "Sign-in couldn't be completed. Make sure cookies are enabled and try again.",
      },
      {
        code: 'account_limit_exceeded',
        status: 409,
        expected:
          "You've reached the maximum number of signed-in accounts on this browser. Sign out of an account to add another.",
      },
      {
        code: 'session_revoked',
        status: 401,
        expected: 'Your session has expired. Please sign in again.',
      },
      {
        code: 'session_expired',
        status: 401,
        expected: 'Your session has expired. Please sign in again.',
      },
      {
        code: 'invalid_session',
        status: 401,
        expected: 'Your session has expired. Please sign in again.',
      },
      {
        code: 'issuer_verification_failed',
        status: 400,
        expected: 'Sign-in failed. Please try again.',
      },
      {
        code: 'invalid_oauth_response',
        status: 400,
        expected: 'Sign-in failed. Please try again.',
      },
      {
        code: 'missing_refresh_token',
        status: 400,
        expected: 'Sign-in failed. Please try again.',
      },
      {
        code: 'oauth_error',
        status: 400,
        expected: 'Sign-in failed. Please try again.',
      },
      {
        code: 'internal_error',
        status: 500,
        expected: 'Sign-in failed. Please try again.',
      },
    ]

    it.each(codeCases)(
      'maps structured BffHttpError($code) to user-friendly copy',
      ({code, status, expected}) => {
        const err = new BffHttpError(status, 'Internal server detail', {
          error: code,
        })
        expect(cleanError(err)).toBe(expected)
      },
    )

    it.each(codeCases)(
      'maps exact BFF error code "$code" via formatBffErrorCode',
      ({code, expected}) => {
        expect(formatBffErrorCode(code)).toBe(expected)
      },
    )

    it('returns undefined from formatBffErrorCode for unknown or substring-only values', () => {
      expect(formatBffErrorCode(undefined)).toBeUndefined()
      expect(formatBffErrorCode('callback_failed')).toBeUndefined()
      expect(formatBffErrorCode('prefix_internal_error_suffix')).toBeUndefined()
    })

    it('maps "authorization server discovery or PAR failed" on BffHttpError only', () => {
      const expected =
        'Unable to connect to your hosting provider right now. Please try again in a moment.'
      const err = new BffHttpError(
        502,
        'authorization server discovery or PAR failed',
      )
      expect(cleanError(err)).toBe(expected)
      expect(cleanError('authorization server discovery or PAR failed')).toBe(
        'authorization server discovery or PAR failed',
      )
    })

    it('does not rewrite unrelated app/XRPC/network errors whose text contains BFF code substrings', () => {
      expect(cleanError(new Error('unexpected internal_error in feed'))).toBe(
        'unexpected internal_error in feed',
      )
      expect(cleanError(new Error('invalid_state during upload'))).toBe(
        'invalid_state during upload',
      )
      expect(cleanError(new Error('access_denied for resource'))).toBe(
        'access_denied for resource',
      )
      expect(
        cleanError(xrpcResponseError('InternalError', 'internal_error', 500)),
      ).toBe('internal_error')
      expect(cleanError(new Error('Failed to fetch (internal_error)'))).toBe(
        'Unable to connect. Please check your internet connection and try again.',
      )
    })
  })
})
