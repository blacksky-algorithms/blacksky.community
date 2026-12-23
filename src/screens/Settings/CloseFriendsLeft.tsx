import {useMemo, useState} from 'react'
import {View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {useInitialNumToRender} from '#/lib/hooks/useInitialNumToRender'
import {
  type CommonNavigatorParams,
  type NativeStackScreenProps,
} from '#/lib/routes/types'
import {sanitizeDisplayName} from '#/lib/strings/display-names'
import {cleanError} from '#/lib/strings/errors'
import {sanitizeHandle} from '#/lib/strings/handles'
import {
  useCloseFriendsLeftQuery,
  useLeaveCloseFriendsMutation,
} from '#/state/queries/audience'
import {List} from '#/view/com/util/List'
import {UserAvatar} from '#/view/com/util/UserAvatar'
import {NotFoundScreen} from '#/view/screens/NotFound'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonIcon, ButtonText} from '#/components/Button'
import {PeopleRemove2_Stroke1_Corner0_Rounded as PeopleRemoveIcon} from '#/components/icons/PeopleRemove2'
import * as Layout from '#/components/Layout'
import {ListFooter, ListMaybePlaceholder} from '#/components/Lists'
import {Loader} from '#/components/Loader'
import * as Toast from '#/components/Toast'
import {Text} from '#/components/Typography'
import {useAnalytics} from '#/analytics'
import {type app} from '#/lexicons'

const keyExtractor = (actor: app.bsky.actor.defs.ProfileView) => actor.did

type Props = NativeStackScreenProps<CommonNavigatorParams, 'CloseFriendsLeft'>
export function CloseFriendsLeftScreen(_props: Props) {
  const ax = useAnalytics()
  return ax.features.enabled(ax.features.AudienceMutualsEnable) ? (
    <CloseFriendsLeft />
  ) : (
    <NotFoundScreen />
  )
}

function CloseFriendsLeft() {
  const {t: l} = useLingui()
  const initialNumToRender = useInitialNumToRender()
  const {
    data,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    error,
    refetch,
  } = useCloseFriendsLeftQuery()
  const {
    mutate: leave,
    isPending,
    variables: changing,
  } = useLeaveCloseFriendsMutation()
  const [isPTRing, setIsPTRing] = useState(false)
  const actors = useMemo(
    () => data?.pages.flatMap(page => page.actors) ?? [],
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
  const onRejoin = (actor: app.bsky.actor.defs.ProfileView) =>
    leave(
      {owner: actor.did, left: false},
      {
        onSuccess: () =>
          Toast.show(
            l`${sanitizeHandle(actor.handle, '@')} can add you to Close Friends again`,
          ),
        onError: e => Toast.show(cleanError(e), {type: 'error'}),
      },
    )

  return (
    <Layout.Screen testID="closeFriendsLeftScreen">
      <Layout.Header.Outer>
        <Layout.Header.BackButton />
        <Layout.Header.Content>
          <Layout.Header.TitleText>
            <Trans>Close Friends lists you left</Trans>
          </Layout.Header.TitleText>
        </Layout.Header.Content>
        <Layout.Header.Slot />
      </Layout.Header.Outer>
      {actors.length < 1 ? (
        <ListMaybePlaceholder
          isLoading={isLoading}
          isError={!!error}
          emptyType="results"
          emptyMessage={l`You haven't removed yourself from anyone's Close Friends. If you do, they can't add you back until you allow it here.`}
          errorMessage={cleanError(error)}
          onRetry={error ? refetch : undefined}
          sideBorders={false}
          useEmptyState={true}
          emptyStateIcon={PeopleRemoveIcon}
        />
      ) : (
        <List
          data={actors}
          renderItem={({item}: {item: app.bsky.actor.defs.ProfileView}) => (
            <LeftRow
              actor={item}
              isPending={isPending && changing?.owner === item.did}
              onRejoin={() => onRejoin(item)}
            />
          )}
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

function LeftRow({
  actor,
  isPending,
  onRejoin,
}: {
  actor: app.bsky.actor.defs.ProfileView
  isPending: boolean
  onRejoin: () => void
}) {
  const {t: l} = useLingui()
  const t = useTheme()
  const handle = sanitizeHandle(actor.handle, '@')
  return (
    <View
      testID="closeFriendsLeftRow"
      style={[a.flex_row, a.align_center, a.gap_md, a.px_lg, a.py_md]}>
      <UserAvatar size={40} avatar={actor.avatar} type="user" />
      <View style={[a.flex_1, a.gap_2xs]}>
        <Text
          emoji
          numberOfLines={1}
          style={[a.text_md, a.font_bold, a.leading_snug]}>
          {sanitizeDisplayName(actor.displayName || actor.handle)}
        </Text>
        <Text
          numberOfLines={1}
          style={[a.text_sm, a.leading_snug, t.atoms.text_contrast_medium]}>
          {handle}
        </Text>
      </View>
      <Button
        testID="closeFriendsRejoinButton"
        label={l`Let ${handle} add you to Close Friends again`}
        size="small"
        color="secondary"
        disabled={isPending}
        onPress={onRejoin}>
        <ButtonText>
          <Trans>Allow again</Trans>
        </ButtonText>
        {isPending && <ButtonIcon icon={Loader} />}
      </Button>
    </View>
  )
}
