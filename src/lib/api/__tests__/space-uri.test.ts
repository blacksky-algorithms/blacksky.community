import {
  isSpaceRecordUri,
  isSpaceUri,
  parseSpaceRecordUri,
  parseSpaceUri,
  recordUriInSpace,
  spaceOfRecordUri,
  spaceRecordAuthor,
  spaceRecordCollection,
  spaceUriOf,
} from '../space-uri'

const OLD_SPACE = 'at://did:plc:community/space/community.blacksky.feed/self'
const OLD_RECORD = `${OLD_SPACE}/did:plc:alice/app.bsky.feed.post/3kabc`
const SPACE = 'at:space/did:plc:community/community.blacksky.feed/self'
const RECORD = `${SPACE}/did:plc:alice/app.bsky.feed.post/3kabc`
const STUB = 'at://did:plc:alice/community.blacksky.feed.post/3kabc'

const PARTS = {
  spaceDid: 'did:plc:community',
  spaceType: 'community.blacksky.feed',
  skey: 'self',
  authorDid: 'did:plc:alice',
  collection: 'app.bsky.feed.post',
  rkey: '3kabc',
}

describe('space uris', () => {
  it.each([
    ['at://', OLD_SPACE, OLD_RECORD],
    ['at:space/', SPACE, RECORD],
  ])('parses the %s form into its parts', (_form, space, record) => {
    expect(parseSpaceRecordUri(record)).toEqual(PARTS)
    expect(parseSpaceUri(space)).toEqual({
      spaceDid: PARTS.spaceDid,
      spaceType: PARTS.spaceType,
      skey: PARTS.skey,
    })
    expect(spaceRecordAuthor(record)).toBe('did:plc:alice')
    expect(spaceRecordCollection(record)).toBe('app.bsky.feed.post')
  })

  it.each([
    ['at://', OLD_SPACE, OLD_RECORD],
    ['at:space/', SPACE, RECORD],
  ])('tells a %s space from a record inside it', (_form, space, record) => {
    expect(isSpaceUri(space)).toBe(true)
    expect(isSpaceUri(record)).toBe(true)
    expect(isSpaceRecordUri(record)).toBe(true)
    expect(isSpaceRecordUri(space)).toBe(false)
    expect(parseSpaceUri(record)).toBeNull()
    expect(parseSpaceRecordUri(space)).toBeNull()
  })

  it.each([
    ['at://', OLD_SPACE, OLD_RECORD],
    ['at:space/', SPACE, RECORD],
  ])('answers a %s record in the form it came in', (_form, space, record) => {
    expect(spaceOfRecordUri(record)).toBe(space)
    expect(
      recordUriInSpace(space, 'did:plc:alice', 'app.bsky.feed.post', '3kabc'),
    ).toBe(record)
  })

  it('formats parsed parts as the at:// form', () => {
    expect(spaceUriOf(parseSpaceRecordUri(RECORD)!)).toBe(OLD_SPACE)
  })

  it.each([
    ['a record as the space', RECORD, 'did:plc:alice'],
    ['a handle author', SPACE, 'alice.test'],
    ['nothing', undefined, 'did:plc:alice'],
  ])('builds no record uri from %s', (_name, space, author) => {
    expect(
      recordUriInSpace(space, author, 'app.bsky.feed.post', '3kabc'),
    ).toBeNull()
  })

  it.each([
    ['a post whose rkey is space', 'at://did:plc:a/app.bsky.feed.post/space'],
    ['a public post', 'at://did:plc:alice/app.bsky.feed.post/3kabc'],
    ['the legacy community stub', STUB],
    ['a handle author', `${SPACE}/alice.test/app.bsky.feed.post/3kabc`],
    ['a handle space', 'at:space/community.test/community.blacksky.feed/self'],
    ['a truncated record', `${SPACE}/did:plc:alice/app.bsky.feed.post`],
    ['an extra segment', `${RECORD}/extra`],
    ['a query', `${RECORD}?x=1`],
    ['a fragment', `${RECORD}#x`],
    ['both markers', `at:space/did:plc:community/space/a.b/self`],
    ['nothing', undefined],
  ])('rejects %s', (_name, uri) => {
    expect(isSpaceUri(uri)).toBe(false)
    expect(isSpaceRecordUri(uri)).toBe(false)
    expect(parseSpaceRecordUri(uri)).toBeNull()
    expect(spaceRecordAuthor(uri)).toBeNull()
    expect(spaceOfRecordUri(uri)).toBeNull()
    expect(parseSpaceUri(uri)).toBeNull()
  })
})
