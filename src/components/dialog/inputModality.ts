type InputModality = 'keyboard' | 'pointer'

let lastInput: InputModality = 'pointer'
let isTracking = false

/** Starts recording whether the user last pressed a key or a pointer, once per page. */
export function trackInputModality() {
  if (isTracking) return
  isTracking = true
  window.addEventListener(
    'keydown',
    (event) => {
      if (!event.repeat) lastInput = 'keyboard'
    },
    true,
  )
  window.addEventListener('pointerdown', () => (lastInput = 'pointer'), true)
}

/** Whether the user's last input was a key press. */
export function lastInputWasKeyboard(): boolean {
  return lastInput === 'keyboard'
}
