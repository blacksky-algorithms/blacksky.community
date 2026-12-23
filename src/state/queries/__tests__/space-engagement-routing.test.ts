const mockGetSpacePostLikes = jest.fn()
const mockGetSpacePostQuotes = jest.fn()

jest.mock('#/lib/api/community', () => ({
  getSpacePostLikes: (...args: unknown[]) => mockGetSpacePostLikes(...args),
  getSpacePostQuotes: (...args: unknown[]) => mockGetSpacePostQuotes(...args),
}))
jest.mock('#/state/session', () => ({useAppviewClient: jest.fn()}))
jest.mock('#/lib/constants', () => ({
  HOME_APPVIEW_PINNED_OPTS: {service: 'did:web:home.test#bsky_appview'},
}))

import {type Client} from '@atproto/lex'

import {app} from '#/lexicons'
import {fetchLikedByPage} from '../post-liked-by'
import {fetchPostQuotesPage} from '../post-quotes'
import {fetchRepostedByPage} from '../post-reposted-by'

const SPACE = 'at://did:plc:space/space/community.blacksky.feed/test'
const SPACE_POST = `${SPACE}/did:plc:alice/app.bsky.feed.post/3kpost`
const PUBLIC_POST = 'at://did:plc:alice/app.bsky.feed.post/3kpost'
const LEGACY_POST = 'at://did:plc:alice/community.blacksky.feed.post/3kpost'

function mockClient() {
  const getLikes = jest.fn().mockResolvedValue({uri: PUBLIC_POST, likes: []})
  const getQuotes = jest.fn().mockResolvedValue({uri: PUBLIC_POST, posts: []})
  const getRepostedBy = jest
    .fn()
    .mockResolvedValue({uri: PUBLIC_POST, repostedBy: []})
  mockGetSpacePostLikes.mockResolvedValue({uri: SPACE_POST, likes: []})
  mockGetSpacePostQuotes.mockResolvedValue({uri: SPACE_POST, posts: []})
  const client = {
    call: (method: unknown, params: unknown) => {
      if (method === app.bsky.feed.getLikes) return getLikes(params)
      if (method === app.bsky.feed.getQuotes) return getQuotes(params)
      if (method === app.bsky.feed.getRepostedBy) return getRepostedBy(params)
      throw new Error('unexpected call')
    },
  } as unknown as Client
  return {client, getLikes, getQuotes, getRepostedBy}
}

describe('post engagement routing', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it.each([PUBLIC_POST, LEGACY_POST])(
    'keeps likes for %s on the standard endpoint',
    async uri => {
      const {client, getLikes} = mockClient()

      await fetchLikedByPage(client, uri, 'next')

      expect(getLikes).toHaveBeenCalledWith({
        uri,
        limit: 30,
        cursor: 'next',
      })
      expect(mockGetSpacePostLikes).not.toHaveBeenCalled()
    },
  )

  it.each([PUBLIC_POST, LEGACY_POST])(
    'keeps quotes for %s on the standard endpoint',
    async uri => {
      const {client, getQuotes} = mockClient()

      await fetchPostQuotesPage(client, uri, {cursor: 'next'})

      expect(getQuotes).toHaveBeenCalledWith({
        uri,
        limit: 30,
        cursor: 'next',
      })
      expect(mockGetSpacePostQuotes).not.toHaveBeenCalled()
    },
  )

  it('uses only the permission-aware endpoints for space engagement', async () => {
    const {client, getLikes, getQuotes} = mockClient()

    await fetchLikedByPage(client, SPACE_POST)
    await fetchPostQuotesPage(client, SPACE_POST)

    expect(getLikes).not.toHaveBeenCalled()
    expect(getQuotes).not.toHaveBeenCalled()
    expect(mockGetSpacePostLikes).toHaveBeenCalledWith(client, {
      uri: SPACE_POST,
      limit: 30,
      cursor: undefined,
    })
    expect(mockGetSpacePostQuotes).toHaveBeenCalledWith(client, {
      uri: SPACE_POST,
      limit: 30,
      cursor: undefined,
    })
  })

  it('never calls the standard repost endpoint for a space URI', async () => {
    const {client, getRepostedBy} = mockClient()

    await expect(fetchRepostedByPage(client, SPACE_POST)).rejects.toThrow(
      'Reposts are not supported for private space posts',
    )
    expect(getRepostedBy).not.toHaveBeenCalled()
  })
})

describe('engagement on a post for an audience', () => {
  const AUDIENCE_POST =
    'at:space/did:plc:alice/community.blacksky.audience/mutuals/did:plc:bob/app.bsky.feed.post/3kpost'
  const HOME = {service: 'did:web:home.test#bsky_appview'}

  function audienceClient() {
    const call = jest.fn((method: unknown) =>
      Promise.resolve(
        method === app.bsky.feed.getLikes
          ? {uri: AUDIENCE_POST, likes: []}
          : {uri: AUDIENCE_POST, repostedBy: []},
      ),
    )
    return {client: {call} as unknown as Client, call}
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('reads likes from the standard endpoint on the home appview', async () => {
    const {client, call} = audienceClient()

    await fetchLikedByPage(client, AUDIENCE_POST, 'next')

    expect(call).toHaveBeenCalledTimes(1)
    expect(call).toHaveBeenCalledWith(
      app.bsky.feed.getLikes,
      {uri: AUDIENCE_POST, limit: 30, cursor: 'next'},
      HOME,
    )
    expect(mockGetSpacePostLikes).not.toHaveBeenCalled()
  })

  it('reads reposts from the standard endpoint on the home appview', async () => {
    const {client, call} = audienceClient()

    await fetchRepostedByPage(client, AUDIENCE_POST)

    expect(call).toHaveBeenCalledTimes(1)
    expect(call).toHaveBeenCalledWith(
      app.bsky.feed.getRepostedBy,
      {uri: AUDIENCE_POST, limit: 30, cursor: undefined},
      HOME,
    )
  })

  it('asks nobody for quotes, since there can be none', async () => {
    const {client, call} = audienceClient()

    await expect(fetchPostQuotesPage(client, AUDIENCE_POST)).resolves.toEqual({
      uri: AUDIENCE_POST,
      posts: [],
    })
    expect(call).not.toHaveBeenCalled()
    expect(mockGetSpacePostQuotes).not.toHaveBeenCalled()
  })

  it("leaves another space's post on the permission-aware endpoints", async () => {
    const {client, call} = audienceClient()

    await fetchLikedByPage(client, SPACE_POST)
    await expect(fetchRepostedByPage(client, SPACE_POST)).rejects.toThrow(
      'Reposts are not supported for private space posts',
    )

    expect(call).not.toHaveBeenCalled()
    expect(mockGetSpacePostLikes).toHaveBeenCalledTimes(1)
  })
})
