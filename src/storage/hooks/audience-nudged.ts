import {device, useStorage} from '#/storage'

export function useAudienceNudged() {
  const [audienceNudged = false, setAudienceNudged] = useStorage(device, [
    'audienceNudged',
  ])

  return [audienceNudged, setAudienceNudged] as const
}
