import {useMemo, useState} from 'react'
import {View} from 'react-native'
import {Trans, useLingui} from '@lingui/react/macro'

import {type CloseFriendChoice, MAX_CLOSE_FRIENDS} from '#/lib/api/audience'
import {SpacePermissionError} from '#/lib/api/space-write'
import {useDebouncedValue} from '#/lib/hooks/useDebouncedValue'
import {useInitialNumToRender} from '#/lib/hooks/useInitialNumToRender'
import {sanitizeDisplayName} from '#/lib/strings/display-names'
import {cleanError} from '#/lib/strings/errors'
import {sanitizeHandle} from '#/lib/strings/handles'
import {
  useChooseCloseFriendsMutation,
  useCloseFriendsQuery,
} from '#/state/queries/audience'
import {List} from '#/view/com/util/List'
import {UserAvatar} from '#/view/com/util/UserAvatar'
import {atoms as a, useTheme} from '#/alf'
import {Button, ButtonText} from '#/components/Button'
import * as Dialog from '#/components/Dialog'
import {SearchInput} from '#/components/forms/SearchInput'
import * as Toggle from '#/components/forms/Toggle'
import {PeopleRemove2_Stroke1_Corner0_Rounded as PeopleRemoveIcon} from '#/components/icons/PeopleRemove2'
import {ListFooter, ListMaybePlaceholder} from '#/components/Lists'
import * as Toast from '#/components/Toast'
import {Text} from '#/components/Typography'

const keyExtractor = (item: CloseFriendChoice) => item.actor.did

/**
 * The signed-in account's mutuals, each with a box to choose them as a close
 * friend. A change is saved as it is made.
 */
export function CloseFriendsPicker({inDialog}: {inDialog?: boolean}) {
  const {t: l} = useLingui()
  const t = useTheme()
  const initialNumToRender = useInitialNumToRender()
  const [search, setSearch] = useState('')
  const q = useDebouncedValue(search.trim(), 300)
  // The count comes with the first page of the whole list, not of a search.
  const {data: everyone} = useCloseFriendsQuery()
  const {
    data,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    error,
    refetch,
  } = useCloseFriendsQuery(q)
  const {mutate: choose, isPending} = useChooseCloseFriendsMutation()
  const [isPTRing, setIsPTRing] = useState(false)
  const choices = useMemo(
    () => data?.pages.flatMap(page => page.mutuals) ?? [],
    [data],
  )
  const room = MAX_CLOSE_FRIENDS - (everyone?.pages[0]?.count ?? 0)
  const unchosen = choices.filter(choice => !choice.closeFriend)

  const save = (changed: CloseFriendChoice[], closeFriend: boolean) => {
    const within = closeFriend ? changed.slice(0, Math.max(room, 0)) : changed
    if (within.length < changed.length) {
      Toast.show(
        l`You can have up to ${MAX_CLOSE_FRIENDS} close friends. Remove someone to add more.`,
        {type: 'info'},
      )
    }
    if (within.length === 0) return
    choose(
      {choices: within, closeFriend},
      {
        onError: e =>
          Toast.show(
            e instanceof SpacePermissionError
              ? l`Close Friends needs a permission this sign-in doesn't have yet. Sign out and sign in again to allow it.`
              : cleanError(e),
            {type: 'error'},
          ),
      },
    )
  }

  const onRefresh = async () => {
    setIsPTRing(true)
    await refetch().catch(() => {})
    setIsPTRing(false)
  }
  const onEndReached = () => {
    if (isFetchingNextPage || !hasNextPage || error) return
    void fetchNextPage().catch(() => {})
  }

  const renderItem = ({item}: {item: CloseFriendChoice}) => (
    <CloseFriendRow
      choice={item}
      onChange={closeFriend => save([item], closeFriend)}
    />
  )

  const header = (
    <View style={[a.px_lg, a.pt_sm, a.gap_md]}>
      {inDialog && <DialogTitle />}
      <SearchInput
        testID="closeFriendsSearchInput"
        label={l`Search mutuals`}
        placeholder={l`Search mutuals`}
        value={search}
        onChangeText={setSearch}
        onClearText={() => setSearch('')}
      />
      <View style={[a.flex_row, a.align_center, a.justify_between]}>
        <Text style={[a.text_md, a.font_bold]}>
          {q ? <Trans>Results</Trans> : <Trans>Suggestions</Trans>}
        </Text>
        <Button
          testID="closeFriendsSelectAll"
          label={l`Select all`}
          size="tiny"
          variant="ghost"
          color="secondary"
          disabled={isPending || unchosen.length === 0}
          onPress={() => save(unchosen, true)}>
          <ButtonText>
            <Trans>Select All</Trans>
          </ButtonText>
        </Button>
      </View>
      <Text style={[a.text_sm, t.atoms.text_contrast_medium]}>
        <Trans>
          Only mutuals can be close friends. Changes save immediately.
        </Trans>
      </Text>
    </View>
  )

  const ListComponent = inDialog ? Dialog.InnerFlatList : List
  return (
    <ListComponent
      testID="closeFriendsList"
      data={choices}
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
        <Trans>Close friends</Trans>
      </Text>
      <Button
        testID="closeFriendsDoneButton"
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

function CloseFriendRow({
  choice,
  onChange,
}: {
  choice: CloseFriendChoice
  onChange: (closeFriend: boolean) => void
}) {
  const {t: l} = useLingui()
  const t = useTheme()
  const {actor} = choice
  const handle = sanitizeHandle(actor.handle, '@')
  const name = sanitizeDisplayName(actor.displayName || actor.handle)
  return (
    <Toggle.Item
      name={actor.did}
      label={l`Close friend: ${name}`}
      value={choice.closeFriend}
      onChange={onChange}
      style={[a.px_lg, a.py_md, a.gap_md, a.align_start]}>
      <UserAvatar size={40} avatar={actor.avatar} type="user" />
      <View style={[a.flex_1, a.gap_2xs]}>
        <Text
          emoji
          numberOfLines={1}
          style={[a.text_md, a.font_bold, a.leading_snug]}>
          {name}
        </Text>
        <Text
          numberOfLines={1}
          style={[a.text_sm, a.leading_snug, t.atoms.text_contrast_medium]}>
          {handle}
        </Text>
        {actor.description ? (
          <Text emoji numberOfLines={2} style={[a.text_sm, a.leading_snug]}>
            {actor.description}
          </Text>
        ) : null}
      </View>
      <Toggle.Checkbox />
    </Toggle.Item>
  )
}
