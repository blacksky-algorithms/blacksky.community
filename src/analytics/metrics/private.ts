import {isSpaceRecordUri, parseSpaceUri} from '#/lib/api/space-uri'

const SPACE_WITHIN = /at:space\/|at:\/\/did:[^/]+\/space\//

function decoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value.replace(/%3A/gi, ':').replace(/%2F/gi, '/')
  }
}

/** A space, a record in one, or a link that carries either. */
export const namesSpace = (value: unknown): boolean =>
  typeof value === 'string' &&
  (isSpaceRecordUri(value) ||
    parseSpaceUri(value) !== null ||
    SPACE_WITHIN.test(decoded(value)))

const namesAccount = (value: unknown): boolean =>
  typeof value === 'string' && decoded(value).includes('did:')

/**
 * What an event says about a post in a private space, without the post's
 * address, a link to its media or any account it names, in whatever field:
 * none of them is to leave the app. A feed is dropped with them when it is
 * named by an account.
 */
export function withoutPrivatePost<P>(payload: P): P {
  if (!payload || typeof payload !== 'object') return payload
  const entries = Object.entries(payload)
  if (!entries.some(([, value]) => namesSpace(value))) return payload
  return Object.fromEntries(
    entries.filter(
      ([key, value]) =>
        !/did$/i.test(key) && !namesSpace(value) && !namesAccount(value),
    ),
  ) as P
}

/**
 * What is known of a failure, at any depth, without the text that could
 * hold a link or an account: for a failure of something private.
 */
export function withoutLinks<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutLinks) as T
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([, held]) =>
          typeof held !== 'string' ||
          !(held.includes('://') || namesSpace(held) || namesAccount(held)),
      )
      .map(([key, held]) => [key, withoutLinks(held)]),
  ) as T
}
