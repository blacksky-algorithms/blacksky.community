import {memo, useCallback} from 'react'
import {type StyleProp, View, type ViewStyle} from 'react-native'
import {type ModerationDecision} from '@bsky/sdk/moderation'
import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {useQueryClient} from '@tanstack/react-query'

import {makeProfileLink} from '#/lib/routes/links'
import {forceLTR} from '#/lib/strings/bidi'
import {NON_BREAKING_SPACE} from '#/lib/strings/constants'
import {
  hasVisibleCharacters,
  sanitizeDisplayName,
} from '#/lib/strings/display-names'
import {sanitizeHandle} from '#/lib/strings/handles'
import {niceDate} from '#/lib/strings/time'
import {useProfileShadow} from '#/state/cache/profile-shadow'
import {unstableCacheProfileView} from '#/state/queries/profile'
import {atoms as a, useTheme, web} from '#/alf'
import {isMarkedBesideName} from '#/components/audience/CloseFriendsAvatarMark'
import {AudienceIndicator, audienceOf} from '#/components/AudienceBadge'
import {WebOnlyInlineLinkText} from '#/components/Link'
import {ProfileBadges} from '#/components/ProfileBadges'
import {ProfileHoverCard} from '#/components/ProfileHoverCard'
import {Text} from '#/components/Typography'
import {IS_ANDROID} from '#/env'
import {useActorStatus} from '#/features/liveNow'
import {type app} from '#/lexicons'
import {TimeElapsed} from './TimeElapsed'
import {PreviewableUserAvatar} from './UserAvatar'

interface PostMetaOpts {
  author: app.bsky.actor.defs.ProfileViewBasic
  moderation: ModerationDecision | undefined
  postHref: string
  timestamp: string
  linkDisabled?: boolean
  showAvatar?: boolean
  avatarSize?: number
  onOpenAuthor?: () => void
  style?: StyleProp<ViewStyle>
  /** The post, so that one for someone's audience is marked. */
  post?: {uri: string; viewer?: unknown}
  /** The size of the author's avatar drawn beside this, which carries the mark for close friends when it is large enough. */
  authorAvatarSize?: number
  /** Puts the handle on a line of its own under the name and time, as a feed row does. */
  handleBelow?: boolean
}

let PostMeta = (opts: PostMetaOpts): React.ReactNode => {
  const t = useTheme()
  const {i18n, _} = useLingui()

  const author = useProfileShadow(opts.author)
  const displayName = author.displayName || author.handle
  const handle = author.handle
  const profileLink = makeProfileLink(author)
  const queryClient = useQueryClient()
  const onOpenAuthor = opts.onOpenAuthor
  const onBeforePressAuthor = useCallback(() => {
    unstableCacheProfileView(queryClient, author)
    onOpenAuthor?.()
  }, [queryClient, author, onOpenAuthor])
  const onBeforePressPost = useCallback(() => {
    unstableCacheProfileView(queryClient, author)
  }, [queryClient, author])

  const timestampLabel = niceDate(i18n, opts.timestamp)
  const {isActive: live} = useActorStatus(author)

  const MaybeLinkText = opts.linkDisabled ? Text : WebOnlyInlineLinkText
  const sanitizedName = sanitizeDisplayName(
    displayName,
    opts.moderation?.ui('displayName'),
  )
  // A name that moderation hides, or that shows nothing, would leave the first line empty.
  const name =
    opts.handleBelow && !hasVisibleCharacters(sanitizedName)
      ? sanitizeHandle(handle)
      : sanitizedName
  const audience = opts.post && audienceOf({...opts.post, author: opts.author})

  const line = (
    <View
      style={[
        a.flex_row,
        a.align_center,
        a.gap_xs,
        !opts.handleBelow && [a.flex_1, a.pb_xs, a.z_20, opts.style],
      ]}>
      {opts.showAvatar && (
        <View style={[a.self_center, a.mr_2xs]}>
          <PreviewableUserAvatar
            size={opts.avatarSize || 16}
            profile={author}
            moderation={opts.moderation?.ui('avatar')}
            type={author.associated?.labeler ? 'labeler' : 'user'}
            live={live}
            hideLiveBadge
            disableNavigation={opts.linkDisabled}
          />
        </View>
      )}
      <View style={[a.flex_row, a.align_end, a.flex_shrink]}>
        <ProfileHoverCard did={author.did}>
          <View style={[a.flex_row, a.align_end, a.flex_shrink]}>
            <MaybeLinkText
              emoji
              numberOfLines={1}
              to={profileLink}
              label={_(msg`View profile`)}
              disableMismatchWarning
              onPress={opts.linkDisabled ? undefined : onBeforePressAuthor}
              style={[
                a.text_md,
                a.font_semi_bold,
                t.atoms.text,
                a.leading_tight,
                opts.handleBelow
                  ? a.flex_shrink
                  : [a.flex_shrink_0, {maxWidth: '70%'}],
                web({direction: 'ltr', unicodeBidi: 'isolate'}),
              ]}>
              {forceLTR(name)}
            </MaybeLinkText>
            <ProfileBadges
              profile={author}
              size="sm"
              style={[a.pl_2xs, a.self_center]}
            />
            {isMarkedBesideName(
              audience,
              opts.showAvatar ? 0 : opts.authorAvatarSize,
            ) && (
              <View style={[a.pl_xs, a.self_center]}>
                <AudienceIndicator {...audience} />
              </View>
            )}
            {!opts.handleBelow && (
              <MaybeLinkText
                emoji
                numberOfLines={1}
                to={profileLink}
                label={_(msg`View profile`)}
                disableMismatchWarning
                disableUnderline
                onPress={opts.linkDisabled ? undefined : onBeforePressAuthor}
                style={[
                  a.text_md,
                  t.atoms.text_contrast_medium,
                  a.leading_tight,
                  {flexShrink: 10},
                ]}>
                {NON_BREAKING_SPACE + sanitizeHandle(handle, '@')}
              </MaybeLinkText>
            )}
          </View>
        </ProfileHoverCard>

        <TimeElapsed timestamp={opts.timestamp}>
          {({timeElapsed}) => (
            <MaybeLinkText
              to={opts.postHref}
              label={timestampLabel}
              title={timestampLabel}
              disableMismatchWarning
              disableUnderline
              onPress={opts.linkDisabled ? undefined : onBeforePressPost}
              style={[
                a.pl_xs,
                a.text_md,
                a.leading_tight,
                IS_ANDROID && a.flex_grow,
                a.text_right,
                t.atoms.text_contrast_medium,
                web({
                  whiteSpace: 'nowrap',
                }),
              ]}>
              {!IS_ANDROID && (
                <Text
                  style={[
                    a.text_md,
                    a.leading_tight,
                    t.atoms.text_contrast_medium,
                  ]}
                  accessible={false}>
                  &middot;{' '}
                </Text>
              )}
              {timeElapsed}
            </MaybeLinkText>
          )}
        </TimeElapsed>
      </View>
    </View>
  )
  if (!opts.handleBelow) return line

  return (
    <View style={[a.flex_1, a.pb_xs, a.z_20, opts.style]}>
      {line}
      <View style={[a.flex_row]}>
        <ProfileHoverCard did={author.did}>
          <MaybeLinkText
            emoji
            numberOfLines={1}
            to={profileLink}
            label={_(msg`View profile`)}
            disableMismatchWarning
            disableUnderline
            onPress={opts.linkDisabled ? undefined : onBeforePressAuthor}
            style={[
              a.text_sm,
              a.leading_snug,
              a.flex_shrink,
              t.atoms.text_contrast_medium,
            ]}>
            {sanitizeHandle(handle, '@')}
          </MaybeLinkText>
        </ProfileHoverCard>
      </View>
    </View>
  )
}
PostMeta = memo(PostMeta)
export {PostMeta}
