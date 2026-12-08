import {TID} from '@atproto/common-web'
import {type Client} from '@atproto/lex'
import {type AtUriString, toDatetimeString} from '@atproto/syntax'
import {t} from '@lingui/core/macro'
import {type QueryClient} from '@tanstack/react-query'

import {
  BLACKSKY_SPACE_URI,
  LEGACY_POST_COLLECTION,
} from '#/lib/api/blacksky-only'
import {
  type PostOpts,
  quotedSpace,
  resolveEmbed,
  resolveReply,
  resolveRT,
} from '#/lib/api/index'
import {POST_COLLECTION, spaceCreateRecord} from '#/lib/api/space-write'
import {writePostgateRecord} from '#/state/queries/postgate'
import {
  createThreadgateRecord,
  threadgateAllowUISettingToAllowRecordValue,
  writeThreadgateRecord,
} from '#/state/queries/threadgate'
import {type ThreadDraft} from '#/view/com/composer/state/composer'

// Post record keys must be TIDs, and a retried publish must reuse them so a
// write that already landed is found again rather than duplicated.
const postRecordKeys = new Map<string, string>()
function postRecordKey(draftKey: string): string {
  let rkey = postRecordKeys.get(draftKey)
  if (!rkey) {
    rkey = TID.nextStr()
    postRecordKeys.set(draftKey, rkey)
  }
  return rkey
}

/**
 * Post a thread into a permissioned space.
 *
 * Deliberately not a branch inside `postCommunity`: that function implements
 * the Blacksky community feed's three-step write (submit to the appview, write
 * a public stub, admit to the feed generator), and none of those steps exist
 * here. A space post is one ordinary `app.bsky.feed.post` written into the
 * author's own permissioned repo; the syncer materialises it into the feed.
 *
 * Records are built as raw JSON rather than through typed builders, because a
 * reply within a space refers to space URIs, which are not valid at-uris and
 * would fail SDK-side validation.
 */
export async function postToSpace(
  queryClient: QueryClient,
  space: string,
  opts: PostOpts,
): Promise<{uris: string[]}> {
  const thread = opts.thread
  const langs = opts.langs?.slice(0, 3)
  const uris: string[] = []

  // Read access is uniform within a space but not across spaces, so quoting
  // another space's post here would name a private post to people who cannot
  // see it. Same space is fine — everyone reading this record can already read
  // the quoted one. A legacy Blacksky Only post, by stub URI or permalink,
  // has the Blacksky space's audience.
  const spaceOf = (uri?: string) =>
    uri?.includes(LEGACY_POST_COLLECTION)
      ? BLACKSKY_SPACE_URI
      : quotedSpace(uri)
  const foreign = thread.posts
    .map(p => spaceOf(p.embed.quote?.uri))
    .find(quoted => quoted && quoted !== space)
  if (foreign) {
    throw new Error(
      t`This is a private post from another space. You can only quote it in a post to that space.`,
    )
  }

  if (
    opts.replyTo?.includes(LEGACY_POST_COLLECTION) &&
    space !== BLACKSKY_SPACE_URI
  ) {
    throw new Error(
      t`This is a Blacksky Only post. You can only reply to it in Blacksky Only.`,
    )
  }

  // Posts are written one at a time, so an unsupported draft has to be refused
  // before the first write rather than part-way through the thread.
  if (thread.posts.some(p => p.embed.poll)) {
    throw new Error(
      t`Discussions are not available in private community feeds.`,
    )
  }

  // Threads are written in order: each reply refers to the space URI the host
  // returned for the post before it, so they cannot be batched.
  let root: {uri: string; cid: string} | undefined
  let parent: {uri: string; cid: string} | undefined

  // Replying into the space: the first draft hangs off the post being replied
  // to, and everything after it hangs off its predecessor as usual.
  if (opts.replyTo) {
    const replyRef = await resolveReply(opts.appviewClient, opts.replyTo)
    if (replyRef) {
      root = replyRef.root
      parent = replyRef.parent
    }
  }

  for (const [index, draft] of thread.posts.entries()) {
    const rt = await resolveRT(opts.appviewClient, draft.richtext)
    const embed = await resolveEmbed(
      opts.appviewClient,
      opts.chatClient,
      opts.pdsClient,
      queryClient,
      draft,
      opts.onStateChange,
    )

    const record: Record<string, unknown> = {
      $type: POST_COLLECTION,
      text: rt.text,
      createdAt: new Date().toISOString(),
    }
    if (rt.facets?.length) record.facets = rt.facets
    if (langs?.length) record.langs = langs
    if (embed) record.embed = embed
    if (draft.labels.length) {
      record.labels = {
        $type: 'com.atproto.label.defs#selfLabels',
        values: draft.labels.map(val => ({val})),
      }
    }
    if (root && parent) {
      record.reply = {root, parent}
    }

    opts.onStateChange?.(t`Posting to the private feed...`)
    const rkey = postRecordKey(
      opts.draftId ? `${opts.draftId}-${index}` : draft.id,
    )
    const written = await spaceCreateRecord(
      opts.pdsClient,
      space,
      POST_COLLECTION,
      record,
      rkey,
    )

    uris.push(written.uri)
    if (space === BLACKSKY_SPACE_URI) {
      await writeSpaceGates(opts.pdsClient, thread, written.uri, index === 0)
    }
    root ??= written
    parent = written
  }

  return {uris}
}

// Only the Blacksky space declares the gate collections; other spaces' posts
// are written without the composer's gates, which it hides for them.
async function writeSpaceGates(
  pdsClient: Client,
  thread: ThreadDraft,
  postUri: string,
  isFirst: boolean,
) {
  if (isFirst && thread.threadgate.some(tg => tg.type !== 'everybody')) {
    await writeThreadgateRecord({
      pdsClient,
      postUri,
      threadgate: createThreadgateRecord({
        post: postUri,
        allow: threadgateAllowUISettingToAllowRecordValue(thread.threadgate),
      }),
    })
  }
  if (
    thread.postgate.embeddingRules?.length ||
    thread.postgate.detachedEmbeddingUris?.length
  ) {
    await writePostgateRecord({
      pdsClient,
      postUri,
      postgate: {
        ...thread.postgate,
        $type: 'app.bsky.feed.postgate',
        createdAt: toDatetimeString(new Date()),
        post: postUri as AtUriString,
      },
    })
  }
}
