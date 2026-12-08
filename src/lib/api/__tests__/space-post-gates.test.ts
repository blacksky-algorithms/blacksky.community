// The repo-wide stub of this module cannot encode a space write body.
jest.unmock('multiformats/cid')

import {type Client} from '@atproto/lex'
import {isValidTid} from '@atproto/syntax'
import {type QueryClient} from '@tanstack/react-query'

import {BLACKSKY_SPACE_URI} from '../blacksky-only'
import {postToSpace} from '../space-post'

jest.mock('../index', () => ({
  quotedSpace: jest.fn(() => null),
  resolveEmbed: jest.fn(() => Promise.resolve(undefined)),
  resolveReply: jest.fn(),
  resolveRT: jest.fn((_agent, richtext) => Promise.resolve(richtext)),
}))

const OTHER_SPACE = 'at:space/did:plc:other/community.blacksky.feed/private'

function pdsClient() {
  const requests: {method: string; body: Record<string, unknown>}[] = []
  const fetchHandler = jest.fn((path: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as Record<string, unknown>
    requests.push({method: path.replace('/xrpc/', ''), body})
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          uri: `${String(body.space)}/${String(body.repo)}/${String(body.collection)}/${String(body.rkey)}`,
          cid: 'bafyspace',
        }),
    })
  })
  const call = jest.fn()
  const client = {
    did: 'did:plc:me',
    assertDid: 'did:plc:me',
    agent: {fetchHandler},
    call,
  } as unknown as Client
  return {client, call, requests}
}

const gatedThread = (space: string) =>
  ({
    posts: [
      {
        id: 'draft-1',
        richtext: {text: 'hello', facets: []},
        labels: [],
        embed: {},
      },
    ],
    threadgate: [{type: 'mention'}],
    postgate: {
      $type: 'app.bsky.feed.postgate',
      embeddingRules: [{$type: 'app.bsky.feed.postgate#disableRule'}],
    },
    blackskyOnly: false,
    communitySpaceUri: space,
  }) as never

describe('postToSpace gates', () => {
  it('writes the composer’s gates beside a Blacksky space post', async () => {
    const {client, call, requests} = pdsClient()
    const opts = {
      appviewClient: client,
      chatClient: client,
      pdsClient: client,
      thread: gatedThread(BLACKSKY_SPACE_URI),
    }

    await postToSpace({} as QueryClient, BLACKSKY_SPACE_URI, opts)

    const rkey = requests[0].body.rkey as string
    expect(isValidTid(rkey)).toBe(true)
    const postUri = `${BLACKSKY_SPACE_URI}/did:plc:me/app.bsky.feed.post/${rkey}`
    expect(call).not.toHaveBeenCalled()
    expect(requests.map(r => [r.method, r.body.collection])).toEqual([
      ['com.atproto.space.createRecord', 'app.bsky.feed.post'],
      ['com.atproto.space.putRecord', 'app.bsky.feed.threadgate'],
      ['com.atproto.space.putRecord', 'app.bsky.feed.postgate'],
    ])
    for (const {body} of requests.slice(1)) {
      expect(body).toEqual(
        expect.objectContaining({
          space: BLACKSKY_SPACE_URI,
          rkey,
          record: expect.objectContaining({post: postUri}),
        }),
      )
    }
    expect(requests[1].body.record).toEqual(
      expect.objectContaining({
        allow: [{$type: 'app.bsky.feed.threadgate#mentionRule'}],
      }),
    )
  })

  it('writes no gates into a space that does not declare them', async () => {
    const {client, call, requests} = pdsClient()
    const opts = {
      appviewClient: client,
      chatClient: client,
      pdsClient: client,
      thread: gatedThread(OTHER_SPACE),
    }

    await postToSpace({} as QueryClient, OTHER_SPACE, opts)

    expect(call).not.toHaveBeenCalled()
    expect(requests.map(r => r.body.collection)).toEqual(['app.bsky.feed.post'])
  })
})
