import {withoutLinks, withoutPrivatePost} from './private'

const SPACE = 'at:space/did:plc:alice/community.blacksky.audience/mutuals'
const POST = `${SPACE}/did:plc:bob/app.bsky.feed.post/3kreply`

describe('withoutPrivatePost', () => {
  it('keeps an event about a public post as it is', () => {
    const payload = {
      uri: 'at://did:plc:bob/app.bsky.feed.post/3k',
      authorDid: 'did:plc:bob',
      logContext: 'FeedItem',
    }

    expect(withoutPrivatePost(payload)).toBe(payload)
  })

  it.each([
    ['a post in a space', POST],
    ['a space', SPACE],
    [
      'a post in a space, in the older form',
      'at://did:plc:alice/space/community.blacksky.audience/mutuals/did:plc:bob/app.bsky.feed.post/3kreply',
    ],
  ])('drops the address of %s and every account beside it', (_name, uri) => {
    expect(
      withoutPrivatePost({
        uri,
        authorDid: 'did:plc:bob',
        contextProfileDid: 'did:plc:alice',
        did: 'did:plc:carol',
        logContext: 'FeedItem',
        position: 3,
        feedDescriptor: undefined,
      }),
    ).toEqual({logContext: 'FeedItem', position: 3, feedDescriptor: undefined})
  })

  it('drops a feed that is named by an account, and keeps one that is not', () => {
    expect(
      withoutPrivatePost({
        uri: POST,
        feedDescriptor: 'author|did:plc:alice|posts_and_author_threads',
      }),
    ).toEqual({})
    expect(
      withoutPrivatePost({uri: POST, feedDescriptor: 'following'}),
    ).toEqual({feedDescriptor: 'following'})
  })

  it('drops a signed link to the video of a private post', () => {
    const playlist = `https://video.test/vid/did%3Aplc%3Abob/bafkvideo/playlist.m3u8?space=${encodeURIComponent(SPACE)}&exp=1&sig=abc`

    expect(
      withoutPrivatePost({
        surface: 'feed',
        errorClass: 'PlayerError',
        errorMessage: `could not load ${playlist}`.slice(0, 64),
        playlist,
      }),
    ).toEqual({surface: 'feed', errorClass: 'PlayerError'})
  })

  it('keeps a link to a public video, and reads one it cannot decode', () => {
    const payload = {
      playlist: 'https://video.test/vid/did%3Aplc%3Abob/bafk/playlist.m3u8',
      errorMessage: '100% broken %E0%A4%A',
    }

    expect(withoutPrivatePost(payload)).toBe(payload)
    expect(
      withoutPrivatePost({
        errorMessage: 'bad %E0%A4%A at%3Aspace%2Fdid%3Aplc%3Aalice',
        actor: 'did%3Aplc%3Abob %E0%A4%A',
        surface: 'feed',
      }),
    ).toEqual({surface: 'feed'})
  })

  it('finds the address under any name', () => {
    expect(
      withoutPrivatePost({quoteUri: POST, parentUri: POST, hasQuote: true}),
    ).toEqual({hasQuote: true})
  })

  it.each([undefined, null, 'text', 3])('passes %s through', payload => {
    expect(withoutPrivatePost(payload)).toBe(payload)
  })
})

describe('withoutLinks', () => {
  it('keeps what is not text that could hold a link or an account', () => {
    expect(
      withoutLinks({
        hlsError: {detail: 'manifestLoadError', reason: `403 for ${POST}`},
        media: {errorCode: 4, errorMessage: 'https://video.test/a.m3u8'},
        fragment: undefined,
        tried: ['level 0', 'did%3Aplc%3Abob', {url: 'blob://x', sn: 3}],
        playlist: `https://video.test/p.m3u8?space=${encodeURIComponent(SPACE)}`,
        lifecycle: {documentVisibility: 'visible', hlsIsCurrent: true},
      }),
    ).toEqual({
      hlsError: {detail: 'manifestLoadError'},
      media: {errorCode: 4},
      fragment: undefined,
      tried: ['level 0', 'did%3Aplc%3Abob', {sn: 3}],
      lifecycle: {documentVisibility: 'visible', hlsIsCurrent: true},
    })
  })
})
