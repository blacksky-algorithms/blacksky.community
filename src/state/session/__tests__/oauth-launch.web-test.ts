import {type DidString} from '@atproto/syntax'
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals'

const mockCompleteBffWebCallback = jest.fn<() => Promise<unknown>>()
const mockConsumePendingBffWebLogin = jest.fn<() => boolean>()
const mockHasBffSessionHintCookie = jest.fn<() => boolean>()
const mockRecoverBffWebSessionFromCookie = jest.fn<() => Promise<unknown>>()
const mockIsBffOAuthEnabled = jest.fn<() => boolean>()

jest.mock('../bff-client.web', () => ({
  completeBffWebCallback: (...args: []) => mockCompleteBffWebCallback(...args),
  consumePendingBffWebLogin: () => mockConsumePendingBffWebLogin(),
  hasBffSessionHintCookie: () => mockHasBffSessionHintCookie(),
  recoverBffWebSessionFromCookie: () => mockRecoverBffWebSessionFromCookie(),
}))

jest.mock('../bff-config', () => ({
  isBffOAuthEnabled: () => mockIsBffOAuthEnabled(),
}))

jest.mock('../oauth-client.web', () => ({
  getOAuthClient: () => ({init: jest.fn(() => Promise.resolve(undefined))}),
}))

jest.mock('#/analytics', () => ({
  features: {init: Promise.resolve()},
}))

import {resolveWebOAuthLaunch} from '../oauth-launch.web'

const ALICE_DID = 'did:plc:aliceaaaaaaaaaaaaaaaaaaa' as DidString

describe('resolveWebOAuthLaunch', () => {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  let replaceState: jest.Mock

  function setLocation(pathname: string, search = '', hash = '') {
    replaceState = jest.fn()
    const win = {
      location: {pathname, search, hash},
      history: {replaceState},
    } as Record<string, unknown>
    win.parent = win
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: win,
    })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockIsBffOAuthEnabled.mockReturnValue(true)
    mockHasBffSessionHintCookie.mockReturnValue(false)
    mockConsumePendingBffWebLogin.mockReturnValue(false)
  })

  afterEach(() => {
    if (prevWindow) {
      Object.defineProperty(globalThis, 'window', prevWindow)
    } else {
      delete (globalThis as {window?: unknown}).window
    }
  })

  it('skips cookie recovery for anonymous guests without the bff_logged_in hint cookie', async () => {
    setLocation('/')
    mockHasBffSessionHintCookie.mockReturnValue(false)

    const result = await resolveWebOAuthLaunch({
      hasStoredAccount: false,
      hasPersistedAccounts: false,
    })

    expect(result).toEqual({kind: 'none'})
    expect(mockRecoverBffWebSessionFromCookie).not.toHaveBeenCalled()
  })

  it('runs cookie recovery with source=cookie_recovery when bff_logged_in hint cookie is present', async () => {
    setLocation('/')
    mockHasBffSessionHintCookie.mockReturnValue(true)
    const recovered = {kind: 'bff', did: ALICE_DID}
    mockRecoverBffWebSessionFromCookie.mockResolvedValue(recovered)

    const result = await resolveWebOAuthLaunch({
      hasStoredAccount: false,
      hasPersistedAccounts: false,
    })

    expect(result).toEqual({
      kind: 'session',
      input: recovered,
      source: 'cookie_recovery',
    })
  })

  it('ignores unsolicited /auth/bff/callback?auth_error= without a pending login marker', async () => {
    setLocation('/auth/bff/callback', '?auth_error=access_denied')
    mockConsumePendingBffWebLogin.mockReturnValue(false)

    const result = await resolveWebOAuthLaunch({
      hasStoredAccount: false,
      hasPersistedAccounts: false,
    })

    expect(result).toEqual({kind: 'none'})
    expect(replaceState).toHaveBeenCalledWith(null, '', '/')
  })

  it('surfaces auth_error when a pending BFF web login was active', async () => {
    setLocation('/auth/bff/callback', '?auth_error=account_limit_exceeded')
    mockConsumePendingBffWebLogin.mockReturnValue(true)

    const result = await resolveWebOAuthLaunch({
      hasStoredAccount: false,
      hasPersistedAccounts: false,
    })

    expect(result).toEqual({
      kind: 'error',
      authError: 'account_limit_exceeded',
    })
    expect(replaceState).toHaveBeenCalledWith(null, '', '/')
  })

  it('completes a pending BFF web callback with source=callback', async () => {
    setLocation('/auth/bff/callback', `?did=${encodeURIComponent(ALICE_DID)}`)
    mockConsumePendingBffWebLogin.mockReturnValue(true)
    const session = {kind: 'bff', did: ALICE_DID}
    mockCompleteBffWebCallback.mockResolvedValue(session)

    const result = await resolveWebOAuthLaunch({
      hasStoredAccount: false,
      hasPersistedAccounts: false,
    })

    expect(result).toEqual({
      kind: 'session',
      input: session,
      source: 'callback',
    })
    expect(replaceState).toHaveBeenCalledWith(null, '', '/')
  })
})
