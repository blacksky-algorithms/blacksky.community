import {Fragment} from 'react'
import {act, render} from '@testing-library/react-native'

import {
  Provider,
  useLoggedOutView,
  useLoggedOutViewControls,
} from '#/state/shell/logged-out'

let mockDid: string | undefined = 'did:plc:me'

jest.mock('#/state/session', () => ({
  useSession: () => ({
    hasSession: !!mockDid,
    currentAccount: mockDid ? {did: mockDid} : undefined,
  }),
}))
jest.mock('#/state/shell/landing', () => ({useActiveLanding: () => undefined}))

let view: ReturnType<typeof useLoggedOutView>
let controls: ReturnType<typeof useLoggedOutViewControls>
function Probe() {
  view = useLoggedOutView()
  controls = useLoggedOutViewControls()
  return null
}

// Mirrors the app: the provider sits above the tree that resets per account.
function App({did}: {did?: string}) {
  return (
    <Provider>
      <Fragment key={did}>
        <Probe />
      </Fragment>
    </Provider>
  )
}

describe('logged out view across an account change', () => {
  beforeEach(() => {
    mockDid = 'did:plc:me'
  })

  it('keeps a request to sign in again open through signing out', () => {
    const {rerender} = render(<App did={mockDid} />)

    act(() => controls.requestSwitchToAccount({requestedAccount: 'did:plc:me'}))
    mockDid = undefined
    rerender(<App did={mockDid} />)

    expect(view).toEqual({
      showLoggedOut: true,
      requestedAccountSwitchTo: 'did:plc:me',
    })
  })

  it('closes the logged out view once a session starts', () => {
    mockDid = undefined
    const {rerender} = render(<App did={mockDid} />)
    act(() => controls.requestSwitchToAccount({requestedAccount: 'did:plc:me'}))

    mockDid = 'did:plc:me'
    rerender(<App did={mockDid} />)

    expect(view).toEqual({
      showLoggedOut: false,
      requestedAccountSwitchTo: undefined,
    })
  })

  it('closes it when switching to another account', () => {
    const {rerender} = render(<App did={mockDid} />)
    act(() => controls.setShowLoggedOut(true))

    mockDid = 'did:plc:other'
    rerender(<App did={mockDid} />)

    expect(view.showLoggedOut).toBe(false)
  })
})
