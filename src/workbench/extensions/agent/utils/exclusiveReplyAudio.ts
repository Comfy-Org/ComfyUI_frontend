let current: HTMLAudioElement | null = null

/**
 * Pauses whichever agent reply clip was playing before `audio` started, so
 * clicking down a list of takes plays one at a time.
 */
export function playReplyAudioExclusively(audio: HTMLAudioElement): void {
  if (current && current !== audio && !current.paused) current.pause()
  current = audio
}

/** Stops `audio` and forgets it; call when its player unmounts. */
export function releaseReplyAudio(audio: HTMLAudioElement | undefined): void {
  if (!audio) return
  if (!audio.paused) audio.pause()
  if (current === audio) current = null
}
