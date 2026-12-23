import {EventEmitter} from 'eventemitter3'

import {audienceOwnerOf, isCloseFriendsUri} from '#/lib/api/audience'

const CHANGED = 'changed'
const emitter = new EventEmitter()
/** Who left each owner's audience since this account's posts were loaded. */
const left = new Map<string, string>()
/** Who left each owner's close friends, and so still sees what is for mutuals. */
const leftCloseFriends = new Map<string, string>()

const record = (
  among: Map<string, string>,
  viewer: string,
  owner: string,
  gone: boolean,
) => {
  if (gone === (among.get(owner) === viewer)) return
  if (gone) among.set(owner, viewer)
  else among.delete(owner)
  emitter.emit(CHANGED)
}

/**
 * Records that `viewer` stopped, or started again, being one of `owner`'s mutuals.
 * Posts already loaded are hidden at once, since only a fresh load asks who may see them.
 */
export function setAudienceLeft(viewer: string, owner: string, gone: boolean) {
  record(left, viewer, owner, gone)
}

/** Records that `viewer` took themselves off `owner`'s close friends, or undid that. */
export function setCloseFriendsLeft(
  viewer: string,
  owner: string,
  gone: boolean,
) {
  record(leftCloseFriends, viewer, owner, gone)
}

/** Whether `post` is in an audience its viewer has left. The viewer's own posts stay. */
export function isAudienceLeft(post: {
  uri: string
  author: {did: string}
}): boolean {
  if (left.size === 0 && leftCloseFriends.size === 0) return false
  const owner = audienceOwnerOf(post.uri)
  if (!owner) return false
  const viewer =
    left.get(owner) ??
    (isCloseFriendsUri(post.uri) ? leftCloseFriends.get(owner) : undefined)
  return !!viewer && viewer !== post.author.did
}

export function forgetAudiencesLeft() {
  if (left.size === 0 && leftCloseFriends.size === 0) return
  left.clear()
  leftCloseFriends.clear()
  emitter.emit(CHANGED)
}

export function listenAudiencesLeft(onChange: () => void): () => void {
  emitter.addListener(CHANGED, onChange)
  return () => {
    emitter.removeListener(CHANGED, onChange)
  }
}
