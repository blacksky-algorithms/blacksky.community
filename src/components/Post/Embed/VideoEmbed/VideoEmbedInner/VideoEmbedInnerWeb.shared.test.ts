import {HLSFatalError} from './VideoEmbedInnerWeb.shared'

const SPACE = 'at:space/did:plc:alice/community.blacksky.audience/mutuals'
const PRIVATE = `https://video.test/vid/did%3Aplc%3Aalice/bafk/playlist.m3u8?space=${encodeURIComponent(SPACE)}&exp=1&sig=abc`
const PUBLIC = 'https://video.test/vid/did%3Aplc%3Aalice/bafk/playlist.m3u8'

const failure = (playlist: string) =>
  new HLSFatalError({
    detail: 'manifestLoadError',
    type: 'networkError',
    cause: new Error(`HTTP 403 for ${playlist}`),
    diagnostics: {
      hlsError: {detail: 'manifestLoadError', reason: `denied ${playlist}`},
      media: {errorCode: 2, errorMessage: playlist},
      playlist,
    },
  })

describe('HLSFatalError', () => {
  it('reports the failure of a public video in full', () => {
    const error = failure(PUBLIC)

    expect(error.message).toBe(`HTTP 403 for ${PUBLIC}`)
    expect(error.cause).toBeInstanceOf(Error)
    expect(error.diagnostics.playlist).toBe(PUBLIC)
  })

  it('reports the failure of a private video without its link or author', () => {
    const error = failure(PRIVATE)

    expect(error.message).toBe('manifestLoadError')
    expect(error.cause).toBeUndefined()
    expect(error.diagnostics).toEqual({
      hlsError: {detail: 'manifestLoadError'},
      media: {errorCode: 2},
    })
    expect(
      JSON.stringify([error.message, error.diagnostics, error.detail]),
    ).not.toMatch(/video\.test|did|space|sig=/)
  })
})
