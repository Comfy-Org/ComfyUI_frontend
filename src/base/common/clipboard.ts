export async function writeClipboardText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const focused = document.activeElement
      const focusScope = focused?.closest('[role="dialog"]') ?? document.body
      const textarea = document.createElement('textarea')
      textarea.setAttribute('readonly', '')
      textarea.value = text
      textarea.style.position = 'fixed'
      textarea.style.left = '-9999px'
      textarea.style.top = '-9999px'
      focusScope.appendChild(textarea)
      try {
        textarea.select()
        return document.execCommand('copy')
      } finally {
        textarea.remove()
        if (focused instanceof HTMLElement) focused.focus()
      }
    } catch {
      return false
    }
  }
}
