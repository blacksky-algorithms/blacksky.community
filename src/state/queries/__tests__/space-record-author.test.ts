import {describe, expect, it} from '@jest/globals'

import {getMaybeDetachedQuoteEmbed} from '#/state/queries/postgate/util'
import {type TraversalMetadata} from '#/state/queries/usePostThread/types'
import {readMore, readMoreUp} from '#/state/queries/usePostThread/views'

const SPACE = 'at:space/did:plc:space/community.blacksky.feed/blacksky'
const AUTHOR = 'did:plc:author'
const SPACE_POST = `${SPACE}/${AUTHOR}/app.bsky.feed.post/3kpost`
const LEGACY_POST = `at://${AUTHOR}/community.blacksky.feed.post/3kpost`

const metadata = (uri: string) =>
  ({
    depth: 4,
    repliesUnhydrated: 2,
    skippedIndentIndices: new Set<number>(),
    postData: {uri, authorHandle: 'author.test'},
  }) as unknown as TraversalMetadata

describe('read more links', () => {
  it.each([readMore, readMoreUp])(
    '%p keeps a space post under its author and space',
    view => {
      expect(view(metadata(SPACE_POST)).href).toBe(
        `/profile/${AUTHOR}/post/3kpost?space=${encodeURIComponent(SPACE)}`,
      )
    },
  )

  it('keeps a legacy post on its own collection', () => {
    expect(readMore(metadata(LEGACY_POST)).href).toBe(
      `/profile/${AUTHOR}/post/3kpost?collection=community.blacksky.feed.post`,
    )
  })
})

describe('quote ownership', () => {
  const quoting = (uri: string) =>
    ({
      uri: 'at://did:plc:viewer/app.bsky.feed.post/3kq',
      embed: {
        $type: 'app.bsky.embed.record#view',
        record: {$type: 'app.bsky.embed.record#viewDetached', uri},
      },
    }) as never

  it('reads the owner of a space quote from its author segment', () => {
    expect(
      getMaybeDetachedQuoteEmbed({viewerDid: AUTHOR, post: quoting(SPACE_POST)})
        ?.isOwnedByViewer,
    ).toBe(true)
    expect(
      getMaybeDetachedQuoteEmbed({
        viewerDid: 'did:plc:space',
        post: quoting(SPACE_POST),
      })?.isOwnedByViewer,
    ).toBe(false)
  })
})
