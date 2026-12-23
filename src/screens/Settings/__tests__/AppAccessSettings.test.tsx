import {fireEvent, render} from '@testing-library/react-native'

type Described = {message?: string; values?: Record<string, unknown>} | string
const mockSaid = (described: Described) =>
  typeof described === 'string'
    ? described
    : (described.message ?? '').replace(/\{(\w+)\}/g, (_match, name: string) =>
        String(described.values?.[name]),
      )
jest.mock('@lingui/react', () => ({
  useLingui: () => ({
    _: mockSaid,
    i18n: {
      _: mockSaid,
      date: (date: Date, options: Intl.DateTimeFormatOptions) =>
        new Intl.DateTimeFormat('en-US', {...options, timeZone: 'UTC'}).format(
          date,
        ),
    },
  }),
  Trans: ({message, values}: {message?: string; values?: Described}) =>
    mockSaid({message, values: values as Record<string, unknown>}),
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({atoms: {text_contrast_medium: {}}}),
}))
let mockEnabled = true
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    features: {
      AudienceMutualsEnable: 'audience:mutuals:enable',
      enabled: () => mockEnabled,
    },
  }),
}))
jest.mock('#/view/screens/NotFound', () => {
  const {View} = require('react-native')
  return {NotFoundScreen: () => <View testID="notFoundView" />}
})
jest.mock('#/lib/hooks/useInitialNumToRender', () => ({
  useInitialNumToRender: () => 10,
}))
jest.mock('#/lib/strings/errors', () => ({
  cleanError: (error?: Error | null) => error?.message ?? '',
}))
jest.mock('#/components/icons/Window', () => ({}))
jest.mock('#/components/Loader', () => ({Loader: () => null}))
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native')
  return {Text}
})
jest.mock('#/components/Button', () => {
  const {Pressable, Text} = require('react-native')
  return {
    Button: ({
      children,
      disabled,
      label,
      onPress,
      testID,
    }: {
      children: React.ReactNode
      disabled?: boolean
      label: string
      onPress: () => void
      testID: string
    }) => (
      <Pressable
        accessibilityHint="Asks before anything is removed"
        accessibilityLabel={label}
        accessibilityRole="button"
        disabled={disabled}
        onPress={onPress}
        testID={testID}>
        {children}
      </Pressable>
    ),
    ButtonIcon: () => <Text testID="revoking">…</Text>,
    ButtonText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
  }
})
jest.mock('#/components/Layout', () => {
  const {Text, View} = require('react-native')
  const shown = ({children}: {children?: React.ReactNode}) => (
    <View>{children}</View>
  )
  return {
    Screen: shown,
    Header: {
      Outer: shown,
      Content: shown,
      BackButton: () => null,
      Slot: () => null,
      TitleText: ({children}: {children: React.ReactNode}) => (
        <Text testID="header">{children}</Text>
      ),
    },
  }
})
const mockEndReached: {current?: () => void} = {}
jest.mock('#/view/com/util/List', () => {
  const {View} = require('react-native')
  return {
    List: ({
      data,
      renderItem,
      keyExtractor,
      ListHeaderComponent,
      onEndReached,
    }: {
      data: unknown[]
      renderItem: (row: {item: unknown; index: number}) => React.ReactNode
      keyExtractor: (item: unknown) => string
      ListHeaderComponent: React.ReactNode
      onEndReached: () => void
    }) => {
      mockEndReached.current = onEndReached
      return (
        <View>
          {ListHeaderComponent}
          {data.map((item, index) => (
            <View key={keyExtractor(item)}>{renderItem({item, index})}</View>
          ))}
        </View>
      )
    },
  }
})
const mockPlaceholder = jest.fn<void, [Record<string, unknown>]>()
jest.mock('#/components/Lists', () => {
  const {Text} = require('react-native')
  return {
    ListFooter: () => null,
    ListMaybePlaceholder: (props: {
      isLoading: boolean
      isError: boolean
      emptyMessage: string
      errorMessage: string
    }) => {
      mockPlaceholder(props)
      return (
        <Text testID="placeholder">
          {props.isLoading
            ? 'loading'
            : props.isError
              ? props.errorMessage
              : props.emptyMessage}
        </Text>
      )
    },
  }
})
const mockPrompt = {open: jest.fn()}
jest.mock('#/components/Prompt', () => {
  const {Pressable, Text, View} = require('react-native')
  return {
    usePromptControl: () => mockPrompt,
    Basic: ({
      title,
      description,
      confirmButtonCta,
      confirmButtonColor,
      onConfirm,
    }: {
      title: string
      description: string
      confirmButtonCta: string
      confirmButtonColor: string
      onConfirm: () => void
    }) => (
      <View testID="revokeSheet">
        <Text testID="sheetTitle">{title}</Text>
        <Text testID="sheetBody">{description}</Text>
        <Pressable
          accessibilityHint={confirmButtonColor}
          accessibilityLabel={confirmButtonCta}
          accessibilityRole="button"
          onPress={onConfirm}
          testID="confirmRevoke"
        />
      </View>
    ),
  }
})
const mockToast = jest.fn()
jest.mock('#/components/Toast', () => ({
  show: (...args: unknown[]) => mockToast(...args),
}))

const TWINKL = 'https://twinkl.social/oauth-client-metadata.json'
const MU = 'https://mu.social/client.json'
const OURS = 'https://blacksky.community/oauth-client-metadata.json'
const RAW = 'not a url'
const GRANTED = '2027-05-23T12:00:00.000Z'
const app = (clientId: string) => ({clientId, grantedAt: GRANTED})

type Rule = {block?: string[]; createdAt: string} | null
const mockRevoke = jest.fn<void, [string, {onError: (error: Error) => void}]>()
const mockFetchNextPage = jest.fn(() => Promise.resolve())
const mockRefetch = jest.fn(() => Promise.resolve())
const mockState: {
  pages?: {apps: ReturnType<typeof app>[]; cursor?: string}[]
  hasNextPage: boolean
  isFetchingNextPage: boolean
  listLoading: boolean
  listError: Error | null
  space?: string | null
  spaceLoading: boolean
  closeFriends: boolean
  chosen?: string | null
  chosenLoading: boolean
  chosenError: Error | null
  rule?: Rule
  ruleLoading: boolean
  ruleError: Error | null
  isPending: boolean
  revoking?: string
} = {
  hasNextPage: false,
  isFetchingNextPage: false,
  listLoading: false,
  listError: null,
  spaceLoading: false,
  closeFriends: false,
  chosenLoading: false,
  chosenError: null,
  ruleLoading: false,
  ruleError: null,
  isPending: false,
}
const mockAskedFor = jest.fn<void, [string, boolean]>()
jest.mock('#/state/queries/audience', () => ({
  useAudienceAppsQuery: () => ({
    data: mockState.pages ? {pages: mockState.pages} : undefined,
    isLoading: mockState.listLoading,
    isFetchingNextPage: mockState.isFetchingNextPage,
    hasNextPage: mockState.hasNextPage,
    fetchNextPage: mockFetchNextPage,
    error: mockState.listError,
    refetch: mockRefetch,
  }),
  useMutualsSpaceQuery: () => ({
    data: mockState.space,
    isLoading: mockState.spaceLoading,
    error: null,
    refetch: mockRefetch,
  }),
  useCloseFriendsEnabled: () => mockState.closeFriends,
  useAudienceSpaceQuery: (audience: string, enabled: boolean) => {
    mockAskedFor(audience, enabled)
    return {
      data: mockState.chosen,
      isLoading: mockState.chosenLoading,
      error: mockState.chosenError,
      refetch: mockRefetch,
    }
  },
  useAudienceAppRuleQuery: () => ({
    data: mockState.rule,
    isLoading: mockState.ruleLoading,
    error: mockState.ruleError,
    refetch: mockRefetch,
  }),
  useRevokeAudienceAppMutation: () => ({
    mutate: mockRevoke,
    isPending: mockState.isPending,
    variables: mockState.revoking,
  }),
}))

import {AppAccessSettingsScreen} from '../AppAccessSettings'

const SPACE = 'at:space/did:plc:me/community.blacksky.audience/mutuals'
const PROPS = {} as React.ComponentProps<typeof AppAccessSettingsScreen>
const screen = () => render(<AppAccessSettingsScreen {...PROPS} />)
type View = ReturnType<typeof screen>
const rows = (view: View) =>
  view.queryAllByTestId(/^appAccessRow-/).map(row => row.props.testID as string)
const said = (view: View) => JSON.stringify(view.toJSON())

describe('AppAccessSettingsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockEnabled = true
    Object.assign(mockState, {
      pages: [{apps: [app(TWINKL), app(OURS)]}],
      hasNextPage: false,
      isFetchingNextPage: false,
      listLoading: false,
      listError: null,
      space: SPACE,
      spaceLoading: false,
      closeFriends: false,
      chosen: undefined,
      chosenLoading: false,
      chosenError: null,
      rule: null,
      ruleLoading: false,
      ruleError: null,
      isPending: false,
      revoking: undefined,
    })
  })

  it('is not there for someone without the feature', () => {
    mockEnabled = false
    const view = screen()

    expect(view.getByTestId('notFoundView')).toBeTruthy()
    expect(view.queryByTestId('revokeSheet')).toBeNull()
  })

  it('lists every app that may read, ours included, by name and the day it was let in', () => {
    mockState.pages = [
      {apps: [app(TWINKL), app(OURS)], cursor: OURS},
      {apps: [app(RAW)]},
    ]
    const view = screen()

    expect(rows(view)).toEqual([
      `appAccessRow-${TWINKL}`,
      `appAccessRow-${OURS}`,
      `appAccessRow-${RAW}`,
    ])
    const shown = said(view)
    expect(shown).toContain('Privacy and Security')
    expect(shown).toContain('Apps with Mutuals access')
    expect(shown).toContain('twinkl.social')
    expect(shown).toContain('blacksky.community')
    expect(shown).toContain(RAW)
    expect(shown).toContain('Access granted on May 23, 2027')
    expect(shown).not.toContain('Close Friends')
    expect(
      view.getByTestId(`revokeAppButton-${TWINKL}`).props.accessibilityLabel,
    ).toBe("Revoke twinkl.social's access")
  })

  it('shows an app without a day when the day it was let in cannot be read', () => {
    mockState.pages = [{apps: [{clientId: TWINKL, grantedAt: 'someday'}]}]
    const view = screen()

    expect(rows(view)).toEqual([`appAccessRow-${TWINKL}`])
    expect(said(view)).not.toContain('Access granted')
  })

  it('leaves out the apps the account’s own rule blocks', () => {
    mockState.pages = [{apps: [app(TWINKL), app(MU), app(OURS)]}]
    mockState.rule = {block: [MU, OURS], createdAt: GRANTED}

    expect(rows(screen())).toEqual([`appAccessRow-${TWINKL}`])
  })

  it('asks before revoking, naming the app and only Mutuals posts', () => {
    const view = screen()

    fireEvent.press(view.getByTestId(`revokeAppButton-${TWINKL}`))

    expect(mockPrompt.open).toHaveBeenCalledTimes(1)
    expect(view.getByTestId('sheetTitle').props.children).toBe(
      'Revoke App Access',
    )
    expect(view.getByTestId('sheetBody').props.children).toBe(
      "Remove twinkl.social's access to your Mutuals posts",
    )
    const confirm = view.getByTestId('confirmRevoke')
    expect(confirm.props.accessibilityLabel).toBe('Revoke Access')
    expect(confirm.props.accessibilityHint).toBe('negative')
    expect(mockRevoke).not.toHaveBeenCalled()
  })

  it('revokes nothing when the sheet is dismissed', () => {
    const view = screen()

    fireEvent.press(view.getByTestId(`revokeAppButton-${TWINKL}`))
    fireEvent.press(view.getByTestId(`revokeAppButton-${OURS}`))

    expect(mockRevoke).not.toHaveBeenCalled()
    expect(rows(view)).toHaveLength(2)
    expect(view.getByTestId('sheetBody').props.children).toBe(
      "Remove blacksky.community's access to your Mutuals posts",
    )
  })

  it('revokes the chosen app on confirming, and the app leaves the list', () => {
    mockRevoke.mockImplementation((clientId: string) => {
      mockState.rule = {block: [clientId], createdAt: GRANTED}
    })
    const view = screen()

    fireEvent.press(view.getByTestId(`revokeAppButton-${TWINKL}`))
    fireEvent.press(view.getByTestId('confirmRevoke'))

    expect(mockRevoke).toHaveBeenCalledTimes(1)
    expect(mockRevoke.mock.calls[0][0]).toBe(TWINKL)
    expect(mockToast).not.toHaveBeenCalled()
    view.rerender(<AppAccessSettingsScreen {...PROPS} />)
    expect(rows(view)).toEqual([`appAccessRow-${OURS}`])
  })

  it('keeps the app listed and says why when it cannot be revoked', () => {
    mockRevoke.mockImplementation(
      (_clientId: string, handlers: {onError: (error: Error) => void}) =>
        handlers.onError(new Error('the host is away')),
    )
    const view = screen()

    fireEvent.press(view.getByTestId(`revokeAppButton-${TWINKL}`))
    fireEvent.press(view.getByTestId('confirmRevoke'))

    expect(mockToast).toHaveBeenCalledTimes(1)
    expect(mockToast).toHaveBeenCalledWith('the host is away', {type: 'error'})
    view.rerender(<AppAccessSettingsScreen {...PROPS} />)
    expect(rows(view)).toEqual([
      `appAccessRow-${TWINKL}`,
      `appAccessRow-${OURS}`,
    ])
  })

  it('confirms nothing when no app was chosen', () => {
    const view = screen()

    fireEvent.press(view.getByTestId('confirmRevoke'))

    expect(mockRevoke).not.toHaveBeenCalled()
  })

  it('takes one revoke at a time and shows which is under way', () => {
    Object.assign(mockState, {isPending: true, revoking: TWINKL})
    const view = screen()

    expect(view.getAllByTestId('revoking')).toHaveLength(1)
    for (const clientId of [TWINKL, OURS]) {
      expect(
        view.getByTestId(`revokeAppButton-${clientId}`).props,
      ).toMatchObject({accessibilityState: {disabled: true}})
    }
    fireEvent.press(view.getByTestId(`revokeAppButton-${OURS}`))
    expect(mockPrompt.open).not.toHaveBeenCalled()
  })

  it('asks for the next page at the end of the list, once at a time', () => {
    mockState.hasNextPage = true
    const view = screen()
    mockEndReached.current?.()
    expect(mockFetchNextPage).toHaveBeenCalledTimes(1)

    mockState.isFetchingNextPage = true
    view.rerender(<AppAccessSettingsScreen {...PROPS} />)
    mockEndReached.current?.()
    Object.assign(mockState, {isFetchingNextPage: false, hasNextPage: false})
    view.rerender(<AppAccessSettingsScreen {...PROPS} />)
    mockEndReached.current?.()

    expect(mockFetchNextPage).toHaveBeenCalledTimes(1)
  })

  it('reads on past a page whose apps are all blocked already', () => {
    Object.assign(mockState, {
      pages: [{apps: [app(MU)], cursor: MU}],
      hasNextPage: true,
      rule: {block: [MU], createdAt: GRANTED},
    })
    const view = screen()

    expect(mockFetchNextPage).toHaveBeenCalledTimes(1)
    expect(view.getByTestId('placeholder').props.children).toBe('loading')
  })

  it('is empty, with nothing to revoke, for an account without Mutuals posts', () => {
    Object.assign(mockState, {
      pages: [{apps: []}],
      space: null,
      rule: undefined,
    })
    const view = screen()

    expect(view.getByTestId('placeholder').props.children).toBe(
      'No apps have access to your Mutuals posts',
    )
    expect(rows(view)).toEqual([])
    expect(mockFetchNextPage).not.toHaveBeenCalled()
    expect(mockPlaceholder.mock.calls[0][0]).toMatchObject({
      emptyTitle: 'Apps with Mutuals access',
      isError: false,
      onRetry: undefined,
    })
  })

  it('leaves the space for close friends alone for someone without them', () => {
    screen()

    expect(mockAskedFor.mock.calls.length).toBeGreaterThan(0)
    for (const call of mockAskedFor.mock.calls) {
      expect(call).toEqual(['close-friends', false])
    }
  })

  it('names close friends too for someone who has them', () => {
    Object.assign(mockState, {closeFriends: true, chosen: null})
    const view = screen()

    expect(mockAskedFor).toHaveBeenCalledWith('close-friends', true)
    expect(said(view)).toContain('Apps with Mutuals and Close Friends Access')
    fireEvent.press(view.getByTestId(`revokeAppButton-${TWINKL}`))
    expect(view.getByTestId('sheetBody').props.children).toBe(
      "Remove twinkl.social's access to your Mutuals and Close Friends",
    )
  })

  it('is empty in the words for both audiences for someone with close friends', () => {
    Object.assign(mockState, {
      closeFriends: true,
      chosen: null,
      pages: [{apps: []}],
      space: null,
      rule: undefined,
    })
    const view = screen()

    expect(view.getByTestId('placeholder').props.children).toBe(
      'No apps have access to your Mutuals or Close Friends posts',
    )
    expect(mockPlaceholder.mock.calls[0][0]).toMatchObject({
      emptyTitle: 'Apps with Mutuals and Close Friends Access',
    })
  })

  it('shows no app when the space for close friends cannot be read, and reads it again on a retry', () => {
    Object.assign(mockState, {
      closeFriends: true,
      chosenError: new Error('cannot read the space'),
    })
    const view = screen()

    expect(rows(view)).toEqual([])
    expect(view.getByTestId('placeholder').props.children).toBe(
      'cannot read the space',
    )
    const onRetry = mockPlaceholder.mock.calls[0][0].onRetry as () => unknown
    void onRetry()
    expect(mockRefetch).toHaveBeenCalledTimes(4)
  })

  it.each([
    ['the list', {listLoading: true, pages: undefined}],
    ['the space', {spaceLoading: true, space: undefined}],
    [
      'the space for close friends',
      {closeFriends: true, chosenLoading: true, chosen: undefined},
    ],
    ['the rule', {ruleLoading: true, rule: undefined}],
  ])('waits for %s before showing any app', (_name, state) => {
    Object.assign(mockState, state)
    const view = screen()

    expect(view.getByTestId('placeholder').props.children).toBe('loading')
    expect(rows(view)).toEqual([])
  })

  it('shows no app it cannot check against the rule, and offers to try again', () => {
    mockState.ruleError = new Error('cannot read the rule')
    mockState.rule = undefined
    const view = screen()

    expect(rows(view)).toEqual([])
    expect(view.getByTestId('placeholder').props.children).toBe(
      'cannot read the rule',
    )
    const onRetry = mockPlaceholder.mock.calls[0][0].onRetry as () => unknown
    void onRetry()
    expect(mockRefetch).toHaveBeenCalledTimes(3)
  })

  it('says so when the list cannot be read', () => {
    Object.assign(mockState, {
      pages: undefined,
      listError: new Error('HTTP 502'),
      hasNextPage: true,
    })
    const view = screen()

    expect(view.getByTestId('placeholder').props.children).toBe('HTTP 502')
    expect(mockFetchNextPage).not.toHaveBeenCalled()
  })
})
