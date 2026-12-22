/**
 * Permissioned-space URIs (proposal 0016 addressing), in both of its forms.
 *
 *   space:  at://{spaceDid}/space/{spaceType}/{skey}
 *           at:space/{spaceDid}/{spaceType}/{skey}
 *   record: {space}/{authorDid}/{collection}/{rkey}
 *
 * The `at://` form is NOT a valid at-uri. `@atproto/syntax` caps an at-uri at
 * authority/collection/rkey and requires the collection to be an NSID, and
 * `space` has no dots, so it fails `format: at-uri` validation and misparses
 * in `AtUri`. Never hand it to `AtUri`; use this instead.
 *
 * A URI keeps the form it arrived in: whoever named a space one way is
 * answered the same way.
 */

/** The literal segment that marks a URI as addressing permissioned data. */
export const SPACE_MARKER = 'space'

const AT_PREFIX = 'at://'
const SPACE_PREFIX = 'at:space/'

export type SpaceRef = {
  spaceDid: string
  spaceType: string
  skey: string
}

export type SpaceRecordRef = SpaceRef & {
  authorDid: string
  collection: string
  rkey: string
}

/**
 * True when `uri` addresses permissioned data, in either form.
 *
 * A public at-uri can never collide: its second segment is a collection NSID,
 * which always contains at least one dot, and `space` contains none.
 */
export const isSpaceUri = (uri?: string | null): boolean => {
  if (!uri) return false
  if (uri.startsWith(SPACE_PREFIX)) {
    return parseSpaceUri(uri) !== null || parseSpaceRecordUri(uri) !== null
  }
  if (!uri.startsWith(AT_PREFIX)) return false
  const parts = uri.slice(AT_PREFIX.length).split('/')
  return (parts.length === 4 || parts.length === 7) && parts[1] === SPACE_MARKER
}

/** True only for the 7-segment record form. */
export const isSpaceRecordUri = (uri?: string | null): boolean =>
  parseSpaceRecordUri(uri) !== null

const looksLikeDid = (value: string): boolean =>
  /^did:[a-z]+:[A-Za-z0-9._:%-]*[A-Za-z0-9._-]$/.test(value)

const isNonEmpty = (value: string): boolean => value.length > 0

/** The segments after the marker, or null if `uri` is in neither form. */
const segments = (uri: unknown): string[] | null => {
  if (typeof uri !== 'string') return null
  if (uri.startsWith(SPACE_PREFIX)) {
    // A query or fragment is not part of an address.
    return /[?#\s]/.test(uri) ? null : uri.slice(SPACE_PREFIX.length).split('/')
  }
  if (!uri.startsWith(AT_PREFIX)) return null
  const [spaceDid, marker, ...rest] = uri.slice(AT_PREFIX.length).split('/')
  return marker === SPACE_MARKER ? [spaceDid, ...rest] : null
}

/** Parse the 4-segment space form. Returns null for anything else. */
export const parseSpaceUri = (uri?: unknown): SpaceRef | null => {
  const parts = segments(uri)
  if (parts?.length !== 3) return null
  const [spaceDid, spaceType, skey] = parts
  if (!looksLikeDid(spaceDid) || !isNonEmpty(spaceType) || !isNonEmpty(skey)) {
    return null
  }
  return {spaceDid, spaceType, skey}
}

/**
 * Parse the 7-segment record form. Returns null for anything else — including
 * the 4-segment space form, a public at-uri, and near-misses at 6 or 8
 * segments.
 */
export const parseSpaceRecordUri = (uri?: unknown): SpaceRecordRef | null => {
  const parts = segments(uri)
  if (parts?.length !== 6) return null
  const [spaceDid, spaceType, skey, authorDid, collection, rkey] = parts
  if (
    !looksLikeDid(spaceDid) ||
    !looksLikeDid(authorDid) ||
    !isNonEmpty(spaceType) ||
    !isNonEmpty(skey) ||
    !isNonEmpty(collection) ||
    !isNonEmpty(rkey)
  ) {
    return null
  }
  return {spaceDid, spaceType, skey, authorDid, collection, rkey}
}

/** The space a record belongs to, as a URI in the `at://` form. */
export const spaceUriOf = (ref: SpaceRef): string =>
  `${AT_PREFIX}${ref.spaceDid}/${SPACE_MARKER}/${ref.spaceType}/${ref.skey}`

/** A record's URI inside `space`, in the form `space` is in, or null if either is malformed. */
export const recordUriInSpace = (
  space: unknown,
  authorDid: string,
  collection: string,
  rkey: string,
): string | null => {
  if (!parseSpaceUri(space)) return null
  const uri = `${space as string}/${authorDid}/${collection}/${rkey}`
  return parseSpaceRecordUri(uri) ? uri : null
}

/**
 * The author of a space record. Authorship comes from the URI's own
 * `authorDid` segment, never from a repo the URI was fetched from.
 */
export const spaceRecordAuthor = (uri?: string | null): string | null =>
  parseSpaceRecordUri(uri)?.authorDid ?? null

/** The collection of a space record. */
export const spaceRecordCollection = (uri?: string | null): string | null =>
  parseSpaceRecordUri(uri)?.collection ?? null

/** The space a record URI belongs to, in the record's own form, or null if it is not one. */
export const spaceOfRecordUri = (uri?: string | null): string | null => {
  const parsed = parseSpaceRecordUri(uri)
  if (!parsed) return null
  return uri!.startsWith(SPACE_PREFIX)
    ? uri!.split('/').slice(0, 4).join('/')
    : spaceUriOf(parsed)
}
