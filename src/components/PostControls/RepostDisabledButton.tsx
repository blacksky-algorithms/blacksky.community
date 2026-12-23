import {useLingui} from '@lingui/react/macro'

import {Repost_Stroke2_Corner3_Rounded as RepostIcon} from '#/components/icons/Repost'
import {DisabledControlButton} from './DisabledControlButton'

/** Stands in for the repost button on a post that can be neither reposted nor quoted. */
export function RepostDisabledButton({big}: {big?: boolean}) {
  const {t: l} = useLingui()
  return (
    <DisabledControlButton
      testID="repostDisabledBtn"
      big={big}
      label={l`Reposts disabled`}
      icon={RepostIcon}
    />
  )
}
