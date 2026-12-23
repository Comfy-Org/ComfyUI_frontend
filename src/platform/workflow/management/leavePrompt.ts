let skipNextPrompt = false

export function skipLeavePromptOnce(): () => void {
  skipNextPrompt = true
  return () => {
    skipNextPrompt = false
  }
}

export function takeLeavePromptSkip(): boolean {
  const skip = skipNextPrompt
  skipNextPrompt = false
  return skip
}
