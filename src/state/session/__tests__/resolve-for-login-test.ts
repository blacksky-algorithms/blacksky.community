import {beforeEach, describe, expect, it, jest} from '@jest/globals'

const mockAppviewCall = jest.fn<(...args: unknown[]) => Promise<unknown>>()
const mockPdsCall = jest.fn<(...args: unknown[]) => Promise<unknown>>()

jest.mock('#/lib/lexClient', () => ({
  createServiceClient: (service: string) => ({
    call:
      service === 'https://blacksky.app'
        ? (...args: unknown[]) => mockPdsCall(...args)
        : (...args: unknown[]) => mockAppviewCall(...args),
  }),
}))

import {
  AccountTakendownError,
  resolveDeactivatedHandle,
} from '../resolveForLogin'

const DID = 'did:plc:alice'

describe('resolveDeactivatedHandle', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockAppviewCall.mockResolvedValue({did: DID})
  })

  it('throws AccountTakendownError with the service that reported it', async () => {
    mockPdsCall.mockResolvedValue({active: false, status: 'takendown'})

    const error = await resolveDeactivatedHandle('alice.blacksky.app').catch(
      (e: unknown) => e,
    )

    expect(error).toBeInstanceOf(AccountTakendownError)
    expect(error).toMatchObject({
      service: 'https://blacksky.app',
      message: 'Account has been taken down',
    })
  })

  it('throws a plain error for a suspended account', async () => {
    mockPdsCall.mockResolvedValue({active: false, status: 'suspended'})

    const error = await resolveDeactivatedHandle('alice.blacksky.app').catch(
      (e: unknown) => e,
    )

    expect(error).not.toBeInstanceOf(AccountTakendownError)
    expect(error).toMatchObject({message: 'Account has been suspended'})
  })

  it('returns the did for a deactivated account', async () => {
    mockPdsCall.mockResolvedValue({active: false, status: 'deactivated'})

    await expect(resolveDeactivatedHandle('alice.blacksky.app')).resolves.toBe(
      DID,
    )
  })
})
