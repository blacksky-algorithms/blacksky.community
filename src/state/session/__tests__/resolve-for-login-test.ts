import {LexError, XrpcResponseError} from '@atproto/lex'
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

import {com} from '#/lexicons'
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

  it('throws AccountTakendownError for a taken-down repo', async () => {
    mockPdsCall.mockResolvedValue({active: false, status: 'takendown'})

    await expect(
      resolveDeactivatedHandle('alice.blacksky.app'),
    ).rejects.toBeInstanceOf(AccountTakendownError)
  })

  it('returns the did when the PDS answers 400 RepoNotFound', async () => {
    mockPdsCall.mockRejectedValue(
      new XrpcResponseError(
        com.atproto.sync.getRepoStatus.main,
        new Response(null, {status: 400}),
        {
          encoding: 'application/json',
          body: {error: 'RepoNotFound', message: 'Could not find repo'},
        },
      ),
    )

    await expect(resolveDeactivatedHandle('alice.example.com')).resolves.toBe(
      DID,
    )
  })

  it('detects a takedown when the handle no longer resolves', async () => {
    mockAppviewCall.mockRejectedValue(new Error('Unable to resolve handle'))
    mockPdsCall.mockRejectedValue(
      new LexError('RepoTakendown', 'Repo has been takendown'),
    )

    await expect(
      resolveDeactivatedHandle('alice.blacksky.app'),
    ).rejects.toBeInstanceOf(AccountTakendownError)
    expect(mockPdsCall).toHaveBeenCalledWith(com.atproto.repo.describeRepo, {
      repo: 'alice.blacksky.app',
    })
  })

  it('reports an unresolvable handle the PDS does not know', async () => {
    mockAppviewCall.mockRejectedValue(new Error('Unable to resolve handle'))
    mockPdsCall.mockRejectedValue(
      new LexError('RepoNotFound', 'Could not find repo'),
    )

    await expect(resolveDeactivatedHandle('nobody.test')).rejects.toMatchObject(
      {message: 'Unable to resolve handle'},
    )
  })
})
