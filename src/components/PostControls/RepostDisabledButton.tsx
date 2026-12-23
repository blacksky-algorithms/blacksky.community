import {useLingui} from '@lingui/react/macro'

import {Repost_Stroke2_Corner3_Rounded as RepostIcon} from '#/components/icons/Repost'
import {DisabledControlButton} from './DisabledControlButton'

/** Stands in for the repost button on a post that can be neither reposted nor quoted. */
export function RepostDisabledButton({
  big,
  count,
}: {
  big?: boolean
  count?: string
}) {
  const {t: l} = useLingui()
  return (
    <DisabledControlButton
      testID="repostDisabledBtn"
      big={big}
      count={count}
      label={l`Reposts disabled`}
      icon={RepostIcon}
    />
  )
}
