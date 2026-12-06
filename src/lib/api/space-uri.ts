import {
  AtUri,
  type DidString,
  isSpaceAtUriString,
  isSpaceRefString,
  type NsidString,
  type RecordKeyString,
  type SpaceAtUriString,
  SpaceRef,
} from '@atproto/syntax'

export const isSpaceRecordUri = (uri: unknown): uri is SpaceAtUriString =>
  isSpaceAtUriString(uri) && !isSpaceRefString(uri)

export const parseSpaceUri = (uri: unknown): SpaceRef | null => {
  if (typeof uri !== 'string') return null
  try {
    return SpaceRef.parse(uri)
  } catch {
    return null
  }
}

export const parseSpaceRecordUri = (uri: unknown) => {
  if (!isSpaceRecordUri(uri)) return null
  const {spaceDid, spaceType, skey, authorDid, collection, rkey} = new AtUri(
    uri,
  )
  if (!spaceDid || !spaceType || !skey || !authorDid) return null
  return {spaceDid, spaceType, skey, authorDid, collection, rkey}
}

export const spaceUriOf = (ref: {
  spaceDid: DidString
  spaceType: NsidString
  skey: RecordKeyString
}): string => new SpaceRef(ref.spaceDid, ref.spaceType, ref.skey).toString()

export const spaceOfRecordUri = (uri: unknown): string | null =>
  isSpaceRecordUri(uri) ? SpaceRef.for(uri).toString() : null

// Authorship comes from the URI's own author segment, never from the space DID
// or a repo the URI was fetched from.
export const spaceRecordAuthor = (uri: unknown): DidString | null =>
  parseSpaceRecordUri(uri)?.authorDid ?? null
