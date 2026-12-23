import {View} from 'react-native'

import {PreviewableUserAvatar} from '#/view/com/util/UserAvatar'
import {atoms as a} from '#/alf'
import {
  type Audience,
  AudienceBadge,
  AudienceIndicator,
  InteractionLimited,
} from '#/components/AudienceBadge'
import {ArrowShareRight_Stroke2_Corner2_Rounded as ArrowShareRightIcon} from '#/components/icons/ArrowShareRight'
import {Bookmark_Stroke2_Corner0_Rounded as BookmarkIcon} from '#/components/icons/Bookmark'
import {DisabledControlButton} from '#/components/PostControls/DisabledControlButton'
import {RepostDisabledButton} from '#/components/PostControls/RepostDisabledButton'
import {H1, Text} from '#/components/Typography'
import type * as bsky from '#/types/bsky'

const AUTHOR: bsky.profile.AnyProfileView = {
  did: 'did:plc:storybookaudience',
  handle: 'maya.test',
  displayName: 'Maya Johnson',
}
const CLOSE_FRIENDS: Audience = {
  ownerHandle: AUTHOR.handle,
  isCloseFriends: true,
}
const MUTUALS: Audience = {ownerHandle: AUTHOR.handle}

/** How a post says it is for mutuals or for close friends, and the controls it turns off. */
export function AudienceMarks() {
  return (
    <View style={[a.gap_md]}>
      <H1>Audience marks</H1>
      <View style={[a.flex_row, a.align_center, a.gap_2xl, a.py_md]}>
        {[42, 64].map(size => (
          <PreviewableUserAvatar
            key={size}
            size={size}
            profile={AUTHOR}
            audience={CLOSE_FRIENDS}
            disableNavigation
            disableHoverCard
          />
        ))}
        <PreviewableUserAvatar
          size={42}
          profile={AUTHOR}
          audience={MUTUALS}
          disableNavigation
          disableHoverCard
        />
        <View style={[a.flex_row, a.align_center, a.gap_xs]}>
          <Text style={[a.text_md, a.font_semi_bold]}>Maya Johnson</Text>
          <AudienceIndicator {...MUTUALS} />
        </View>
      </View>
      <View style={[a.flex_row, a.align_center, a.gap_md]}>
        <RepostDisabledButton />
        <DisabledControlButton
          testID="storybookBookmarkDisabled"
          label="Saving disabled"
          icon={BookmarkIcon}
        />
        <DisabledControlButton
          testID="storybookShareDisabled"
          label="Sharing disabled"
          icon={ArrowShareRightIcon}
        />
      </View>
      <View style={[a.flex_row, a.align_center, a.gap_md]}>
        <AudienceBadge isReply {...MUTUALS} />
        <AudienceBadge isReply {...CLOSE_FRIENDS} />
        <InteractionLimited isLimitedView {...MUTUALS} />
      </View>
    </View>
  )
}
