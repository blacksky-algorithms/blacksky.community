import {expect, it, jest} from '@jest/globals'

import {
  EmbeddingDisabledError,
  type LinkResolvers,
  resolveLink,
} from '#/lib/api/resolve'

jest.mock('#/lib/media/manip', () => ({downloadAndResize: jest.fn()}))
jest.mock('#/state/gallery', () => ({createComposerImage: jest.fn()}))

const MUTUALS = 'at:space/did:plc:alice/community.blacksky.audience/mutuals'

it('never reads a post for an audience in order to quote it', async () => {
  const call = jest.fn()
  const fetchHandler = jest.fn()
  const client = {call, agent: {fetchHandler}}
  const link = `https://blacksky.community/profile/did:plc:bob/post/3kpost?space=${encodeURIComponent(
    MUTUALS,
  )}`

  await expect(
    resolveLink(
      {appviewClient: client, chatClient: client} as unknown as LinkResolvers,
      link,
    ),
  ).rejects.toBeInstanceOf(EmbeddingDisabledError)

  expect(call).not.toHaveBeenCalled()
  expect(fetchHandler).not.toHaveBeenCalled()
})
