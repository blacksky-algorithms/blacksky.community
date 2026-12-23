import {
  buildPostSourceKey,
  setUnstablePostSource,
} from '../unstable-post-source'
import {type PostSource} from '../unstable-post-source'

jest.mock('#/logger', () => ({
  Logger: {
    create: () => ({debug: jest.fn(), warn: jest.fn()}),
    Context: {PostSource: 'post-source'},
  },
}))

const SPACE_POST =
  'at:space/did:plc:community/community.blacksky.feed/self/did:plc:alice/app.bsky.feed.post/3kabc'

describe('post source keys', () => {
  it('swaps the handle into a public post uri', () => {
    expect(
      buildPostSourceKey(
        'at://did:plc:alice/app.bsky.feed.post/3kabc',
        'alice.test',
      ),
    ).toBe('at://alice.test/app.bsky.feed.post/3kabc')
  })

  it('keeps a space post uri as its own key', () => {
    expect(buildPostSourceKey(SPACE_POST, 'alice.test')).toBe(SPACE_POST)
    expect(() =>
      setUnstablePostSource(SPACE_POST, {post: {}} as PostSource),
    ).not.toThrow()
  })
})
