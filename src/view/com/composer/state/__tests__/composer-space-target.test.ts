jest.mock('#/lib/api/community-feed', () => ({
  isSpaceBackedFeed: (config: {space?: string} | undefined) => !!config?.space,
}))
jest.mock('#/state/gallery', () => ({createInitialImages: jest.fn()}))
jest.mock('#/lib/strings/url-helpers', () => ({
  isBskyPostUrl: jest.fn(),
  postUriToRelativePath: jest.fn(),
}))
jest.mock('#/state/queries/postgate/util', () => ({
  createPostgateRecord: jest.fn(() => ({})),
}))
jest.mock('#/state/queries/threadgate', () => ({
  threadgateRecordToAllowUISetting: jest.fn(() => []),
}))
jest.mock('#/state/shell/composer', () => ({}))
jest.mock('#/view/com/composer/text-input/text-input-util', () => ({
  shortenLinks: jest.fn(value => value),
}))

import {composerReducer, type ComposerState, isPublicTarget} from '../composer'

const privateTarget = {
  feed: 'at://did:plc:test/app.bsky.feed.generator/private',
  name: 'Private',
  serviceDid: 'did:web:feeds.test',
  config: {
    $type: 'community.blacksky.feed.config' as const,
    contentType: 'communityRecord' as const,
    visibility: 'gated' as const,
    space: 'at://did:plc:test/space/community.blacksky.feed/private',
    group: 'members',
    createdAt: '2026-08-30T00:00:00.000Z',
  },
}

function stateWithVideo(): ComposerState {
  const abortController = new AbortController()
  return {
    activePostIndex: 0,
    mutableNeedsFocusActive: false,
    isDirty: false,
    thread: {
      posts: [
        {
          id: 'post',
          richtext: {} as never,
          shortenedGraphemeLength: 0,
          labels: [],
          embed: {
            quote: undefined,
            link: undefined,
            media: {
              type: 'video',
              video: {
                status: 'uploading',
                progress: 0,
                compressionSkipped: false,
                abortController,
                asset: {} as never,
                video: {} as never,
                telemetry: {} as never,
                altText: '',
                captions: [],
              },
            },
          },
        },
      ],
      postgate: {} as never,
      threadgate: [],
      blackskyOnly: false,
    },
  }
}

describe('composer target changes', () => {
  it.each([false, true])(
    'toggles Blacksky Only from %s and preserves a pending video',
    blackskyOnly => {
      const state = stateWithVideo()
      state.thread.blackskyOnly = blackskyOnly
      const media = state.thread.posts[0].embed.media
      const next = composerReducer(state, {type: 'toggle_blacksky_only'})

      expect(next.thread.blackskyOnly).toBe(!blackskyOnly)
      expect(next.isDirty).toBe(true)
      expect(next.thread.posts).toBe(state.thread.posts)
      expect(
        media?.type === 'video' && media.video.abortController.signal.aborted,
      ).toBe(false)
      expect(state.thread.blackskyOnly).toBe(blackskyOnly)
      expect(state.isDirty).toBe(false)
    },
  )

  it.each(['public', 'blacksky'] as const)(
    'applies the explicit %s target without a video target transition',
    target => {
      const state = stateWithVideo()
      state.thread.blackskyOnly = target === 'public'
      const next = composerReducer(state, {type: 'set_post_target', target})

      expect(next.thread.blackskyOnly).toBe(target === 'blacksky')
      expect(next.isDirty).toBe(true)
      expect(next.thread.posts).toBe(state.thread.posts)
    },
  )

  it('updates the selected private feed when both targets are space-backed', () => {
    const state = stateWithVideo()
    state.thread.communityFeed = privateTarget
    state.thread.communityFeedUri = privateTarget.feed
    const target = {...privateTarget, feed: `${privateTarget.feed}-other`}
    const next = composerReducer(state, {type: 'set_post_target', target})

    expect(next.thread.communityFeed).toBe(target)
    expect(next.thread.communityFeedUri).toBe(target.feed)
    expect(next.isDirty).toBe(true)
    expect(next.thread.posts).toBe(state.thread.posts)
  })

  it('clears and aborts a pending video when leaving a space-backed feed', () => {
    const state = stateWithVideo()
    state.thread.communityFeed = privateTarget
    state.thread.communityFeedUri = privateTarget.feed
    const media = state.thread.posts[0].embed.media
    const next = composerReducer(state, {
      type: 'set_post_target',
      target: 'public',
    })

    expect(next.thread.communityFeed).toBeUndefined()
    expect(next.thread.communityFeedUri).toBeUndefined()
    expect(next.thread.blackskyOnly).toBe(false)
    expect(next.isDirty).toBe(true)
    expect(next.thread.posts[0].embed.media).toBeUndefined()
    expect(
      media?.type === 'video' && media.video.abortController.signal.aborted,
    ).toBe(true)
  })

  it('clears and aborts a pending video when entering a space-backed feed', () => {
    const state = stateWithVideo()
    const next = composerReducer(state, {
      type: 'set_post_target',
      target: privateTarget,
    })

    expect(next.thread.posts[0].embed.media).toBeUndefined()
    expect(
      (
        state.thread.posts[0].embed.media as {
          video: {abortController: AbortController}
        }
      ).video.abortController.signal.aborted,
    ).toBe(true)
  })
})

describe('choosing mutuals as the audience', () => {
  const SPACE = 'at://did:plc:test/space/community.blacksky.feed/private'

  it('leaves every other audience, and is not a public target', () => {
    const state = stateWithVideo()
    state.thread.blackskyOnly = true
    state.thread.communityFeed = undefined
    const next = composerReducer(state, {
      type: 'set_post_target',
      target: 'mutuals',
    })

    expect(next.thread.mutuals).toBe(true)
    expect(next.thread.blackskyOnly).toBe(false)
    expect(next.thread.communityFeed).toBeUndefined()
    expect(next.thread.communityFeedUri).toBeUndefined()
    expect(next.isDirty).toBe(true)
    expect(isPublicTarget(next.thread)).toBe(false)
    expect(isPublicTarget(state.thread)).toBe(false)
  })

  it('clears and aborts a video that was being uploaded as public', () => {
    const state = stateWithVideo()
    const media = state.thread.posts[0].embed.media
    const next = composerReducer(state, {
      type: 'set_post_target',
      target: 'mutuals',
    })

    expect(next.thread.posts[0].embed.media).toBeUndefined()
    expect(
      media?.type === 'video' && media.video.abortController.signal.aborted,
    ).toBe(true)
  })

  it('clears and aborts a video that was being uploaded as private when going public', () => {
    const state = stateWithVideo()
    state.thread.mutuals = true
    const media = state.thread.posts[0].embed.media
    const next = composerReducer(state, {
      type: 'set_post_target',
      target: 'public',
    })

    expect(next.thread.mutuals).toBe(false)
    expect(isPublicTarget(next.thread)).toBe(true)
    expect(next.thread.posts[0].embed.media).toBeUndefined()
    expect(
      media?.type === 'video' && media.video.abortController.signal.aborted,
    ).toBe(true)
  })

  it.each(['blacksky', privateTarget] as const)(
    'is left when %p is chosen',
    target => {
      const state = stateWithVideo()
      state.thread.mutuals = true
      const next = composerReducer(state, {type: 'set_post_target', target})

      expect(next.thread.mutuals).toBe(false)
    },
  )

  it('is left when Blacksky Only is switched on', () => {
    const state = stateWithVideo()
    state.thread.mutuals = true
    const next = composerReducer(state, {type: 'toggle_blacksky_only'})

    expect(next.thread.mutuals).toBe(false)
    expect(next.thread.blackskyOnly).toBe(true)
  })

  it('is not offered to a thread that is bound to a space', () => {
    const state = stateWithVideo()
    state.thread.communitySpaceUri = SPACE
    const next = composerReducer(state, {
      type: 'set_post_target',
      target: 'mutuals',
    })

    expect(next).toBe(state)
    expect(next.thread.mutuals).toBeUndefined()
  })

  it.each([
    [true, true],
    [false, false],
  ])('is %s on a draft restored with mutuals %s', (expected, mutuals) => {
    const state = stateWithVideo()
    state.thread.mutuals = !mutuals
    const next = composerReducer(state, {
      type: 'restore_from_draft',
      draftId: 'draft-1',
      posts: [],
      audience: {mutuals},
      threadgateAllow: undefined,
      postgateEmbeddingRules: undefined,
      loadedMedia: new Map(),
      originalLocalRefs: new Set(),
    })

    expect(next.thread.mutuals).toBe(expected)
    expect(next.thread.blackskyOnly).toBe(false)
  })
})
