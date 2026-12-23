const mockCommunityXrpc = jest.fn()

jest.mock('#/lib/api/community', () => ({
  communityXrpc: (...args: unknown[]) => mockCommunityXrpc(...args),
}))
jest.mock('#/state/queries/profile', () => ({precacheProfile: jest.fn()}))

import {type Client} from '@atproto/lex'

import {HOME_APPVIEW_PINNED_OPTS} from '#/lib/constants'
import {app} from '#/lexicons'
import {type FeedNotification} from '../types'
import {fetchSubjects} from '../util'

const SPACE = 'at://did:plc:space/space/community.blacksky.feed/test'

const subject = (rkey: string): FeedNotification => {
  const uri = `${SPACE}/did:plc:alice/app.bsky.feed.post/${rkey}`
  return {
    subjectUri: uri,
    notification: {},
  } as FeedNotification
}

describe('space notification subject hydration', () => {
  it('routes like, reply, and quote subjects through getCommunityPost', async () => {
    const notifications = [subject('like'), subject('reply'), subject('quote')]
    mockCommunityXrpc.mockImplementation(
      (client: Client, _method: string, opts: {params: {uri: string}}) =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              post: {
                uri: opts.params.uri,
                cid: 'bafypost',
                author: {did: 'did:plc:alice', handle: 'alice.test'},
                record: {$type: 'app.bsky.feed.post', text: 'private'},
                indexedAt: '2026-08-27T12:00:00.000Z',
              },
            }),
          ),
        ),
    )
    const getPosts = jest.fn()
    const getStarterPacks = jest.fn().mockResolvedValue({starterPacks: []})
    const client = {
      call: (method: unknown, params: unknown) =>
        method === app.bsky.feed.getPosts
          ? getPosts(params)
          : getStarterPacks(params),
    } as unknown as Client

    const result = await fetchSubjects(client, notifications)

    expect(mockCommunityXrpc).toHaveBeenCalledTimes(3)
    expect(mockCommunityXrpc.mock.calls.map(([, method]) => method)).toEqual([
      'community.blacksky.feed.getCommunityPost',
      'community.blacksky.feed.getCommunityPost',
      'community.blacksky.feed.getCommunityPost',
    ])
    expect(getPosts).not.toHaveBeenCalled()
    expect(result.posts.size).toBe(3)
  })
})

describe('notification subjects that are posts for an audience', () => {
  const MUTUALS = 'at:space/did:plc:alice/community.blacksky.audience/mutuals'
  const audienceSubject = (rkey: string) =>
    ({
      subjectUri: `${MUTUALS}/did:plc:alice/app.bsky.feed.post/${rkey}`,
      notification: {},
    }) as FeedNotification

  const record = {
    $type: 'app.bsky.feed.post',
    text: 'hello',
    createdAt: '2026-08-27T12:00:00.000Z',
  }

  beforeEach(() => {
    mockCommunityXrpc.mockReset()
  })

  it('are read in one request as ordinary posts, never through getCommunityPost', async () => {
    const notifications = [audienceSubject('like'), audienceSubject('reply')]
    const uris = notifications.map(n => n.subjectUri!)
    const call = jest.fn((method: unknown, _params: unknown, _opts?: unknown) =>
      Promise.resolve(
        method === app.bsky.feed.getPosts
          ? {posts: uris.map(uri => ({uri, cid: 'bafypost', record}))}
          : {starterPacks: []},
      ),
    )

    const result = await fetchSubjects(
      {call} as unknown as Client,
      notifications,
    )

    expect(mockCommunityXrpc).not.toHaveBeenCalled()
    const reads = call.mock.calls.filter(
      ([method]) => method === app.bsky.feed.getPosts,
    )
    expect(reads).toHaveLength(1)
    expect(reads[0][1]).toEqual({uris})
    expect(reads[0][2]).toBe(HOME_APPVIEW_PINNED_OPTS)
    expect([...result.posts.keys()]).toEqual(uris)
  })

  it('leave the other subjects in place when they cannot be read', async () => {
    const publicUri = 'at://did:plc:bob/app.bsky.feed.post/3kpublic'
    const call = jest.fn((_method: unknown, params: {uris?: string[]}) =>
      params.uris?.[0] === publicUri
        ? Promise.resolve({
            posts: [{uri: publicUri, cid: 'bafypublic', record}],
          })
        : Promise.reject(new Error('down')),
    )

    const result = await fetchSubjects({call} as unknown as Client, [
      audienceSubject('like'),
      {subjectUri: publicUri, notification: {}} as FeedNotification,
    ])

    expect([...result.posts.keys()]).toEqual([publicUri])
  })
})
