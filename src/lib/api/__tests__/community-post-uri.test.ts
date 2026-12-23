import {isCommunityPostUri, isPeerModLabelableUri} from '../community-post'

const SPACE = 'at://did:plc:community/space/community.blacksky.feed/private'

describe(isCommunityPostUri, () => {
  it.each([
    ['a stub post', 'at://did:plc:alice/community.blacksky.feed.post/3kabc'],
    ['a space post', `${SPACE}/did:plc:alice/app.bsky.feed.post/3kabc`],
    ['a space like', `${SPACE}/did:plc:alice/app.bsky.feed.like/3klike`],
  ])('treats %s as community content', (_name, uri) => {
    expect(isCommunityPostUri(uri)).toBe(true)
  })

  it.each([undefined, 'at://did:plc:alice/app.bsky.feed.post/3kabc', SPACE])(
    'leaves public content alone: %p',
    uri => {
      expect(isCommunityPostUri(uri)).toBe(false)
    },
  )
})

describe(isPeerModLabelableUri, () => {
  it.each([
    ['a public post', 'at://did:plc:alice/app.bsky.feed.post/3kabc'],
    ['a stub post', 'at://did:plc:alice/community.blacksky.feed.post/3kabc'],
  ])('lets peer mods label %s', (_name, uri) => {
    expect(isPeerModLabelableUri(uri)).toBe(true)
  })

  it.each([
    ['a space post', `${SPACE}/did:plc:alice/app.bsky.feed.post/3kabc`],
    [
      'an at:space/ post',
      'at:space/did:plc:alice/community.blacksky.audience/mutuals/did:plc:bob/app.bsky.feed.post/3kabc',
    ],
    ['a public like', 'at://did:plc:alice/app.bsky.feed.like/3kabc'],
  ])('keeps %s out of peer mod labels', (_name, uri) => {
    expect(isPeerModLabelableUri(uri)).toBe(false)
  })
})
