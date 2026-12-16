import {i18n} from '@lingui/core'
import {I18nProvider} from '@lingui/react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {act, fireEvent, render, screen} from '@testing-library/react-native'

import {
  BLACKSKY_MOD_SERVICE,
  BLACKSKY_MOD_SERVICE_DID,
  BLUESKY_MOD_LABELER,
} from '#/state/session/additional-moderation-authorities'
import {type com} from '#/lexicons'
import {AppealForm} from '../AppealForm'

const mockCall = jest.fn()
const SUBJECT = 'did:plc:subject'

jest.mock('#/state/session', () => ({
  useAppviewClient: () => ({call: mockCall}),
}))
jest.mock('#/lib/moderation', () => ({
  useLabelSubject: () => ({subject: {did: 'did:plc:subject'}}),
}))
jest.mock('#/lib/moderation/useLabelInfo', () => ({
  useLabelInfo: (label: {src: string}) => ({
    labeler: {
      creator: {
        did: label.src,
        handle:
          label.src === 'did:plc:ar7c4by46qjdydhdevvrndac'
            ? 'moderation.bsky.app'
            : 'other.labeler',
      },
    },
    strings: {name: 'Label'},
  }),
}))
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useBreakpoints: () => ({gtMobile: true}),
}))
jest.mock('#/components/Typography', () => {
  const {Text} = require('react-native') as typeof import('react-native')
  return {Text}
})
jest.mock('#/components/Link', () => {
  const {Text} = require('react-native') as typeof import('react-native')
  return {
    InlineLinkText: ({to, children}: {to: string; children: string}) => (
      <Text
        testID={to.startsWith('mailto:') ? 'blueskyEmail' : 'appealDestination'}
        accessibilityHint={to}>
        {children}
      </Text>
    ),
  }
})
jest.mock('#/components/Admonition', () => ({Admonition: () => null}))
jest.mock('#/components/Loader', () => ({Loader: () => null}))
jest.mock('#/components/Toast', () => ({show: jest.fn()}))
jest.mock('#/logger', () => ({logger: {error: jest.fn()}}))
jest.mock('#/components/Dialog', () => {
  const {TextInput} = require('react-native') as typeof import('react-native')
  return {
    Input: ({
      value,
      onChangeText,
    }: {
      value: string
      onChangeText: (v: string) => void
    }) => (
      <TextInput
        accessibilityLabel="Appeal details"
        accessibilityHint=""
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
      testID,
      onPress,
      children,
    }: {
      testID?: string
      onPress?: () => void
      children: React.ReactNode
    }) => (
      <Pressable accessibilityRole="button" testID={testID} onPress={onPress}>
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

function renderForm(src: string, val: string) {
  const label = {
    src,
    val,
    uri: SUBJECT,
    cts: '2026-01-01T00:00:00.000Z',
  } as com.atproto.label.defs.Label
  const queryClient = new QueryClient({
    defaultOptions: {mutations: {retry: false}},
  })
  render(
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <AppealForm
          label={label}
          control={{close: jest.fn()} as never}
          onPressBack={jest.fn()}
        />
      </QueryClientProvider>
    </I18nProvider>,
  )
}

async function submit() {
  await act(async () => {
    fireEvent.press(screen.getByTestId('submitBtn'))
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

describe('AppealForm destination', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockCall.mockResolvedValue({})
  })

  it.each(['!takedown', '!suspend'])(
    'names Blacksky moderation for a mirrored Bluesky %s label',
    async val => {
      renderForm(BLUESKY_MOD_LABELER, val)

      const destination = screen.getByTestId('appealDestination')
      expect(destination.props.children).toBe('Blacksky Moderation Service')
      expect(destination.props.accessibilityHint).toContain(
        BLACKSKY_MOD_SERVICE_DID,
      )
      expect(screen.queryByText('@moderation.bsky.app')).toBeNull()
      expect(screen.getByTestId('blueskyEmail').props.accessibilityHint).toBe(
        'mailto:moderation@blueskyweb.xyz',
      )

      await submit()
      expect(mockCall).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        {service: BLACKSKY_MOD_SERVICE},
      )
    },
  )

  it('names the labeler for other Bluesky labels', async () => {
    renderForm(BLUESKY_MOD_LABELER, 'spam')

    const destination = screen.getByTestId('appealDestination')
    expect(destination.props.children).toContain('@moderation.bsky.app')
    expect(destination.props.accessibilityHint).toContain(BLUESKY_MOD_LABELER)
    expect(screen.queryByTestId('blueskyEmail')).toBeNull()

    await submit()
    expect(mockCall).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      {service: `${BLUESKY_MOD_LABELER}#atproto_labeler`},
    )
  })

  it('names the labeler for labels from other labelers', () => {
    renderForm('did:plc:otherlabeler', '!takedown')

    expect(screen.getByTestId('appealDestination').props.children).toContain(
      '@other.labeler',
    )
  })
})
