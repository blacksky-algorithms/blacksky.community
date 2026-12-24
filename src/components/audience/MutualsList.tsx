import {useMemo, useState} from 'react'
import {View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {useDebouncedValue} from '#/lib/hooks/useDebouncedValue'
import {useInitialNumToRender} from '#/lib/hooks/useInitialNumToRender'
import {cleanError} from '#/lib/strings/errors'
import {useModerationOpts} from '#/state/preferences/moderation-opts'
import {useMutualsQuery} from '#/state/queries/audience'
import {ProfileCardWithFollowBtn} from '#/view/com/profile/ProfileCard'
import {List} from '#/view/com/util/List'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import * as Dialog from '#/components/Dialog'
import {SearchInput} from '#/components/forms/SearchInput'
import {PeopleRemove2_Stroke1_Corner0_Rounded as PeopleRemoveIcon} from '#/components/icons/PeopleRemove2'
import {ListFooter, ListMaybePlaceholder} from '#/components/Lists'
import * as ProfileCard from '#/components/ProfileCard'
import {Text} from '#/components/Typography'
import {type app} from '#/lexicons'

const keyExtractor = (item: app.bsky.actor.defs.ProfileView) => item.did

/**
 * The signed-in account's mutuals, each with a button to unfollow them, which
 * takes them out at once.
 */
export function MutualsList({inDialog}: {inDialog?: boolean}) {
  const {t: l} = useLingui()
  const initialNumToRender = useInitialNumToRender()
  const [search, setSearch] = useState('')
  const q = useDebouncedValue(search.trim(), 300)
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

  const renderItem = ({
    item,
    index,
  }: {
    item: app.bsky.actor.defs.ProfileView
    index: number
  }) =>
    inDialog ? (
      <MutualRow profile={item} />
    ) : (
      <ProfileCardWithFollowBtn
        profile={item}
        noBorder={index === 0}
        position={index + 1}
      />
    )

  const header = (
    <View style={[a.px_lg, a.py_sm, a.gap_md]}>
      {inDialog && <DialogTitle />}
      <SearchInput
        testID="mutualsSearchInput"
        label={l`Search mutuals`}
        placeholder={l`Search mutuals`}
        value={search}
        onChangeText={setSearch}
        onClearText={() => setSearch('')}
      />
    </View>
  )

  const ListComponent = inDialog ? Dialog.InnerFlatList : List
  return (
    <ListComponent
      testID="mutualsList"
      data={mutuals}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      ListHeaderComponent={header}
      ListEmptyComponent={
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
      }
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
      desktopFixedHeight={!inDialog}
      initialNumToRender={initialNumToRender}
      windowSize={11}
      sideBorders={false}
    />
  )
}

function DialogTitle() {
  const {t: l} = useLingui()
  const control = Dialog.useDialogContext()
  return (
    <View style={[a.flex_row, a.align_center, a.justify_between]}>
      <Text style={[a.text_xl, a.font_bold]}>
        <Trans>Mutuals</Trans>
      </Text>
      <Button
        testID="mutualsDoneButton"
        label={l`Done`}
        size="small"
        variant="ghost"
        color="primary"
        onPress={() => control.close()}>
        <ButtonText>
          <Trans>Done</Trans>
        </ButtonText>
      </Button>
    </View>
  )
}

/** A mutual in a dialog, where a link to their profile would open behind it. */
function MutualRow({profile}: {profile: app.bsky.actor.defs.ProfileView}) {
  const t = useTheme()
  const moderationOpts = useModerationOpts()
  if (!moderationOpts) return null
  return (
    <View
      testID={`mutualRow-${profile.handle}`}
      style={[a.py_md, a.px_lg, a.border_t, t.atoms.border_contrast_low]}>
      <ProfileCard.Outer>
        <ProfileCard.Header>
          <ProfileCard.Avatar
            profile={profile}
            moderationOpts={moderationOpts}
            disabledPreview
          />
          <ProfileCard.NameAndHandle
            profile={profile}
            moderationOpts={moderationOpts}
          />
          <ProfileCard.FollowButton
            profile={profile}
            moderationOpts={moderationOpts}
            logContext="ProfileCard"
          />
        </ProfileCard.Header>
        <ProfileCard.Labels profile={profile} moderationOpts={moderationOpts} />
        <ProfileCard.Description profile={profile} numberOfLines={2} />
      </ProfileCard.Outer>
    </View>
  )
}
