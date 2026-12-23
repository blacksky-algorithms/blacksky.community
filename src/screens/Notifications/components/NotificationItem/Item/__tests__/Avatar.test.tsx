import {render} from '@testing-library/react-native'

jest.mock('@bsky/sdk/moderation', () => ({
  moderateProfile: () => ({ui: () => ({})}),
}))
jest.mock('#/state/preferences/moderation-opts', () => ({
  useModerationOpts: () => undefined,
}))
jest.mock('#/view/com/util/UserAvatar', () => {
  const {View} = require('react-native')
  return {
    PreviewableUserAvatar: (props: object) => (
      <View testID="avatar" {...props} />
    ),
  }
})
jest.mock('#/alf', () => ({
  atoms: new Proxy({}, {get: () => ({})}),
  useTheme: () => ({palette: {}}),
}))
jest.mock('#/components/icons/BellRinging', () => ({}))
jest.mock('#/components/icons/common', () => ({sizes: {}}))
jest.mock('#/components/icons/Heart2', () => ({}))
jest.mock('#/components/icons/LikeRepost', () => ({}))
jest.mock('#/components/icons/Person', () => ({}))
jest.mock('#/components/icons/Repost', () => ({}))
jest.mock('#/components/Skeleton', () => ({}))
jest.mock('../avatarRow', () => ({PREVIEW_AVATAR_SIZE: 32}))
jest.mock('../Root', () => ({useItemBackgroundColor: () => '#000'}))

import {Avatar} from '../Avatar'

const profile = {did: 'did:plc:alice', handle: 'alice.test'} as const

describe('Item.Avatar', () => {
  it('keeps the close friends border on a notification about a post for close friends', () => {
    const {getByTestId} = render(<Avatar profile={profile} closeFriends />)

    expect(getByTestId('avatar').props).toMatchObject({
      closeFriends: true,
      hideLiveBadge: true,
    })
  })

  it('draws no such border otherwise', () => {
    const {getByTestId} = render(<Avatar profile={profile} />)

    expect(getByTestId('avatar').props.closeFriends).toBeUndefined()
  })
})
