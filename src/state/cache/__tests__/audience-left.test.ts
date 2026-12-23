import {act, renderHook} from '@testing-library/react-native'

import {type app} from '#/lexicons'

jest.mock('#/lib/api/audience', () => ({
  audienceOwnerOf: (uri: string) =>
    uri.startsWith('at:space/') && uri.includes('/community.blacksky.audience/')
      ? uri.split('/')[1]
      : undefined,
  isCloseFriendsUri: (uri: string) =>
    uri.includes('/community.blacksky.audience/close-friends/'),
}))
jest.mock('#/state/session', () => ({useAgent: jest.fn()}))
jest.mock('#/state/queries/notifications/feed', () => ({
  findAllPostsInQueryData: function* () {},
}))
jest.mock('#/view/com/posts/PostFeedErrorMessage', () => ({
  KnownError: {FeedSignedInOnly: 'FeedSignedInOnly'},
}))
jest.mock('#/state/queries/usePostThread', () => ({
  usePostThreadContext: jest.fn(),
}))

import {type AtUriString} from '@atproto/syntax'

import {
  forgetAudiencesLeft,
  isAudienceLeft,
  listenAudiencesLeft,
  setAudienceLeft,
  setCloseFriendsLeft,
} from '#/state/cache/audience-left'
import {POST_TOMBSTONE, usePostShadow} from '#/state/cache/post-shadow'

const ALICE = 'did:plc:alice'
const BOB = 'did:plc:bob'
const CAROL = 'did:plc:carol'
const SPACE = `at:space/${ALICE}/community.blacksky.audience/mutuals`

const record = (author: string, space = SPACE) => ({
  uri: `${space}/${author}/app.bsky.feed.post/3kabc`,
  author: {did: author},
})

function post(author: string, uri?: string): app.bsky.feed.defs.PostView {
  return {
    uri: (uri ?? record(author).uri) as AtUriString,
    cid: 'bafyreipost',
    author: {did: author as `did:${string}:${string}`, handle: 'user.test'},
    record: {$type: 'app.bsky.feed.post', text: 'hello'},
    indexedAt: '2026-12-23T00:00:00.000Z',
  }
}

afterEach(() => forgetAudiencesLeft())

describe('an audience the viewer left', () => {
  it("hides the owner's posts and other people's replies, and keeps the viewer's own", () => {
    setAudienceLeft(BOB, ALICE, true)

    expect(isAudienceLeft(record(ALICE))).toBe(true)
    expect(isAudienceLeft(record(CAROL))).toBe(true)
    expect(isAudienceLeft(record(BOB))).toBe(false)
  })

  it("leaves public posts and other owners' audiences alone", () => {
    setAudienceLeft(BOB, ALICE, true)

    expect(
      isAudienceLeft({
        uri: `at://${ALICE}/app.bsky.feed.post/3kabc`,
        author: {did: ALICE},
      }),
    ).toBe(false)
    expect(
      isAudienceLeft(
        record(CAROL, `at:space/${CAROL}/community.blacksky.audience/mutuals`),
      ),
    ).toBe(false)
  })

  it("hides only what is for close friends once the viewer leaves an owner's close friends", () => {
    const chosen = `at:space/${ALICE}/community.blacksky.audience/close-friends`
    setCloseFriendsLeft(BOB, ALICE, true)

    expect(isAudienceLeft(record(ALICE, chosen))).toBe(true)
    expect(isAudienceLeft(record(CAROL, chosen))).toBe(true)
    expect(isAudienceLeft(record(BOB, chosen))).toBe(false)
    expect(isAudienceLeft(record(ALICE))).toBe(false)

    setCloseFriendsLeft(BOB, ALICE, false)
    expect(isAudienceLeft(record(ALICE, chosen))).toBe(false)
  })

  it('forgets who left close friends for the next account', () => {
    const chosen = `at:space/${ALICE}/community.blacksky.audience/close-friends`
    const onChange = jest.fn()
    const stop = listenAudiencesLeft(onChange)
    setCloseFriendsLeft(BOB, ALICE, true)
    forgetAudiencesLeft()
    stop()

    expect(onChange).toHaveBeenCalledTimes(2)
    expect(isAudienceLeft(record(ALICE, chosen))).toBe(false)
  })

  it('shows the posts again once the viewer is back', () => {
    setAudienceLeft(BOB, ALICE, true)
    setAudienceLeft(BOB, ALICE, false)

    expect(isAudienceLeft(record(ALICE))).toBe(false)
  })

  it('tells listeners only of a change', () => {
    const onChange = jest.fn()
    const stop = listenAudiencesLeft(onChange)

    setAudienceLeft(BOB, ALICE, false)
    expect(onChange).not.toHaveBeenCalled()
    setAudienceLeft(BOB, ALICE, true)
    setAudienceLeft(BOB, ALICE, true)
    expect(onChange).toHaveBeenCalledTimes(1)
    forgetAudiencesLeft()
    forgetAudiencesLeft()
    expect(onChange).toHaveBeenCalledTimes(2)

    stop()
    setAudienceLeft(BOB, ALICE, true)
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('is forgotten for the next account', () => {
    setAudienceLeft(BOB, ALICE, true)
    forgetAudiencesLeft()

    expect(isAudienceLeft(record(ALICE))).toBe(false)
  })
})

describe('a loaded post in an audience the viewer leaves', () => {
  it('goes at once and comes back when the viewer does', () => {
    const loaded = post(ALICE)
    const {result} = renderHook(() => usePostShadow(loaded))
    expect(result.current).not.toBe(POST_TOMBSTONE)

    act(() => setAudienceLeft(BOB, ALICE, true))
    expect(result.current).toBe(POST_TOMBSTONE)

    act(() => setAudienceLeft(BOB, ALICE, false))
    expect(result.current).not.toBe(POST_TOMBSTONE)
  })

  it("stays when it is the viewer's own or is public", () => {
    const [mine, shared] = [
      post(BOB),
      post(ALICE, `at://${ALICE}/app.bsky.feed.post/3kabc`),
    ]
    const own = renderHook(() => usePostShadow(mine))
    const open = renderHook(() => usePostShadow(shared))

    act(() => setAudienceLeft(BOB, ALICE, true))

    expect(own.result.current).not.toBe(POST_TOMBSTONE)
    expect(open.result.current).not.toBe(POST_TOMBSTONE)
  })
})
