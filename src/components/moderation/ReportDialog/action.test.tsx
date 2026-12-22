import {type ReactNode} from 'react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {act, renderHook, waitFor} from '@testing-library/react-native'

import {com, tools} from '#/lexicons'
import {useSubmitReportMutation} from './action'
import {initialState, type ReportState} from './state'
import {type ParsedReportSubject} from './types'

const mockCall = jest.fn()

jest.mock('@lingui/react', () => ({
  useLingui: () => ({_: (value: {message: string}) => value.message}),
}))
jest.mock('#/logger', () => ({logger: {info: jest.fn()}}))
jest.mock('#/state/session', () => ({
  useAppviewClient: () => ({call: mockCall}),
}))
jest.mock('#/state/session/additional-moderation-authorities', () => ({
  BLACKSKY_LABELER: 'did:plc:blacksky',
}))

const labelerDid = 'did:plc:labeler'
const state = {
  ...initialState,
  selectedOption: {
    title: 'Spam',
    reason: tools.ozone.report.defs.reasonMisleadingSpam.value,
  },
  selectedLabeler: {
    creator: {did: labelerDid, handle: 'labeler.test'},
    reasonTypes: [],
  },
  details: 'some details',
  includeVideoTimestamp: true,
} as unknown as ReportState

const ref = {
  uri: 'at://did:plc:6ayddqghxhciedbaofoxkcbs/app.test.thing/3kabc',
  cid: 'bafyreicl6ujc6ncfktctxxroxognfn7d2fqavvrryoc2lv6m4i6hpbkfti',
  nsid: 'app.test.thing',
}

const subjects: [string, ParsedReportSubject][] = [
  ['article', {type: 'article', ...ref}],
  ['photo', {type: 'photo', ...ref}],
  ['publication', {type: 'publication', ...ref}],
  ['gallery', {type: 'gallery', ...ref}],
  ['livestream', {type: 'livestream', ...ref}],
  ['record', {type: 'record', ...ref}],
  ['an existing record type', {type: 'feed', ...ref}],
]

describe('useSubmitReportMutation', () => {
  const dev = __DEV__

  beforeEach(() => {
    mockCall.mockReset().mockResolvedValue(undefined)
    // The development dry run would otherwise skip the (mocked) request.
    ;(globalThis as unknown as {__DEV__: boolean}).__DEV__ = false
  })
  afterEach(() => {
    ;(globalThis as unknown as {__DEV__: boolean}).__DEV__ = dev
  })

  it.each(subjects)(
    'submits %s as a strongRef to the labeler',
    async (_n, subject) => {
      const queryClient = new QueryClient()
      const {result} = renderHook(() => useSubmitReportMutation(), {
        wrapper: ({children}: {children: ReactNode}) => (
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        ),
      })

      await act(async () => {
        await result.current.mutateAsync({
          subject,
          state,
          videoTimestampSeconds: 12,
        })
      })

      await waitFor(() => expect(result.current.isSuccess).toBe(true))
      expect(mockCall).toHaveBeenCalledTimes(1)
      expect(mockCall).toHaveBeenCalledWith(
        com.atproto.moderation.createReport,
        {
          reasonType: tools.ozone.report.defs.reasonMisleadingSpam.value,
          reason: 'some details',
          subject: {
            $type: 'com.atproto.repo.strongRef',
            uri: ref.uri,
            cid: ref.cid,
          },
        },
        expect.objectContaining({service: `${labelerDid}#atproto_labeler`}),
      )
    },
  )
})

describe('useSubmitReportMutation for posts', () => {
  const dev = __DEV__
  const MUTUALS_POST =
    'at:space/did:plc:alice/community.blacksky.audience/mutuals/did:plc:bob/app.bsky.feed.post/3kreply'
  const postOf = (uri: string): ParsedReportSubject => ({
    type: 'post',
    uri,
    cid: ref.cid,
    nsid: 'app.bsky.feed.post',
    attributes: {
      reply: false,
      image: false,
      video: false,
      link: false,
      quote: false,
    },
  })

  function renderSubmit() {
    const queryClient = new QueryClient()
    return renderHook(() => useSubmitReportMutation(), {
      wrapper: ({children}: {children: ReactNode}) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    }).result
  }

  beforeEach(() => {
    mockCall.mockReset().mockResolvedValue(undefined)
    ;(globalThis as unknown as {__DEV__: boolean}).__DEV__ = false
  })
  afterEach(() => {
    ;(globalThis as unknown as {__DEV__: boolean}).__DEV__ = dev
  })

  it('tells no other moderation service of a post for mutuals', async () => {
    const result = renderSubmit()

    await expect(
      act(() =>
        result.current.mutateAsync({subject: postOf(MUTUALS_POST), state}),
      ),
    ).rejects.toThrow("only be reported to Blacksky's moderators")
    expect(mockCall).not.toHaveBeenCalled()
  })

  it('reports a post for mutuals to Blacksky as a public post is reported', async () => {
    const blacksky = 'did:plc:blacksky'
    const result = renderSubmit()

    await act(() =>
      result.current.mutateAsync({
        subject: postOf(MUTUALS_POST),
        state: {
          ...state,
          selectedLabeler: {
            creator: {did: blacksky, handle: 'blacksky.test'},
            reasonTypes: [],
          },
        } as unknown as ReportState,
      }),
    )

    expect(mockCall).toHaveBeenCalledTimes(1)
    expect(mockCall).toHaveBeenCalledWith(
      com.atproto.moderation.createReport,
      {
        reasonType: tools.ozone.report.defs.reasonMisleadingSpam.value,
        reason: 'some details',
        subject: {
          $type: 'com.atproto.repo.strongRef',
          uri: MUTUALS_POST,
          cid: ref.cid,
        },
      },
      expect.objectContaining({service: `${blacksky}#atproto_labeler`}),
    )
  })

  it.each([
    ['a Blacksky Only post', 'at://did:plc:a/community.blacksky.feed.post/3k'],
    [
      'a post in a community space',
      'at://did:plc:c/space/community.blacksky.feed/private/did:plc:a/app.bsky.feed.post/3k',
    ],
    ['a public post', 'at://did:plc:a/app.bsky.feed.post/3k'],
  ])('reports %s to the selected labeler, as before', async (_n, uri) => {
    const result = renderSubmit()

    await act(() => result.current.mutateAsync({subject: postOf(uri), state}))

    expect(mockCall).toHaveBeenCalledTimes(1)
    expect(mockCall).toHaveBeenCalledWith(
      com.atproto.moderation.createReport,
      expect.objectContaining({
        subject: {$type: 'com.atproto.repo.strongRef', uri, cid: ref.cid},
      }),
      expect.objectContaining({service: `${labelerDid}#atproto_labeler`}),
    )
  })
})
