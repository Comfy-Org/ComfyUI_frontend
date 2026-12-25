let current: HTMLAudioElement | null = null

/**
 * Pauses whichever agent reply clip was playing before `audio` started, so
 * clicking down a list of takes plays one at a time.
 */
export function playReplyAudioExclusively(audio: HTMLAudioElement): void {
  if (current && current !== audio && !current.paused) current.pause()
  current = audio
}
