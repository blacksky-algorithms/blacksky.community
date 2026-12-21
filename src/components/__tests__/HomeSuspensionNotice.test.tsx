import type * as RN from 'react-native'
import {XrpcResponseError} from '@atproto/lex'
import {i18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'
import {act, fireEvent, render, screen} from '@testing-library/react-native'

import {emitSignedIn} from '#/state/events'
import {BLACKSKY_MOD_DID, BLUESKY_MOD_DID} from '#/state/queries/profile-status'
import {BLACKSKY_MOD_SERVICE_DID} from '#/state/session/additional-moderation-authorities'
import {HomeSuspensionNotice} from '#/components/HomeSuspensionNotice'
import {tools} from '#/lexicons'

const DID = 'did:plc:alice'
const mockNavigate = jest.fn()
const mockOpenLabels = jest.fn()
let mockDid: string | undefined
let mockProfile: {error: unknown; isFetching: boolean}
let mockSource: Record<string, unknown>
let mockInbox: Record<string, unknown>
let mockInboxEnabled: boolean

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate}),
}))
jest.mock('#/state/session', () => ({
  useSession: () => ({currentAccount: mockDid ? {did: mockDid} : undefined}),
}))
jest.mock('#/state/queries/profile', () => ({
  useProfileQuery: () => mockProfile,
}))
jest.mock('#/state/queries/profile-status', () => ({
  ...jest.requireActual('#/state/queries/profile-status'),
  useProfileStatusSource: () => mockSource,
}))
jest.mock('#/state/queries/moderation-inbox', () => ({
  useModerationInboxSubjectQuery: () => mockInbox,
}))
jest.mock('#/analytics', () => ({
  useAnalytics: () => ({
    features: {enabled: () => mockInboxEnabled, ModerationInboxEnable: 'x'},
  }),
}))
jest.mock('#/components/Link', () => {
  const {Text} = require('react-native') as typeof RN
  return {
    InlineLinkText: ({children}: {children: React.ReactNode}) => (
      <Text>{children}</Text>
    ),
  }
})
jest.mock('#/components/moderation/LabelsOnMeDialog', () => {
  const {Text} = require('react-native') as typeof RN
  return {
    useLabelsOnMeDialogControl: () => ({open: mockOpenLabels}),
    LabelsOnMeDialog: ({
      labels,
      type,
    }: {
      labels: {val: string}[]
      type: string
    }) => (
      <Text testID="labelsDialog">{`${type}:${labels.map(l => l.val).join()}`}</Text>
    ),
  }
})

i18n.activate('en')

const suspended = {
  error: new Error('Account has been suspended'),
  isFetching: false,
}
const blueskyLabel = {src: BLUESKY_MOD_DID, uri: DID, val: '!takedown'}
const blackskyLabel = {src: BLACKSKY_MOD_DID, uri: DID, val: '!suspend'}
const inboxNotFound = new XrpcResponseError(
  tools.ozone.inbox.getActionedSubject.main,
  new Response(null, {status: 400}),
  {encoding: 'application/json', body: {error: 'NotFound', message: 'x'}},
)

function renderNotice() {
  return render(
    <I18nProvider i18n={i18n}>
      <HomeSuspensionNotice />
    </I18nProvider>,
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  emitSignedIn()
  mockDid = DID
  mockProfile = suspended
  mockInboxEnabled = true
  mockSource = {
    isLoading: false,
    isError: false,
    data: {src: BLACKSKY_MOD_DID, label: blackskyLabel},
    refetch: jest.fn(),
  }
  mockInbox = {
    isLoading: false,
    isError: false,
    data: {pages: [{availableActions: ['appeal']}]},
    refetch: jest.fn(),
  }
})

describe('HomeSuspensionNotice', () => {
  it('is hidden when the own profile loads', () => {
    mockProfile = {error: null, isFetching: false}
    renderNotice()
    expect(screen.queryByText('Your posts are hidden on Blacksky.')).toBeNull()
  })

  it('stays shown while the profile refetches', () => {
    const {rerender} = renderNotice()
    mockProfile = {error: null, isFetching: true}
    rerender(
      <I18nProvider i18n={i18n}>
        <HomeSuspensionNotice />
      </I18nProvider>,
    )
    expect(screen.getByText('Your posts are hidden on Blacksky.')).toBeTruthy()
  })

  it('opens the Blacksky moderation inbox to appeal', () => {
    renderNotice()
    expect(
      screen.getByText('Blacksky Moderation suspended your account.'),
    ).toBeTruthy()
    fireEvent.press(screen.getByText('Appeal'))
    expect(mockNavigate).toHaveBeenCalledWith('ModerationInboxNoticeDetails', {
      moderationService: BLACKSKY_MOD_SERVICE_DID,
      subject: DID,
    })
  })

  it('links to details when Ozone does not allow an appeal', () => {
    mockInbox = {...mockInbox, data: {pages: [{availableActions: []}]}}
    renderNotice()
    expect(screen.queryByText('Appeal')).toBeNull()
    fireEvent.press(screen.getByText('Details'))
    expect(mockNavigate).toHaveBeenCalledWith(
      'ModerationInboxNoticeDetails',
      expect.objectContaining({subject: DID}),
    )
  })

  it('opens the account labels for a mirrored Bluesky takedown', () => {
    mockSource = {
      ...mockSource,
      data: {src: BLUESKY_MOD_DID, label: blueskyLabel},
    }
    mockInbox = {
      ...mockInbox,
      isError: true,
      data: undefined,
      error: inboxNotFound,
    }
    renderNotice()
    expect(
      screen.getByText('Bluesky Moderation suspended your account.'),
    ).toBeTruthy()
    expect(screen.getByText('moderation@blueskyweb.xyz')).toBeTruthy()
    expect(screen.getByTestId('labelsDialog')).toHaveTextContent(
      'account:!takedown',
    )
    fireEvent.press(screen.getByText('Appeal'))
    expect(mockOpenLabels).toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it.each([
    ['the inbox is off', false, {isLoading: false, isError: false}],
    [
      'Ozone has no record of the account',
      true,
      {isLoading: false, isError: true, error: inboxNotFound},
    ],
  ])(
    'opens the Blacksky label to appeal when %s',
    (_name, inboxEnabled, inbox) => {
      mockInboxEnabled = inboxEnabled
      mockInbox = {...inbox, refetch: jest.fn()}
      renderNotice()
      expect(
        screen.getByText('Blacksky Moderation suspended your account.'),
      ).toBeTruthy()
      expect(screen.getByTestId('labelsDialog')).toHaveTextContent(
        'account:!suspend',
      )
      fireEvent.press(screen.getByText('Appeal'))
      expect(mockOpenLabels).toHaveBeenCalled()
      expect(mockNavigate).not.toHaveBeenCalled()
    },
  )

  it('names no moderator when no suspension label is found', () => {
    mockSource = {...mockSource, data: null}
    renderNotice()
    expect(screen.getByText('Your account has been suspended.')).toBeTruthy()
    expect(screen.queryByText(/Moderation suspended/)).toBeNull()
  })

  it('shows neutral copy and a retry when the source lookup fails', () => {
    mockSource = {...mockSource, isError: true}
    renderNotice()
    expect(screen.getByText('Your account has been suspended.')).toBeTruthy()
    expect(screen.queryByText('Appeal')).toBeNull()
    fireEvent.press(screen.getByText('Retry'))
    expect(mockSource.refetch).toHaveBeenCalled()
  })

  it('stays dismissed for the account until the next sign-in', () => {
    const view = renderNotice()
    fireEvent.press(screen.getByLabelText('Dismiss'))
    expect(screen.queryByText('Your posts are hidden on Blacksky.')).toBeNull()

    view.unmount()
    renderNotice()
    expect(screen.queryByText('Your posts are hidden on Blacksky.')).toBeNull()

    act(() => emitSignedIn())
    expect(screen.getByText('Your posts are hidden on Blacksky.')).toBeTruthy()
  })

  it('keeps the dismissal per account', () => {
    renderNotice()
    fireEvent.press(screen.getByLabelText('Dismiss'))
    mockDid = 'did:plc:bob'
    renderNotice()
    expect(screen.getByText('Your posts are hidden on Blacksky.')).toBeTruthy()
  })
})
