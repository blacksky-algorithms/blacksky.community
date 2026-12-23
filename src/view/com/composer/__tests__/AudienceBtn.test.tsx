import {act, fireEvent, render} from '@testing-library/react-native'

import {type ThreadDraft} from '#/view/com/composer/state/composer'

jest.mock('@lingui/react', () => ({
  useLingui: () => ({
    _: (message: {message?: string} | string) =>
      typeof message === 'string' ? message : message.message,
  }),
  Trans: ({id, message}: {id: string; message?: string}) => message ?? id,
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({atoms: {text_contrast_medium: {}}}),
  web: () => ({}),
}))
jest.mock('#/env', () => ({IS_NATIVE: false}))

const mockControl = {
  open: jest.fn(),
  close: jest.fn((then?: () => void) => then?.()),
}
jest.mock('#/components/Dialog', () => {
  const {View} = require('react-native')
  return {
    useDialogControl: () => mockControl,
    Outer: ({children}: {children: React.ReactNode}) => <View>{children}</View>,
    ScrollableInner: ({children}: {children: React.ReactNode}) => (
      <View>{children}</View>
    ),
    Handle: () => null,
    Close: () => null,
  }
})
const mockGroup: {values: string[]; onChange: (values: string[]) => void} = {
  values: [],
  onChange: () => {},
}
jest.mock('#/components/forms/Toggle', () => {
  const {Pressable, Text, View} = require('react-native')
  return {
    Group: (props: typeof mockGroup & {children: React.ReactNode}) => {
      Object.assign(mockGroup, {
        values: props.values,
        onChange: props.onChange,
      })
      return <View>{props.children}</View>
    },
    Item: ({
      name,
      label,
      disabled,
      children,
    }: {
      name: string
      label: string
      disabled?: boolean
      children: (state: {selected: boolean}) => React.ReactNode
    }) => (
      <Pressable
        accessibilityHint="Chooses this audience"
        accessibilityLabel={label}
        accessibilityRole="radio"
        accessibilityState={{
          checked: mockGroup.values.includes(name),
          disabled: !!disabled,
        }}
        disabled={disabled}
        onPress={() => mockGroup.onChange([name])}
        testID={name}>
        {children({selected: mockGroup.values.includes(name)})}
      </Pressable>
    ),
    Panel: ({children}: {children: React.ReactNode}) => <View>{children}</View>,
    PanelText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
    Radio: () => null,
  }
})
jest.mock('#/components/Button', () => {
  const {Pressable, Text} = require('react-native')
  return {
    Button: ({
      children,
      label,
      onPress,
      testID,
    }: {
      children: React.ReactNode
      label: string
      onPress: () => void
      testID: string
    }) => (
      <Pressable
        accessibilityHint="Does what its label says"
        accessibilityLabel={label}
        accessibilityRole="button"
        onPress={onPress}
        testID={testID}>
        {children}
      </Pressable>
    ),
    ButtonIcon: () => null,
    ButtonText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
  }
})
jest.mock('#/components/Tooltip', () => {
  const {Text, View} = require('react-native')
  return {
    Outer: ({
      children,
      visible,
      onVisibleChange,
    }: {
      children: React.ReactNode
      visible: boolean
      onVisibleChange: (visible: boolean) => void
    }) => (
      <View>
        {visible ? (
          <Text onPress={() => onVisibleChange(false)} testID="nudge">
            nudge
          </Text>
        ) : null}
        {children}
      </View>
    ),
    Target: ({children}: {children: React.ReactNode}) => children,
    BubbleText: () => null,
  }
})
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native')
  return {Text}
})
jest.mock('#/components/icons/Chevron', () => ({}))
jest.mock('#/components/icons/Globe', () => ({
  Earth_Stroke2_Corner0_Rounded: () => null,
  Globe_Stroke2_Corner0_Rounded: () => null,
}))
jest.mock('#/components/icons/Handshake', () => ({
  Handshake_Stroke2_Corner2_Rounded: () => null,
}))
jest.mock('#/components/icons/Heart2', () => ({
  Heart2_Stroke2_Corner0_Rounded: () => null,
}))
jest.mock('#/components/audience/CloseFriendsPicker', () => {
  const {Text} = require('react-native')
  return {
    CloseFriendsPicker: ({inDialog}: {inDialog?: boolean}) => (
      <Text testID="closeFriendsPicker">{inDialog ? 'in dialog' : 'page'}</Text>
    ),
  }
})
jest.mock('#/components/audience/MutualsList', () => {
  const {Text} = require('react-native')
  return {
    MutualsList: ({inDialog}: {inDialog?: boolean}) => (
      <Text testID="mutualsList">{inDialog ? 'in dialog' : 'page'}</Text>
    ),
  }
})
let mockSupported: boolean | undefined
jest.mock('#/state/queries/audience', () => ({
  useAudienceSupportedQuery: () => ({data: mockSupported}),
}))
let mockLastAudience = 'public'
const mockSetLastAudience = jest.fn((next: string) => {
  mockLastAudience = next
})
jest.mock('#/storage/hooks/last-audience', () => ({
  useLastAudience: () => [mockLastAudience, mockSetLastAudience],
}))
let mockCloseFriendsEnabled = false
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    features: {
      AudienceCloseFriendsEnable: 'audience:closeFriends:enable',
      enabled: (flag: string) =>
        flag === 'audience:mutuals:enable' ||
        (flag === 'audience:closeFriends:enable' && mockCloseFriendsEnabled),
    },
  }),
}))

const mockToast = jest.fn()
jest.mock('#/components/Toast', () => ({
  show: (...args: unknown[]) => mockToast(...args),
}))
let mockNudged = true
const mockSetNudged = jest.fn()
jest.mock('#/storage/hooks/audience-nudged', () => ({
  useAudienceNudged: () => [mockNudged, mockSetNudged],
}))
jest.mock('#/state/gallery', () => ({createInitialImages: jest.fn()}))
jest.mock('#/state/queries/threadgate', () => ({
  threadgateRecordToAllowUISetting: jest.fn(() => []),
}))
jest.mock('#/view/com/composer/state/video', () => ({
  createVideoState: jest.fn(),
  videoReducer: jest.fn(),
}))

import {AudienceBtn} from '../AudienceBtn'

function draft(overrides: Partial<ThreadDraft> = {}): ThreadDraft {
  return {
    posts: [],
    postgate: {} as ThreadDraft['postgate'],
    threadgate: [],
    blackskyOnly: false,
    ...overrides,
  }
}

const POLL_POST = {
  embed: {poll: {statements: ['a']}},
} as unknown as ThreadDraft['posts'][number]

const isDisabled = (row: {
  props: {accessibilityState?: {disabled?: boolean}}
}) => !!row.props.accessibilityState?.disabled

function renderButton(thread = draft()) {
  const dispatch = jest.fn()
  const onPressInteraction = jest.fn()
  return {
    ...render(
      <AudienceBtn
        thread={thread}
        dispatch={dispatch}
        onPressInteraction={onPressInteraction}
      />,
    ),
    dispatch,
    onPressInteraction,
  }
}

describe('AudienceBtn', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockNudged = true
    mockCloseFriendsEnabled = false
    mockSupported = undefined
    mockLastAudience = 'public'
  })

  it('names the audience and opens the sheet', () => {
    const {getByTestId} = renderButton()

    expect(getByTestId('openAudienceButton').props.accessibilityLabel).toBe(
      'Public',
    )
    fireEvent.press(getByTestId('openAudienceButton'))

    expect(mockControl.open).toHaveBeenCalledTimes(1)
    expect(getByTestId('public').props).toMatchObject({
      accessibilityState: {checked: true},
    })
    expect(getByTestId('mutuals').props).toMatchObject({
      accessibilityState: {checked: false},
    })
  })

  it('posts to mutuals when that is chosen, and only once', () => {
    const {dispatch, getByTestId} = renderButton()

    fireEvent.press(getByTestId('public'))
    expect(dispatch).not.toHaveBeenCalled()
    fireEvent.press(getByTestId('mutuals'))

    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith({
      type: 'set_post_target',
      target: 'mutuals',
    })
    expect(mockToast).not.toHaveBeenCalled()
  })

  it('waits for the PDS to say it can hold a post before remembering its audience', () => {
    const view = renderButton()

    fireEvent.press(view.getByTestId('mutuals'))
    expect(mockSetLastAudience).not.toHaveBeenCalled()

    mockSupported = true
    view.rerender(
      <AudienceBtn
        thread={draft({mutuals: true})}
        dispatch={view.dispatch}
        onPressInteraction={view.onPressInteraction}
      />,
    )
    expect(mockSetLastAudience.mock.calls).toEqual([['mutuals']])
  })

  it('remembers the public whatever the PDS can hold', () => {
    mockLastAudience = 'mutuals'
    const {getByTestId} = renderButton(draft({mutuals: true}))

    fireEvent.press(getByTestId('public'))

    expect(mockSetLastAudience.mock.calls).toEqual([['public']])
  })

  it('forgets an audience the PDS can no longer hold', () => {
    mockSupported = false
    mockLastAudience = 'closeFriends'
    renderButton()

    expect(mockSetLastAudience.mock.calls).toEqual([['public']])
  })

  it('remembers what was chosen on a PDS that can hold it, and not what was already so', () => {
    mockSupported = true
    mockCloseFriendsEnabled = true
    const {getByTestId} = renderButton(draft({mutuals: true}))

    fireEvent.press(getByTestId('mutuals'))
    expect(mockSetLastAudience).not.toHaveBeenCalled()
    fireEvent.press(getByTestId('closeFriends'))
    fireEvent.press(getByTestId('public'))

    expect(mockSetLastAudience.mock.calls).toEqual([
      ['closeFriends'],
      ['public'],
    ])
  })

  it('lets mutuals be reviewed when the post is for them', () => {
    const {getByTestId, getByText, queryByTestId} = renderButton(
      draft({mutuals: true}),
    )

    expect(queryByTestId('closeFriendsPicker')).toBeNull()
    expect(getByTestId('mutualsList').props.children).toBe('in dialog')
    expect(getByText('Review Mutuals')).toBeTruthy()
    fireEvent.press(getByTestId('audienceReviewMutualsButton'))

    // The sheet closes first, then the list opens.
    expect(mockControl.close).toHaveBeenCalledWith(mockControl.open)
    expect(mockControl.open).toHaveBeenCalledTimes(1)
  })

  it('offers nothing to review for a public post', () => {
    const {queryByTestId} = renderButton()

    expect(queryByTestId('audienceReviewMutualsButton')).toBeNull()
    expect(queryByTestId('audienceReviewCloseFriendsButton')).toBeNull()
  })

  it('holds nothing back until the PDS has said what it can do', () => {
    mockCloseFriendsEnabled = true
    const {dispatch, getByTestId, queryByText} = renderButton(
      draft({mutuals: true}),
    )

    expect(isDisabled(getByTestId('mutuals'))).toBe(false)
    expect(isDisabled(getByTestId('closeFriends'))).toBe(false)
    expect(queryByText('Feature unavailable on your PDS')).toBeNull()
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('says so, and offers only the public, on a PDS that cannot hold the post', () => {
    mockSupported = false
    mockCloseFriendsEnabled = true
    const {dispatch, getAllByText, getByTestId, queryByText} = renderButton()

    expect(isDisabled(getByTestId('public'))).toBe(false)
    expect(isDisabled(getByTestId('mutuals'))).toBe(true)
    expect(isDisabled(getByTestId('closeFriends'))).toBe(true)
    expect(getAllByText('Feature unavailable on your PDS')).toHaveLength(2)
    expect(queryByText(/can see and interact/)).toBeNull()
    fireEvent.press(getByTestId('mutuals'))

    expect(dispatch).not.toHaveBeenCalled()
    expect(mockSetLastAudience).not.toHaveBeenCalled()
  })

  it('never moves a post for mutuals to the public by itself', () => {
    mockSupported = false
    const {dispatch, getByTestId} = renderButton(draft({mutuals: true}))

    expect(getByTestId('openAudienceButton').props.accessibilityLabel).toBe(
      'Mutuals',
    )
    expect(dispatch).not.toHaveBeenCalled()
    fireEvent.press(getByTestId('public'))
    expect(dispatch).toHaveBeenCalledWith({
      type: 'set_post_target',
      target: 'public',
    })
  })

  it('leaves the audience alone on a PDS that can hold the post', () => {
    mockSupported = true
    const {dispatch, getByTestId} = renderButton(draft({mutuals: true}))

    expect(isDisabled(getByTestId('mutuals'))).toBe(false)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('says so when choosing mutuals removes a discussion', () => {
    const {dispatch, getByTestId} = renderButton(draft({posts: [POLL_POST]}))

    fireEvent.press(getByTestId('mutuals'))

    expect(mockToast).toHaveBeenCalledWith(
      'Discussions are only available on public posts, so the discussion was removed.',
      {type: 'info'},
    )
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('goes back to the public quietly', () => {
    const {dispatch, getByTestId, queryByTestId} = renderButton(
      draft({posts: [POLL_POST], mutuals: true}),
    )

    expect(getByTestId('openAudienceButton').props.accessibilityLabel).toBe(
      'Mutuals',
    )
    // Who can interact is a choice for public posts only.
    expect(queryByTestId('audienceInteractionButton')).toBeNull()
    fireEvent.press(getByTestId('public'))

    expect(dispatch).toHaveBeenCalledWith({
      type: 'set_post_target',
      target: 'public',
    })
    expect(mockToast).not.toHaveBeenCalled()
  })

  it('says what a mutual can do with a Mutuals post', () => {
    const {getByText, queryByText} = renderButton()

    expect(
      getByText(
        'People you follow who also follow you can see and interact with your post',
      ),
    ).toBeTruthy()
    expect(queryByText(/repost/i)).toBeNull()
  })

  it('offers close friends only where they are turned on', () => {
    const {queryByTestId, queryByText} = renderButton()

    expect(queryByTestId('closeFriends')).toBeNull()
    expect(queryByText(/selected/)).toBeNull()
    expect(queryByTestId('audienceReviewCloseFriendsButton')).toBeNull()
  })

  it('posts to close friends when that is chosen', () => {
    mockCloseFriendsEnabled = true
    const {dispatch, getByTestId, getByText} = renderButton()

    expect(
      getByText(
        "Only mutuals you've selected can see and interact with your post",
      ),
    ).toBeTruthy()
    fireEvent.press(getByTestId('closeFriends'))

    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith({
      type: 'set_post_target',
      target: 'closeFriends',
    })
    expect(mockToast).not.toHaveBeenCalled()
  })

  it('says so when choosing close friends removes a discussion', () => {
    mockCloseFriendsEnabled = true
    const {dispatch, getByTestId} = renderButton(draft({posts: [POLL_POST]}))

    fireEvent.press(getByTestId('closeFriends'))

    expect(mockToast).toHaveBeenCalledWith(
      'Discussions are only available on public posts, so the discussion was removed.',
      {type: 'info'},
    )
    expect(dispatch).toHaveBeenCalledTimes(1)
  })

  it('names close friends and lets them be reviewed', () => {
    mockCloseFriendsEnabled = true
    const {getByTestId, getByText, queryByTestId} = renderButton(
      draft({closeFriends: true}),
    )

    expect(getByTestId('openAudienceButton').props.accessibilityLabel).toBe(
      'Close Friends',
    )
    expect(getByTestId('closeFriends').props).toMatchObject({
      accessibilityState: {checked: true},
    })
    expect(queryByTestId('audienceInteractionButton')).toBeNull()
    expect(getByText('in dialog')).toBeTruthy()
    fireEvent.press(getByTestId('audienceReviewCloseFriendsButton'))

    // The sheet closes first, then the list opens.
    expect(mockControl.close).toHaveBeenCalledWith(mockControl.open)
    expect(mockControl.open).toHaveBeenCalledTimes(1)
  })

  it('goes from close friends to mutuals', () => {
    mockCloseFriendsEnabled = true
    const {dispatch, getByTestId} = renderButton(draft({closeFriends: true}))

    fireEvent.press(getByTestId('closeFriends'))
    expect(dispatch).not.toHaveBeenCalled()
    fireEvent.press(getByTestId('mutuals'))

    expect(dispatch).toHaveBeenCalledWith({
      type: 'set_post_target',
      target: 'mutuals',
    })
  })

  it.each([
    [[{type: 'everybody'}], {}, 'Anyone can interact'],
    [[{type: 'nobody'}], {}, 'Interaction limited'],
    [
      [{type: 'everybody'}],
      {embeddingRules: [{$type: 'app.bsky.feed.postgate#disableRule'}]},
      'Interaction limited',
    ],
  ])(
    'names who can interact with a public post: %j %j',
    (threadgate, postgate, label) => {
      const {getByTestId} = renderButton(
        draft({
          threadgate: threadgate as ThreadDraft['threadgate'],
          postgate: postgate as ThreadDraft['postgate'],
        }),
      )

      expect(
        getByTestId('audienceInteractionButton').props.accessibilityLabel,
      ).toBe(label)
    },
  )

  it('closes before who can interact opens', () => {
    const {getByTestId, onPressInteraction} = renderButton()

    fireEvent.press(getByTestId('audienceInteractionButton'))

    expect(mockControl.close).toHaveBeenCalledWith(onPressInteraction)
    expect(onPressInteraction).toHaveBeenCalledTimes(1)
  })

  it('closes when done', () => {
    const {dispatch, getByTestId} = renderButton()

    fireEvent.press(getByTestId('audienceDoneButton'))

    expect(mockControl.close).toHaveBeenCalledTimes(1)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('points the button out once', () => {
    jest.useFakeTimers()
    mockNudged = false
    const {getByTestId, queryByTestId, unmount} = renderButton()

    expect(queryByTestId('nudge')).toBeNull()
    act(() => jest.advanceTimersByTime(1000))
    fireEvent.press(getByTestId('nudge'))

    expect(mockSetNudged).toHaveBeenCalledWith(true)
    expect(queryByTestId('nudge')).toBeNull()
    unmount()
    jest.useRealTimers()
  })

  it('does not point it out again', () => {
    jest.useFakeTimers()
    const {queryByTestId} = renderButton()

    act(() => jest.advanceTimersByTime(5000))

    expect(queryByTestId('nudge')).toBeNull()
    jest.useRealTimers()
  })
})
