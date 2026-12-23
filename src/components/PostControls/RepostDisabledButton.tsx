import {useEffect, useState} from 'react'
import {useLingui} from '@lingui/react/macro'

import {useTheme} from '#/alf'
import {useOnScreenBlur} from '#/components/hooks/useOnScreenBlur'
import {Repost_Stroke2_Corner3_Rounded as RepostIcon} from '#/components/icons/Repost'
import * as Tooltip from '#/components/Tooltip'
import {PostControlButton, PostControlButtonIcon} from './PostControlButton'

/** Stands in for the repost button on a post that can be neither reposted nor quoted. */
export function RepostDisabledButton({big}: {big?: boolean}) {
  const t = useTheme()
  const {t: l} = useLingui()
  const [visible, setVisible] = useState(false)
  const label = l`Reposts disabled`

  useEffect(() => () => setVisible(false), [])
  useOnScreenBlur(() => setVisible(false))

  return (
    <Tooltip.Outer
      visible={visible}
      onVisibleChange={setVisible}
      position="top">
      <Tooltip.Target>
        <PostControlButton
          testID="repostDisabledBtn"
          big={big}
          label={label}
          onPress={() => setVisible(v => !v)}>
          <PostControlButtonIcon
            icon={RepostIcon}
            style={{color: t.palette.contrast_300}}
          />
        </PostControlButton>
      </Tooltip.Target>
      <Tooltip.BubbleText label={label}>{label}</Tooltip.BubbleText>
    </Tooltip.Outer>
  )
}
