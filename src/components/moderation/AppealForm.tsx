import {useState} from 'react'
import {View} from 'react-native'
import {type AtUriString, type DidString} from '@atproto/syntax'
import {msg} from '@lingui/core/macro'
import {useLingui} from '@lingui/react'
import {Trans} from '@lingui/react/macro'
import {useMutation} from '@tanstack/react-query'

import {useLabelSubject} from '#/lib/moderation'
import {useLabelInfo} from '#/lib/moderation/useLabelInfo'
import {makeProfileLink} from '#/lib/routes/links'
import {sanitizeHandle} from '#/lib/strings/handles'
import {logger} from '#/logger'
import {BLUESKY_MOD_EMAIL} from '#/state/queries/profile-status'
import {useAppviewClient} from '#/state/session'
import {
  BLACKSKY_MOD_SERVICE_DID,
  getLabelAppealService,
} from '#/state/session/additional-moderation-authorities'
import {atoms as a, useBreakpoints} from '#/alf'
import {Admonition} from '#/components/Admonition'
import {Button, ButtonIcon, ButtonText} from '#/components/Button'
import * as Dialog from '#/components/Dialog'
import {InlineLinkText} from '#/components/Link'
import {Loader} from '#/components/Loader'
import {
  appealErrorMessage,
  classifyAppealError,
} from '#/components/moderation/appealErrors'
import * as Toast from '#/components/Toast'
import {Text} from '#/components/Typography'
import {IS_ANDROID} from '#/env'
import {type com, tools} from '#/lexicons'

export function AppealForm({
  label,
  control,
  onPressBack,
}: {
  label: com.atproto.label.defs.Label
  control: Dialog.DialogOuterProps['control']
  onPressBack: () => void
}) {
  const {_, i18n} = useLingui()
  const {labeler, strings} = useLabelInfo(label)
  const {gtMobile} = useBreakpoints()
  const [details, setDetails] = useState('')
  const {subject} = useLabelSubject({label})
  const isAccountReport = 'did' in subject
  const client = useAppviewClient()
  const sourceName = labeler
    ? sanitizeHandle(labeler.creator.handle, '@')
    : label.src
  const appealService = getLabelAppealService(label)
  const isRedirected = appealService !== `${label.src}#atproto_labeler`
  const destinationName = isRedirected
    ? _(msg`Blacksky Moderation Service`)
    : sourceName
  const destinationProfile = isRedirected
    ? {did: BLACKSKY_MOD_SERVICE_DID, handle: ''}
    : labeler
      ? labeler.creator
      : {did: label.src, handle: ''}
  const [error, setError] = useState<string | null>(null)

  const onSubmitted = () => {
    control.close()
    Toast.show(_(msg({message: 'Appeal submitted', context: 'toast'})))
  }

  const {mutate, isPending} = useMutation({
    mutationFn: async () => {
      await client.call(
        tools.ozone.inbox.appealActionedSubject,
        {
          action: {
            $type: 'tools.ozone.inbox.appealActionedSubject#labelRef',
            val: label.val,
          },
          /*
           * `useLabelSubject` derives one shape or the other from the label's
           * `cid`: an at-uri plus cid for a record, or the label's `uri` reused
           * as the account did.
           */
          subject: isAccountReport
            ? {
                $type: 'com.atproto.admin.defs#repoRef',
                did: subject.did as DidString,
              }
            : {
                $type: 'com.atproto.repo.strongRef',
                uri: subject.uri as AtUriString,
                cid: subject.cid,
              },
          reason: details,
        },
        {service: appealService},
      )
    },
    onError: err => {
      const kind = classifyAppealError(err)
      if (kind === 'recorded') {
        onSubmitted()
        return
      }
      setError(
        kind === 'pending'
          ? _(
              msg`You've already appealed this label and it's being reviewed by our moderation team.`,
            )
          : appealErrorMessage(i18n, kind),
      )
      logger.error('Failed to submit label appeal', {message: err})
    },
    onSuccess: onSubmitted,
  })

  const onSubmit = () => mutate()

  return (
    <>
      <View>
        <Text style={[a.text_2xl, a.font_semi_bold, a.pb_xs, a.leading_tight]}>
          <Trans>Appeal "{strings.name}" label</Trans>
        </Text>
        <Text style={[a.text_md, a.leading_snug]}>
          <Trans>
            This appeal will be sent to{' '}
            <InlineLinkText
              label={destinationName}
              to={makeProfileLink(destinationProfile)}
              onPress={() => control.close()}
              style={[a.text_md, a.leading_snug]}>
              {destinationName}
            </InlineLinkText>
            .
          </Trans>
        </Text>
        {isRedirected && (
          <Text style={[a.text_md, a.leading_snug, a.pt_xs]}>
            <Trans>
              To appeal to Bluesky, email{' '}
              <InlineLinkText
                label={BLUESKY_MOD_EMAIL}
                to={`mailto:${BLUESKY_MOD_EMAIL}`}
                style={[a.text_md, a.leading_snug]}>
                {BLUESKY_MOD_EMAIL}
              </InlineLinkText>
              .
            </Trans>
          </Text>
        )}
      </View>
      {error && (
        <Admonition type="error" style={[a.mt_sm]}>
          {error}
        </Admonition>
      )}
      <View style={[a.my_md]}>
        <Dialog.Input
          label={_(msg`Text input field`)}
          placeholder={_(
            msg`Please explain why you think this label was incorrectly applied by ${
              labeler ? sanitizeHandle(labeler.creator.handle, '@') : label.src
            }`,
          )}
          value={details}
          onChangeText={setDetails}
          autoFocus={true}
          numberOfLines={3}
          multiline
          maxLength={300}
        />
      </View>

      <View
        style={
          gtMobile
            ? [a.flex_row, a.justify_between]
            : [{flexDirection: 'column-reverse'}, a.gap_sm]
        }>
        <Button
          testID="backBtn"
          variant="solid"
          color="secondary"
          size="large"
          onPress={onPressBack}
          label={_(msg`Back`)}>
          <ButtonText>{_(msg`Back`)}</ButtonText>
        </Button>
        <Button
          testID="submitBtn"
          variant="solid"
          color="primary"
          size="large"
          onPress={onSubmit}
          label={_(msg`Submit`)}>
          <ButtonText>{_(msg`Submit`)}</ButtonText>
          {isPending && <ButtonIcon icon={Loader} />}
        </Button>
      </View>
      {IS_ANDROID && <View style={{height: 300}} />}
    </>
  )
}
