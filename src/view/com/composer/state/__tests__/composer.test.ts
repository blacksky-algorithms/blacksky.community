import {type ComposerImage} from '#/state/gallery'
import {
  type ComposerAction,
  composerReducer,
  createComposerState,
} from '../composer'

jest.mock('#/state/gallery', () => ({createInitialImages: jest.fn()}))
jest.mock('#/state/queries/threadgate', () => ({
  threadgateRecordToAllowUISetting: jest.fn(() => []),
}))
jest.mock('../video', () => ({
  createVideoState: jest.fn(),
  videoReducer: jest.fn(),
}))

const image = {
  source: {
    id: 'img-1',
    path: 'file://a',
    mime: 'image/jpeg',
    width: 1,
    height: 1,
  },
} as unknown as ComposerImage

type PostAction = Extract<ComposerAction, {type: 'update_post'}>['postAction']

function draftAfter(actions: PostAction[]) {
  let state = createComposerState({
    initText: undefined,
    initMention: undefined,
    initImageUris: undefined,
    initQuoteUri: undefined,
    initInteractionSettings: undefined,
  })
  for (const postAction of actions) {
    state = composerReducer(state, {
      type: 'update_post',
      postId: state.thread.posts[0].id,
      postAction,
    })
  }
  return state.thread.posts[0]
}

describe('composer self labels', () => {
  it('keeps labels when the last image is removed', () => {
    const post = draftAfter([
      {type: 'embed_add_images', images: [image]},
      {type: 'update_labels', labels: ['porn']},
      {type: 'embed_remove_image', image},
    ])

    expect(post.embed.media).toBeUndefined()
    expect(post.labels).toEqual(['porn'])
  })

  it('keeps labels when the link card is removed', () => {
    const post = draftAfter([
      {type: 'embed_add_uri', uri: 'https://example.com'},
      {type: 'update_labels', labels: ['graphic-media']},
      {type: 'embed_remove_link'},
    ])

    expect(post.embed.link).toBeUndefined()
    expect(post.labels).toEqual(['graphic-media'])
  })

  it('keeps labels when a video is removed from a text-only draft', () => {
    const post = draftAfter([
      {type: 'update_labels', labels: ['sexual']},
      {type: 'embed_remove_video'},
    ])

    expect(post.labels).toEqual(['sexual'])
  })
})

describe('a new post', () => {
  const INIT = {
    initText: undefined,
    initMention: undefined,
    initImageUris: undefined,
    initQuoteUri: undefined,
    initInteractionSettings: undefined,
  }

  it.each([
    ['public', false, false],
    ['mutuals', true, false],
    ['closeFriends', false, true],
    [undefined, false, false],
  ] as const)(
    'starts with the audience it is given: %s',
    (initAudience, mutuals, closeFriends) => {
      const {thread} = createComposerState({...INIT, initAudience})

      expect(thread.mutuals).toBe(mutuals)
      expect(thread.closeFriends).toBe(closeFriends)
    },
  )

  it.each([
    ['mutuals', true],
    [undefined, false],
  ] as const)(
    'starts over with the audience it is given when cleared: %s',
    (initAudience, mutuals) => {
      const written = composerReducer(createComposerState(INIT), {
        type: 'set_post_target',
        target: 'closeFriends',
      })

      const {thread} = composerReducer(written, {
        type: 'clear',
        initInteractionSettings: undefined,
        initAudience,
      })

      expect(thread.mutuals).toBe(mutuals)
      expect(thread.closeFriends).toBe(false)
    },
  )

  it('takes the remembered audience once it is known, and is no more changed for it', () => {
    const opened = createComposerState(INIT)

    const {thread, isDirty} = composerReducer(opened, {
      type: 'start_audience',
      audience: 'closeFriends',
    })

    expect(thread.closeFriends).toBe(true)
    expect(isDirty).toBe(false)
  })

  it.each(['public', 'mutuals', 'blacksky'] as const)(
    'keeps a choice already made over the remembered audience: %s',
    target => {
      const chosen = composerReducer(createComposerState(INIT), {
        type: 'set_post_target',
        target,
      })

      expect(
        composerReducer(chosen, {
          type: 'start_audience',
          audience: 'closeFriends',
        }),
      ).toBe(chosen)
    },
  )

  it('keeps the audience it started with over one remembered later', () => {
    const opened = createComposerState({...INIT, initAudience: 'mutuals'})

    expect(
      composerReducer(opened, {
        type: 'start_audience',
        audience: 'closeFriends',
      }),
    ).toBe(opened)
  })

  it('stays public when the remembered audience would take a discussion out of the post', () => {
    const opened = createComposerState(INIT)
    const withPoll = composerReducer(opened, {
      type: 'update_post',
      postId: opened.thread.posts[0].id,
      postAction: {type: 'embed_add_poll'},
    })
    expect(withPoll.thread.posts[0].embed.poll).toBeDefined()

    expect(
      composerReducer(withPoll, {type: 'start_audience', audience: 'mutuals'}),
    ).toBe(withPoll)
  })

  it('leaves a post bound to a space where it is', () => {
    const bound = createComposerState({
      ...INIT,
      initCommunitySpaceUri: 'at://did:plc:c/space/community.blacksky.feed/x',
    })

    expect(
      composerReducer(bound, {type: 'start_audience', audience: 'mutuals'}),
    ).toBe(bound)
  })

  it('goes to the space it is bound to, whatever audience it is given', () => {
    const {thread} = createComposerState({
      ...INIT,
      initAudience: 'mutuals',
      initCommunitySpaceUri: 'at://did:plc:c/space/community.blacksky.feed/x',
    })

    expect(thread.mutuals).toBe(false)
    expect(thread.communitySpaceUri).toBeDefined()
  })
})
