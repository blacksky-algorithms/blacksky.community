import {BLACKSKY_MOD_SERVICE} from '#/state/session/additional-moderation-authorities'
import {BLUESKY_MOD_DID, getLabelAppealService} from '../profile-status'

const OTHER_LABELER = 'did:plc:otherlabeler'
const ACCOUNT = 'did:plc:someaccount'
const POST = `at://${ACCOUNT}/app.bsky.feed.post/3kabc`

describe('getLabelAppealService', () => {
  it.each(['!takedown', '!suspend'])(
    'sends an account-level Bluesky %s appeal to Blacksky moderation',
    val => {
      expect(
        getLabelAppealService({src: BLUESKY_MOD_DID, uri: ACCOUNT, val}),
      ).toBe(BLACKSKY_MOD_SERVICE)
    },
  )

  it('sends other Bluesky labels to Bluesky', () => {
    expect(
      getLabelAppealService({src: BLUESKY_MOD_DID, uri: ACCOUNT, val: 'spam'}),
    ).toBe(`${BLUESKY_MOD_DID}#atproto_labeler`)
  })

  it('sends a Bluesky !takedown on a post to Bluesky', () => {
    expect(
      getLabelAppealService({
        src: BLUESKY_MOD_DID,
        uri: POST,
        val: '!takedown',
      }),
    ).toBe(`${BLUESKY_MOD_DID}#atproto_labeler`)
  })

  it('sends any other labeler’s !takedown to that labeler', () => {
    expect(
      getLabelAppealService({
        src: OTHER_LABELER,
        uri: ACCOUNT,
        val: '!takedown',
      }),
    ).toBe(`${OTHER_LABELER}#atproto_labeler`)
  })
})
