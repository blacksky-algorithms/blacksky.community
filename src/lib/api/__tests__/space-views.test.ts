import {toFeedViewPost, toPostView} from '../space-views'

const SPACE_POST =
  'at:space/did:plc:community/community.blacksky.feed/blacksky/did:plc:author/app.bsky.feed.post/3kpost'
const SIGNED =
  '?space=at%3Aspace%2Fdid%3Aplc%3Acommunity%2Fcommunity.blacksky.feed%2Fblacksky&exp=1765000000&sig=abc123'

const videoPost = (embedType: string) => ({
  $type: 'community.blacksky.feed.defs#spacePostView',
  uri: SPACE_POST,
  cid: 'bafypost',
  embed: {
    $type: embedType,
    cid: 'bafyvideo',
    playlist: `https://video.test/stream/did:plc:author/bafyvideo/playlist.m3u8${SIGNED}`,
    thumbnail: `https://video.test/stream/did:plc:author/bafyvideo/thumbnail.jpg${SIGNED}`,
  },
})

describe('space post video views', () => {
  it.each(['app.bsky.embed.video#view', 'community.blacksky.embed.video#view'])(
    'keeps the signed %s URLs exactly as the AppView sent them',
    type => {
      const post = videoPost(type)
      const view = toPostView(post)

      expect(view?.embed).toEqual(post.embed)
      expect(toFeedViewPost({post})?.post.embed).toEqual(post.embed)
    },
  )
})
