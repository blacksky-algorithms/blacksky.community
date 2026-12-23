import {useMemo, useState} from 'react'
import {View} from 'react-native'
import {Plural, Trans, useLingui} from '@lingui/react/macro'

import {useDebouncedValue} from '#/lib/hooks/useDebouncedValue'
import {useInitialNumToRender} from '#/lib/hooks/useInitialNumToRender'
import {
  type CommonNavigatorParams,
  type NativeStackScreenProps,
} from '#/lib/routes/types'
import {cleanError} from '#/lib/strings/errors'
import {useMutualsQuery} from '#/state/queries/audience'
import {ProfileCardWithFollowBtn} from '#/view/com/profile/ProfileCard'
import {List} from '#/view/com/util/List'
import {NotFoundScreen} from '#/view/screens/NotFound'
import {atoms as a} from '#/alf'
import {SearchInput} from '#/components/forms/SearchInput'
import {PeopleRemove2_Stroke1_Corner0_Rounded as PeopleRemoveIcon} from '#/components/icons/PeopleRemove2'
import * as Layout from '#/components/Layout'
import {ListFooter, ListMaybePlaceholder} from '#/components/Lists'
import {useAnalytics} from '#/analytics'
import {type app} from '#/lexicons'

function renderItem({
  item,
  index,
}: {
  item: app.bsky.actor.defs.ProfileView
  index: number
}) {
  return (
    <ProfileCardWithFollowBtn
      key={item.did}
      profile={item}
      noBorder={index === 0}
      position={index + 1}
    />
  )
}

const keyExtractor = (item: app.bsky.actor.defs.ProfileView) => item.did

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
  const {t: l} = useLingui()
  const initialNumToRender = useInitialNumToRender()
  const [search, setSearch] = useState('')
  const q = useDebouncedValue(search.trim(), 300)
  // The count comes with the first page of the whole list, not of a search.
  const {data: everyone} = useMutualsQuery()
  const {
    data,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    error,
    refetch,
  } = useMutualsQuery(q)
  const [isPTRing, setIsPTRing] = useState(false)
  const count = everyone?.pages[0]?.count
  const mutuals = useMemo(
    () => data?.pages.flatMap(page => page.mutuals) ?? [],
    [data],
  )

  const onRefresh = async () => {
    setIsPTRing(true)
    await refetch().catch(() => {})
    setIsPTRing(false)
  }
  const onEndReached = () => {
    if (isFetchingNextPage || !hasNextPage || error) return
    void fetchNextPage().catch(() => {})
  }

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
      <Layout.Center>
        <View style={[a.px_lg, a.py_sm]}>
          <SearchInput
            testID="mutualsSearchInput"
            label={l`Search your mutuals`}
            placeholder={l`Search your mutuals`}
            value={search}
            onChangeText={setSearch}
            onClearText={() => setSearch('')}
          />
        </View>
      </Layout.Center>
      {mutuals.length < 1 ? (
        <ListMaybePlaceholder
          isLoading={isLoading}
          isError={!!error}
          emptyType="results"
          emptyMessage={
            q
              ? l`None of your mutuals match that search`
              : l`You have no mutuals yet. They are the people you follow who follow you back.`
          }
          errorMessage={cleanError(error)}
          onRetry={error ? refetch : undefined}
          sideBorders={false}
          useEmptyState={true}
          emptyStateIcon={PeopleRemoveIcon}
        />
      ) : (
        <List
          data={mutuals}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          refreshing={isPTRing}
          onRefresh={() => void onRefresh()}
          onEndReached={onEndReached}
          onEndReachedThreshold={4}
          ListFooterComponent={
            <ListFooter
              isFetchingNextPage={isFetchingNextPage}
              error={cleanError(error)}
              onRetry={fetchNextPage}
            />
          }
          desktopFixedHeight
          initialNumToRender={initialNumToRender}
          windowSize={11}
          sideBorders={false}
        />
      )}
    </Layout.Screen>
  )
}
