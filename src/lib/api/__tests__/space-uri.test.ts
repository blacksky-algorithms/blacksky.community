import {
  isSpaceRecordUri,
  parseSpaceRecordUri,
  parseSpaceUri,
  spaceOfRecordUri,
  spaceRecordAuthor,
  spaceUriOf,
} from '../space-uri'

const SPACE = 'at:space/did:plc:community/community.blacksky.feed/self'
const RECORD = `${SPACE}/did:plc:alice/app.bsky.feed.post/3kabc`
const LEGACY_SPACE = 'at://did:plc:community/space/community.blacksky.feed/self'
const LEGACY_RECORD = `${LEGACY_SPACE}/did:plc:alice/app.bsky.feed.post/3kabc`
const STUB = 'at://did:plc:alice/community.blacksky.feed.post/3kabc'

describe('space uris', () => {
  it('parses a space record uri into its parts', () => {
    expect(parseSpaceRecordUri(RECORD)).toEqual({
      spaceDid: 'did:plc:community',
      spaceType: 'community.blacksky.feed',
      skey: 'self',
      authorDid: 'did:plc:alice',
      collection: 'app.bsky.feed.post',
      rkey: '3kabc',
    })
    expect(spaceRecordAuthor(RECORD)).toBe('did:plc:alice')
    expect(spaceOfRecordUri(RECORD)).toBe(SPACE)
  })

  it('formats the space back out of parsed parts', () => {
    expect(spaceUriOf(parseSpaceRecordUri(RECORD)!)).toBe(SPACE)
    expect(parseSpaceUri(SPACE)?.toString()).toBe(SPACE)
  })

  it('tells a space from a record inside it', () => {
    expect(isSpaceRecordUri(RECORD)).toBe(true)
    expect(isSpaceRecordUri(SPACE)).toBe(false)
    expect(parseSpaceUri(RECORD)).toBeNull()
    expect(parseSpaceRecordUri(SPACE)).toBeNull()
  })

  it.each([
    ['the legacy space form', LEGACY_SPACE],
    ['the legacy record form', LEGACY_RECORD],
    ['a public post', 'at://did:plc:alice/app.bsky.feed.post/3kabc'],
    ['the legacy community stub', STUB],
    ['a handle author', `${SPACE}/alice.test/app.bsky.feed.post/3kabc`],
    ['a truncated record', `${SPACE}/did:plc:alice/app.bsky.feed.post`],
    ['an extra segment', `${RECORD}/extra`],
    ['nothing', undefined],
  ])('rejects %s', (_name, uri) => {
    expect(isSpaceRecordUri(uri)).toBe(false)
    expect(parseSpaceRecordUri(uri)).toBeNull()
    expect(spaceRecordAuthor(uri)).toBeNull()
    expect(spaceOfRecordUri(uri)).toBeNull()
    expect(parseSpaceUri(uri)).toBeNull()
  })
})
