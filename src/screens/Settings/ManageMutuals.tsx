import {Plural, Trans} from '@lingui/react/macro'

import {
  type CommonNavigatorParams,
  type NativeStackScreenProps,
} from '#/lib/routes/types'
import {useMutualsQuery} from '#/state/queries/audience'
import {NotFoundScreen} from '#/view/screens/NotFound'
import {MutualsList} from '#/components/audience/MutualsList'
import * as Layout from '#/components/Layout'
import {useAnalytics} from '#/analytics'

type Props = NativeStackScreenProps<CommonNavigatorParams, 'ManageMutuals'>
export function ManageMutualsScreen(_props: Props) {
  const ax = useAnalytics()
  return ax.features.enabled(ax.features.AudienceMutualsEnable) ? (
    <ManageMutuals />
  ) : (
    <NotFoundScreen />
  )
}

function ManageMutuals() {
  // The count comes with the first page of the whole list, not of a search.
  const {data: everyone} = useMutualsQuery()
  const count = everyone?.pages[0]?.count

  return (
    <Layout.Screen testID="manageMutualsScreen">
      <Layout.Header.Outer>
        <Layout.Header.BackButton />
        <Layout.Header.Content>
          <Layout.Header.TitleText>
            <Trans>Manage Mutuals</Trans>
          </Layout.Header.TitleText>
          {count !== undefined && (
            <Layout.Header.SubtitleText>
              <Plural value={count} one="# Mutual" other="# Mutuals" />
            </Layout.Header.SubtitleText>
          )}
        </Layout.Header.Content>
        <Layout.Header.Slot />
      </Layout.Header.Outer>
      <MutualsList />
    </Layout.Screen>
  )
}
