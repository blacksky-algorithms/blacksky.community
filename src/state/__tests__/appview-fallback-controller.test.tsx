import {act, render} from '@testing-library/react-native'

import {AppviewFallbackController} from '../appview-fallback-controller'

const TARGET = 'did:web:appview.example#bsky_appview'

const mockSetFallbackTarget = jest.fn<void, [string | null, unknown]>()
const mockProbe = jest.fn()
const mockRefresh = jest.fn()
const mockGetFeatureValue = jest.fn()
let mockHasSession = true

jest.mock('#/state/appview-fallback', () => ({
  fallbackTargetHeader: (value: unknown) =>
    typeof value === 'string' && value ? `${value}#bsky_appview` : null,
  setFallbackTarget: (target: string | null, queryClient: unknown) =>
    mockSetFallbackTarget(target, queryClient),
}))
jest.mock('#/state/appview-fallback-probe', () => ({
  probeFallbackEligibility: (...args: unknown[]) => mockProbe(...args),
}))
jest.mock('#/state/session', () => ({
  useAppviewClient: () => ({did: 'did:plc:me'}),
  useSession: () => ({hasSession: mockHasSession}),
}))
jest.mock('#/analytics/features', () => ({
  Features: {AppviewFallbackTarget: 'appview_fallback:target'},
  features: {
    getFeatureValue: (...args: unknown[]) => mockGetFeatureValue(...args),
  },
  init: Promise.resolve(),
  refresh: (...args: unknown[]) => mockRefresh(...args),
}))
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({}),
}))

const flush = () => act(async () => {})
const lastTarget = () => mockSetFallbackTarget.mock.calls.at(-1)?.[0]

describe('AppviewFallbackController', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.clearAllMocks()
    mockHasSession = true
    mockRefresh.mockResolvedValue(undefined)
    mockProbe.mockResolvedValue('eligible')
    mockGetFeatureValue.mockReturnValue('did:web:appview.example')
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('applies the flag target at launch without refetching flags', async () => {
    render(<AppviewFallbackController />)
    await flush()

    expect(mockRefresh).not.toHaveBeenCalled()
    expect(lastTarget()).toBe(TARGET)
  })

  it('refetches flags on the interval and applies a changed target', async () => {
    render(<AppviewFallbackController />)
    await flush()

    mockGetFeatureValue.mockReturnValue('')
    act(() => {
      jest.advanceTimersByTime(3 * 60e3)
    })
    await flush()

    expect(mockRefresh).toHaveBeenCalledTimes(1)
    expect(lastTarget()).toBeNull()
  })

  it('still applies the cached flag when the refetch fails', async () => {
    mockRefresh.mockRejectedValue(new Error('offline'))
    render(<AppviewFallbackController />)
    await flush()
    act(() => {
      jest.advanceTimersByTime(3 * 60e3)
    })
    await flush()

    expect(lastTarget()).toBe(TARGET)
  })

  it.each(['ineligible', 'unknown'])(
    'stays on the home appview when the probe is %s',
    async result => {
      mockProbe.mockResolvedValue(result)
      render(<AppviewFallbackController />)
      await flush()

      expect(mockProbe).toHaveBeenCalledWith(expect.anything(), TARGET)
      expect(lastTarget()).toBeNull()
    },
  )

  it('uses the home appview and skips the probe when signed out', async () => {
    mockHasSession = false
    render(<AppviewFallbackController />)
    await flush()

    expect(mockProbe).not.toHaveBeenCalled()
    expect(lastTarget()).toBeNull()
  })
})
