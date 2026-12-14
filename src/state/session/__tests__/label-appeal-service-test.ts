import {describe, expect, it} from '@jest/globals'

import {
  BLACKSKY_MOD_SERVICE,
  BLUESKY_MOD_LABELER,
  getLabelAppealService,
} from '../additional-moderation-authorities'

const OTHER_LABELER = 'did:plc:otherlabeler'
const ACCOUNT = 'did:plc:someaccount'
const POST = `at://${ACCOUNT}/app.bsky.feed.post/3kabc`

describe('getLabelAppealService', () => {
  it.each(['!takedown', '!suspend'])(
    'sends a mirrored Bluesky %s appeal to Blacksky moderation',
    val => {
      expect(
        getLabelAppealService({src: BLUESKY_MOD_LABELER, uri: ACCOUNT, val}),
      ).toBe(BLACKSKY_MOD_SERVICE)
    },
  )

  it.each(['porn', '!hide', '!warn', 'spam'])(
    'sends other Bluesky labels (%s) to Bluesky',
    val => {
      expect(
        getLabelAppealService({src: BLUESKY_MOD_LABELER, uri: ACCOUNT, val}),
      ).toBe(`${BLUESKY_MOD_LABELER}#atproto_labeler`)
    },
  )

  it.each(['!takedown', '!suspend', 'spam'])(
    'sends %s from any other labeler to that labeler',
    val => {
      expect(
        getLabelAppealService({src: OTHER_LABELER, uri: ACCOUNT, val}),
      ).toBe(`${OTHER_LABELER}#atproto_labeler`)
    },
  )

  it.each(['!takedown', '!suspend'])(
    'sends a Bluesky %s on a post to Bluesky',
    val => {
      expect(
        getLabelAppealService({src: BLUESKY_MOD_LABELER, uri: POST, val}),
      ).toBe(`${BLUESKY_MOD_LABELER}#atproto_labeler`)
    },
  )
})
