import {EventEmitter} from 'eventemitter3'

import {audienceOwnerOf} from '#/lib/api/audience'

const CHANGED = 'changed'
const emitter = new EventEmitter()
/** Who left each owner's audience since this account's posts were loaded. */
const left = new Map<string, string>()

/**
 * Records that `viewer` stopped, or started again, being one of `owner`'s mutuals.
 * Posts already loaded are hidden at once, since only a fresh load asks who may see them.
 */
export function setAudienceLeft(viewer: string, owner: string, gone: boolean) {
  if (gone === (left.get(owner) === viewer)) return
  if (gone) left.set(owner, viewer)
  else left.delete(owner)
  emitter.emit(CHANGED)
}

/** Whether `post` is in an audience its viewer has left. The viewer's own posts stay. */
export function isAudienceLeft(post: {
  uri: string
  author: {did: string}
}): boolean {
  if (left.size === 0) return false
  const owner = audienceOwnerOf(post.uri)
  const viewer = owner && left.get(owner)
  return !!viewer && viewer !== post.author.did
}

export function forgetAudiencesLeft() {
  if (left.size === 0) return
  left.clear()
  emitter.emit(CHANGED)
}

export function listenAudiencesLeft(onChange: () => void): () => void {
  emitter.addListener(CHANGED, onChange)
  return () => {
    emitter.removeListener(CHANGED, onChange)
  }
}
