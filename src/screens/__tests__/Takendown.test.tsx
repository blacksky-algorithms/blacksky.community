import {i18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {act, fireEvent, render, screen} from '@testing-library/react-native'

import {
  BLACKSKY_LABELER,
  BLUESKY_MOD_LABELER,
} from '#/state/session/additional-moderation-authorities'
import {type SessionAccount} from '#/state/session/types'
import {Provider as SuspensionNoticeProvider} from '#/state/shell/suspension-notice'
import {SuspensionBanner} from '#/view/shell/SuspensionBanner'
import {app, com} from '#/lexicons'
import {Takendown, useTakendownScreen} from '../Takendown'

const DID = 'did:plc:alice'
const account = (status?: string): SessionAccount => ({
  service: 'https://blacksky.app',
  did: DID,
  handle: 'alice.blacksky.app',
  status,
})

const mockCall = jest.fn()
const mockSubmitAppeal = jest.fn()
const mockInvalidateInbox = jest.fn()
let mockCurrentAccount: SessionAccount | undefined
let mockDroppedAccount: SessionAccount | undefined
let mockSubject:
  | {
      appeal?: {state: string; outcome?: string}
      availableActions?: string[]
    }
  | undefined
let mockClient = {call: mockCall}

jest.mock('#/state/session', () => ({
  useSession: () => ({
    currentAccount: mockCurrentAccount,
    droppedTakendownAccount: mockDroppedAccount,
  }),
  useSessionApi: () => ({logoutCurrentAccount: jest.fn()}),
  useAppviewClient: () => mockClient,
}))
jest.mock('#/state/queries/moderation-inbox', () => ({
  useModerationInboxSubjectQuery: () => ({
    isLoading: false,
    data: mockSubject ? {pages: [mockSubject]} : undefined,
  }),
  useAppealModerationInboxSubjectMutation: () => ({
    mutate: mockSubmitAppeal,
    isPending: false,
  }),
  useModerationInboxCacheMutation: () => mockInvalidateInbox,
}))
jest.mock('#/state/queries/profile', () => {
  const {useQuery} =
    require('@tanstack/react-query') as typeof import('@tanstack/react-query')
  const {app: lexApp} = require('#/lexicons') as typeof import('#/lexicons')
  return {
    useProfileQuery: ({did}: {did?: string}) =>
      useQuery({
        queryKey: ['profile', did],
        enabled: !!did,
        queryFn: () => mockCall(lexApp.bsky.actor.getProfile, {actor: did}),
      }),
  }
})
jest.mock('#/lib/community/BrandContext', () => ({
  useBrand: () => ({
    metadata: {displayName: 'Blacksky'},
    web: {links: {tos: 'https://example.com/tos'}},
  }),
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useBreakpoints: () => ({gtMobile: false}),
  useTheme: () => ({
    atoms: new Proxy({}, {get: () => ({})}),
    palette: new Proxy({}, {get: () => ''}),
  }),
}))
jest.mock('react-native-keyboard-controller', () => {
  const {View} = require('react-native') as typeof import('react-native')
  return {KeyboardAwareScrollView: View}
})
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({bottom: 0}),
}))
jest.mock('#/view/icons/Logo', () => ({Logo: () => null}))
jest.mock('#/components/Dialog', () => {
  const {useState} = require('react') as typeof import('react')
  const {View} = require('react-native') as typeof import('react-native')
  return {
    useDialogControl: () => {
      const [isOpen, setIsOpen] = useState(false)
      return {
        isOpen,
        open: () => setIsOpen(true),
        close: () => setIsOpen(false),
      }
    },
    Outer: ({
      control,
      children,
    }: {
      control: {isOpen: boolean}
      children: React.ReactNode
    }) =>
      control.isOpen ? <View testID="suspensionDialog">{children}</View> : null,
    Handle: () => null,
    ScrollableInner: View,
  }
})
jest.mock('#/components/icons/CircleInfo', () => ({
  CircleInfo_Stroke2_Corner0_Rounded: () => null,
}))
jest.mock('#/components/icons/Times', () => ({
  TimesLarge_Stroke2_Corner0_Rounded: () => null,
}))
jest.mock('#/view/com/composer/char-progress/CharProgress', () => ({
  CharProgress: () => null,
}))
jest.mock('#/screens/Login/TakendownLoginForm', () => {
  const {Text} = require('react-native') as typeof import('react-native')
  return {
    TakendownLoginForm: ({identifier}: {identifier: string}) => (
      <Text testID="takendownLoginForm">{identifier}</Text>
    ),
  }
})
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native') as typeof import('react-native')
  return {Text, P: Text}
})
jest.mock('#/components/Link', () => {
  const {Text} = require('react-native') as typeof import('react-native')
  return {
    SimpleInlineLinkText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
  }
})
jest.mock('#/components/Admonition', () => {
  const {Text} = require('react-native') as typeof import('react-native')
  return {
    Admonition: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
  }
})
jest.mock('#/components/Loader', () => ({Loader: () => null}))
jest.mock('#/components/forms/TextField', () => {
  const {Text, TextInput, View} =
    require('react-native') as typeof import('react-native')
  return {
    LabelText: Text,
    Root: View,
    Input: ({
      value,
      onChangeText,
    }: {
      value: string
      onChangeText: (v: string) => void
    }) => (
      <TextInput
        accessibilityLabel="Appeal reason"
        accessibilityHint=""
        testID="appealReason"
        value={value}
        onChangeText={onChangeText}
      />
    ),
  }
})
jest.mock('#/components/Button', () => {
  const {Pressable, Text} =
    require('react-native') as typeof import('react-native')
  return {
    Button: ({
      label,
      onPress,
      children,
    }: {
      label: string
      onPress?: () => void
      children: React.ReactNode
    }) => (
      <Pressable
        accessibilityRole="button"
        aria-label={label}
        onPress={onPress}>
        {children}
      </Pressable>
    ),
    ButtonText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
    ButtonIcon: () => null,
  }
})

i18n.loadAndActivate({locale: 'en', messages: {}})

function Harness() {
  const props = useTakendownScreen()
  if (props) return <Takendown {...props} />
  const {Text} = require('react-native') as typeof import('react-native')
  return (
    <>
      <SuspensionBanner />
      <Text>app</Text>
    </>
  )
}

function renderScreen() {
  const queryClient = new QueryClient({
    defaultOptions: {queries: {retry: false}},
  })
  const ui = (key = 0) => (
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <SuspensionNoticeProvider>
          <Harness key={key} />
        </SuspensionNoticeProvider>
      </QueryClientProvider>
    </I18nProvider>
  )
  const result = render(ui())
  return {
    queryClient,
    remount: (key: number) => result.rerender(ui(key)),
  }
}

function mockAppview({
  suspended,
  labels = [],
}: {
  suspended: boolean
  labels?: {src: string; val: string}[] | Error
}) {
  mockCall.mockImplementation((method: unknown, params: {actor?: string}) => {
    if (method === app.bsky.actor.getProfile) {
      if (params.actor === DID && suspended) {
        return Promise.reject(new Error('Account has been suspended'))
      }
      return Promise.resolve({handle: 'labeler.test'})
    }
    if (method === com.atproto.label.queryLabels) {
      if (labels instanceof Error) return Promise.reject(labels)
      return Promise.resolve({
        labels: labels.map(l => ({
          ...l,
          uri: DID,
          cts: '2026-12-01T00:00:00Z',
        })),
      })
    }
    return Promise.reject(new Error(`unexpected call`))
  })
}

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
}

describe('suspension screens', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockCurrentAccount = undefined
    mockDroppedAccount = undefined
    mockSubject = undefined
    mockClient = {call: mockCall}
  })

  it('shows the takedown screen for a taken-down session', async () => {
    mockCurrentAccount = account('takendown')
    renderScreen()
    await settle()

    expect(screen.getByText('Your account has been suspended')).toBeTruthy()
    expect(screen.getByLabelText('Appeal suspension')).toBeTruthy()
    expect(mockCall).not.toHaveBeenCalled()
  })

  it('offers a new appeal when Ozone does, despite an earlier approved appeal', async () => {
    mockCurrentAccount = account('takendown')
    mockSubject = {
      appeal: {state: 'resolved', outcome: 'approved'},
      availableActions: ['appeal'],
    }
    renderScreen()
    await settle()

    expect(screen.getByLabelText('Appeal suspension')).toBeTruthy()
    expect(screen.queryByText('Your appeal was approved.')).toBeNull()
  })

  it('shows the decision when Ozone offers no new appeal', async () => {
    mockCurrentAccount = account('takendown')
    mockSubject = {appeal: {state: 'resolved', outcome: 'denied'}}
    renderScreen()
    await settle()

    expect(screen.queryByLabelText('Appeal suspension')).toBeNull()
    expect(
      screen.getByText('Your appeal was reviewed and the decision stands.'),
    ).toBeTruthy()
  })

  it('stays hidden when the account profile loads', async () => {
    mockCurrentAccount = account()
    mockAppview({suspended: false})
    renderScreen()
    await settle()

    expect(screen.getByText('app')).toBeTruthy()
    expect(screen.queryByTestId('suspensionBanner')).toBeNull()
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it('shows a banner above the feed for a mirrored Bluesky suspension', async () => {
    mockCurrentAccount = account()
    mockAppview({
      suspended: true,
      labels: [{src: BLUESKY_MOD_LABELER, val: '!suspend'}],
    })
    renderScreen()
    await settle()

    expect(screen.getByText('app')).toBeTruthy()
    expect(
      screen.getByText('Bluesky Moderation suspended your account'),
    ).toBeTruthy()
    expect(screen.getByText(/moderation@blueskyweb.xyz/)).toBeTruthy()
    expect(screen.toJSON()).toMatchObject([
      {props: {testID: 'suspensionBanner'}},
      {children: ['app']},
    ])

    fireEvent.press(screen.getByLabelText('Request review on Blacksky'))
    fireEvent.press(screen.getByLabelText('Submit appeal'))
    expect(mockSubmitAppeal).toHaveBeenCalledWith(
      expect.objectContaining({
        action: {
          $type: 'tools.ozone.inbox.appealActionedSubject#labelRef',
          val: '!suspend',
        },
      }),
      expect.anything(),
    )
  })

  it('shows a banner above the feed for a Blacksky suspension', async () => {
    mockCurrentAccount = account()
    mockAppview({
      suspended: true,
      labels: [{src: BLACKSKY_LABELER, val: '!takedown'}],
    })
    renderScreen()
    await settle()

    expect(screen.getByText('app')).toBeTruthy()
    expect(
      screen.getByText('Blacksky Moderation suspended your account'),
    ).toBeTruthy()

    expect(screen.queryByTestId('suspensionDialog')).toBeNull()
    fireEvent.press(screen.getByLabelText('Details'))
    expect(screen.getByTestId('suspensionDialog')).toBeTruthy()
    expect(
      screen.getByText(/Blacksky Moderation found this account/),
    ).toBeTruthy()
    fireEvent.press(screen.getByLabelText('Close'))
    expect(screen.queryByTestId('suspensionDialog')).toBeNull()
    expect(screen.getByTestId('suspensionBanner')).toBeTruthy()

    fireEvent.press(screen.getByLabelText('Appeal'))
    fireEvent.press(screen.getByLabelText('Submit appeal'))
    expect(mockSubmitAppeal).toHaveBeenCalledWith(
      expect.objectContaining({
        action: {
          $type: 'tools.ozone.inbox.appealActionedSubject#labelRef',
          val: '!takedown',
        },
      }),
      expect.anything(),
    )

    const updatedSubject = {appeal: {state: 'pending'}}
    const [, options] = mockSubmitAppeal.mock.calls[0] as [
      unknown,
      {onSuccess: (subject: unknown) => void},
    ]
    options.onSuccess(updatedSubject)
    expect(mockInvalidateInbox).toHaveBeenCalledWith(updatedSubject)
  })

  it('keeps the notice and its dialog while the profile refetches', async () => {
    mockCurrentAccount = account()
    mockAppview({
      suspended: true,
      labels: [{src: BLACKSKY_LABELER, val: '!suspend'}],
    })
    const {queryClient} = renderScreen()
    await settle()
    fireEvent.press(screen.getByLabelText('Details'))

    mockCall.mockImplementation(() => new Promise(() => {}))
    act(() => void queryClient.refetchQueries({queryKey: ['profile']}))
    await settle()

    expect(screen.getByTestId('suspensionBanner')).toBeTruthy()
    expect(screen.getByTestId('suspensionDialog')).toBeTruthy()
  })

  it('hides the banner when dismissed until the next sign-in', async () => {
    mockCurrentAccount = account()
    mockAppview({
      suspended: true,
      labels: [{src: BLACKSKY_LABELER, val: '!suspend'}],
    })
    const {remount} = renderScreen()
    await settle()

    fireEvent.press(screen.getByLabelText('Dismiss'))
    expect(screen.queryByTestId('suspensionBanner')).toBeNull()

    remount(1)
    await settle()
    expect(screen.queryByTestId('suspensionBanner')).toBeNull()

    mockClient = {call: mockCall}
    remount(2)
    await settle()
    expect(screen.getByTestId('suspensionBanner')).toBeTruthy()
  })

  it('names Blacksky when both Bluesky and Blacksky suspended the account', async () => {
    mockCurrentAccount = account()
    mockAppview({
      suspended: true,
      labels: [
        {src: BLUESKY_MOD_LABELER, val: '!takedown'},
        {src: BLACKSKY_LABELER, val: '!suspend'},
      ],
    })
    renderScreen()
    await settle()

    expect(
      screen.getByText('Blacksky Moderation suspended your account'),
    ).toBeTruthy()
    expect(screen.queryByText(/moderation@blueskyweb.xyz/)).toBeNull()
  })

  it('treats a suspension with no label as a Blacksky takedown', async () => {
    mockCurrentAccount = account()
    mockAppview({suspended: true, labels: []})
    renderScreen()
    await settle()

    expect(
      screen.getByText('Blacksky Moderation suspended your account'),
    ).toBeTruthy()
    fireEvent.press(screen.getByLabelText('Appeal'))
    fireEvent.press(screen.getByLabelText('Submit appeal'))
    expect(mockSubmitAppeal).toHaveBeenCalledWith(
      expect.objectContaining({
        action: {$type: 'tools.ozone.inbox.appealActionedSubject#takedownRef'},
      }),
      expect.anything(),
    )
  })

  it('names no service and offers no appeal while the lookup fails, then retries', async () => {
    jest.useFakeTimers({
      doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'],
    })
    try {
      mockCurrentAccount = account()
      mockAppview({suspended: true, labels: new Error('Upstream failure')})
      renderScreen()
      await settle()

      expect(screen.getByText('Your account is suspended')).toBeTruthy()
      expect(screen.queryByText(/Moderation suspended/)).toBeNull()
      expect(screen.queryByLabelText('Appeal')).toBeNull()
      expect(screen.queryByLabelText('Request review on Blacksky')).toBeNull()

      fireEvent.press(screen.getByLabelText('Details'))
      expect(screen.getByText(/appeal once we know/)).toBeTruthy()
      expect(screen.queryByLabelText('Appeal suspension')).toBeNull()
      fireEvent.press(screen.getByLabelText('Close'))

      mockAppview({
        suspended: true,
        labels: [{src: BLUESKY_MOD_LABELER, val: '!suspend'}],
      })
      act(() => jest.advanceTimersByTime(30_000))
      await settle()
      expect(
        screen.getByText('Bluesky Moderation suspended your account'),
      ).toBeTruthy()
    } finally {
      jest.useRealTimers()
    }
  })

  it('keeps a dropped taken-down session on the screen until dismissed', async () => {
    mockDroppedAccount = account('takendown')
    renderScreen()
    await settle()

    expect(
      screen.getByText('Sign in again to check on your appeal.'),
    ).toBeTruthy()
    fireEvent.press(screen.getByLabelText('Sign in'))
    expect(screen.getByTestId('takendownLoginForm')).toBeTruthy()
  })

  it('returns to the app when the dropped-session screen is closed', async () => {
    mockDroppedAccount = account('takendown')
    renderScreen()
    await settle()

    fireEvent.press(screen.getByLabelText('Close'))
    expect(screen.getByText('app')).toBeTruthy()
  })

  it('shows the signed-in takedown screen once the account signs back in', async () => {
    mockDroppedAccount = account('takendown')
    mockCurrentAccount = account('takendown')
    renderScreen()
    await settle()

    expect(screen.getByLabelText('Appeal suspension')).toBeTruthy()
    expect(
      screen.queryByText('Sign in again to check on your appeal.'),
    ).toBeNull()
  })
})
