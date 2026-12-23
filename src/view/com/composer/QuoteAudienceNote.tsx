import {useEffect, useState} from 'react'
import {Pressable} from 'react-native'
import {useLingui} from '@lingui/react/macro'

import {sanitizeHandle} from '#/lib/strings/handles'
import {useResolveLinkQuery} from '#/state/queries/resolve-link'
import {useSession} from '#/state/session'
import {atoms as a, useTheme} from '#/alf'
import * as Tooltip from '#/components/Tooltip'
import {Text} from '#/components/Typography'

/**
 * Says which audience a quote post goes to. When the quoted author is outside
 * that audience, a note that they will see the quote too shows once the
 * composer has opened.
 */
export function QuoteAudienceNote({
  quoteUri,
  isCloseFriends,
}: {
  quoteUri: string
  isCloseFriends: boolean
}) {
  const {t: l} = useLingui()
  const t = useTheme()
  const {currentAccount} = useSession()
  const {data} = useResolveLinkQuery(quoteUri)
  const author =
    data?.type === 'record' && data.kind === 'post'
      ? data.view.author
      : undefined
  const isMutual = !!author?.viewer?.following && !!author.viewer.followedBy
  // A mutual sees a Mutuals post anyway. Who the author's close friends are is not known here.
  const quotedHandle =
    author &&
    author.did !== currentAccount?.did &&
    (isCloseFriends || !isMutual)
      ? sanitizeHandle(author.handle, '@')
      : undefined
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!quotedHandle) return
    const timeout = setTimeout(() => setVisible(true), 1000)
    return () => clearTimeout(timeout)
  }, [quotedHandle])
  useEffect(() => () => setVisible(false), [])

  const label = isCloseFriends
    ? l`Posting to Close Friends`
    : l`Posting to Mutuals`
  const text = (
    <Text
      testID="quoteAudienceLabel"
      style={[a.text_sm, a.font_semi_bold, t.atoms.text_contrast_medium]}>
      {label}
    </Text>
  )
  if (!quotedHandle) return text

  const note = isCloseFriends
    ? l`Your close friends and ${quotedHandle} will see your quote post`
    : l`Your mutuals and ${quotedHandle} will see your quote post`
  return (
    <Tooltip.Outer
      visible={visible}
      onVisibleChange={setVisible}
      position="top">
      <Tooltip.Target>
        <Pressable
          testID="quoteAudienceNote"
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={note}
          hitSlop={8}
          onPress={() => setVisible(v => !v)}>
          {text}
        </Pressable>
      </Tooltip.Target>
      <Tooltip.BubbleText label={note}>{note}</Tooltip.BubbleText>
    </Tooltip.Outer>
  )
}
