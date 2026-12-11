import {XrpcResponseError} from '@atproto/lex'

import {tools} from '#/lexicons'
import {classifyAppealError} from '../appealErrors'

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
    ['unknown', xrpcError('InternalServerError', 'Something went wrong', 500)],
  ] as const)('classifies %s', (kind, error) => {
    expect(classifyAppealError(error)).toBe(kind)
  })
})
