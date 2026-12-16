import {XrpcResponseError} from '@atproto/lex'
import {i18n} from '@lingui/core'

import {tools} from '#/lexicons'
import {classifyAppealError, getAppealOutcome} from '../appealErrors'

function xrpcError(error: string, message: string, status: number) {
  return new XrpcResponseError(
    tools.ozone.inbox.appealActionedSubject.main,
    new Response(null, {status}),
    {encoding: 'application/json', body: {error, message}},
  )
}

describe('classifyAppealError', () => {
  it.each([
    [
      'pending',
      xrpcError('AlreadyAppealed', 'Awaiting decision on previous appeal', 403),
    ],
    [
      'decided',
      xrpcError(
        'AlreadyAppealed',
        'No new appealable action since the previous appeal',
        403,
      ),
    ],
    [
      'alreadyAppealed',
      xrpcError('AlreadyAppealed', 'Moderation action not found', 403),
    ],
    [
      'notAppealable',
      xrpcError('NotAppealable', 'No matching moderation action', 403),
    ],
    [
      'windowClosed',
      xrpcError('AppealWindowExpired', 'Appeal window has expired', 403),
    ],
    [
      'recorded',
      xrpcError(
        'InternalServerError',
        'Appeal was recorded but its subject could not be read back',
        500,
      ),
    ],
    [
      'unavailable',
      xrpcError('UpstreamFailure', 'Upstream service unreachable', 502),
    ],
    ['signInAgain', xrpcError('InvalidToken', 'Bad token scope', 400)],
    ['network', new TypeError('Network request failed')],
    [
      'invalidSubject',
      xrpcError('InvalidAppealSubject', 'Unknown appeal action reference', 400),
    ],
    ['unknown', xrpcError('InternalServerError', 'Something went wrong', 500)],
  ] as const)('classifies %s', (kind, error) => {
    expect(classifyAppealError(error)).toBe(kind)
  })
})

describe('getAppealOutcome', () => {
  i18n.loadAndActivate({locale: 'en', messages: {}})

  it('counts an appeal that was recorded but not read back as sent', () => {
    expect(
      getAppealOutcome(
        i18n,
        xrpcError(
          'InternalServerError',
          'Appeal was recorded but its subject could not be read back',
          500,
        ),
      ),
    ).toEqual({status: 'sent'})
  })

  it('reports an appeal awaiting a decision as pending', () => {
    expect(
      getAppealOutcome(
        i18n,
        xrpcError(
          'AlreadyAppealed',
          'Awaiting decision on previous appeal',
          403,
        ),
      ),
    ).toEqual({
      status: 'pending',
      message: "You've already appealed and it's being reviewed.",
    })
  })

  it('asks to reload when the appealed content is invalid', () => {
    expect(
      getAppealOutcome(
        i18n,
        xrpcError(
          'InvalidAppealSubject',
          'Unknown appeal action reference',
          400,
        ),
      ),
    ).toEqual({
      status: 'error',
      kind: 'invalidSubject',
      message: "This content couldn't be appealed. Reload and try again.",
      isFinal: true,
    })
  })

  it('lets a network failure be retried', () => {
    expect(
      getAppealOutcome(i18n, new TypeError('Network request failed')),
    ).toMatchObject({status: 'error', kind: 'network', isFinal: false})
  })
})
