import {notificationToURL} from '../useNotificationHandler'

jest.mock('#/Navigation', () => ({}))

const SPACE = 'at:space/did:plc:community/community.blacksky.feed/self'
const SPACE_POST = `${SPACE}/did:plc:alice/app.bsky.feed.post/3kabc`
const SPACE_PATH = `/profile/did:plc:alice/post/3kabc?space=${encodeURIComponent(SPACE)}`
const payload = (reason: 'like' | 'reply', uri: string, subject: string) => ({
  reason,
  uri,
  subject,
  recipientDid: 'did:plc:me',
})

describe(notificationToURL, () => {
  it('routes a public post notification to the post', () => {
    const post = 'at://did:plc:alice/app.bsky.feed.post/3kabc'
    expect(notificationToURL(payload('reply', post, ''))).toBe(
      '/profile/did:plc:alice/post/3kabc',
    )
  })

  it('routes a like on a space post to its space permalink', () => {
    expect(notificationToURL(payload('like', '', SPACE_POST))).toBe(SPACE_PATH)
  })

  it('routes a space reply to its space permalink', () => {
    expect(notificationToURL(payload('reply', SPACE_POST, ''))).toBe(SPACE_PATH)
  })

  it('opens notifications for someone added to Close Friends', () => {
    const choice =
      'at:space/did:plc:alice/community.blacksky.audience/lists/did:plc:alice/community.blacksky.audience.closeFriend/did:plc:me'
    expect(
      notificationToURL({
        reason: 'close-friend-added',
        uri: choice,
        subject: '',
        recipientDid: 'did:plc:me',
      }),
    ).toBe('/notifications')
  })

  it('keeps the older address form of a space notification', () => {
    const olderSpace =
      'at://did:plc:community/space/community.blacksky.feed/self'
    const older = SPACE_POST.replace(SPACE, olderSpace)
    expect(notificationToURL(payload('reply', older, ''))).toBe(
      `/profile/did:plc:alice/post/3kabc?space=${encodeURIComponent(olderSpace)}`,
    )
  })
})
