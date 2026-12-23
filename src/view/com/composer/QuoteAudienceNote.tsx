import {useLingui} from '@lingui/react/macro'

import {sanitizeHandle} from '#/lib/strings/handles'
import {useResolveLinkQuery} from '#/state/queries/resolve-link'
import {useSession} from '#/state/session'
import {atoms as a, useTheme} from '#/alf'
import {TapForNote} from '#/components/audience/TapForNote'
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
    <TapForNote
      testID="quoteAudienceNote"
      label={label}
      note={note}
      showAfter={1000}>
      {text}
    </TapForNote>
  )
}
