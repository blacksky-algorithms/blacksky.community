import {namesSpace, withoutLinks} from '#/analytics/metrics/private'
import {type app} from '#/lexicons'

export type VideoEmbedInnerWebProps = {
  embed: app.bsky.embed.video.View
  active: boolean
  setActive: () => void
  onScreen: boolean
  lastKnownTime: React.RefObject<number | undefined>
  onPlaybackStart: (autoplay: boolean) => void
  onPlaybackProgress: (progressSeconds: number) => void
  onPlaybackStateChange: (state: 'playing' | 'paused' | 'buffering') => void
  onPlaybackEnd: () => void
}

export class HLSUnsupportedError extends Error {
  constructor() {
    super('HLS is not supported')
  }
}

export class VideoNotFoundError extends Error {
  constructor() {
    super('Video not found')
  }
}

/**
 * Fatal hls.js playback error. `detail` is the hls.js error details code
 * (e.g. bufferAppendError), which buckets failures more usefully than the
 * error message.
 */
export class HLSFatalError extends Error {
  detail: string
  type: string
  diagnostics: Record<string, unknown>
  constructor({
    detail,
    type,
    cause,
    diagnostics,
  }: {
    detail: string
    type: string
    cause: Error
    diagnostics: Record<string, unknown>
  }) {
    // The link to a private post's video works for whoever holds it, so
    // neither it nor a message that may quote it goes into an error report.
    const isPrivate = namesSpace(diagnostics.playlist)
    super(isPrivate ? detail : cause.message, isPrivate ? undefined : {cause})
    this.detail = detail
    this.type = type
    this.diagnostics = isPrivate ? withoutLinks(diagnostics) : diagnostics
  }
}
