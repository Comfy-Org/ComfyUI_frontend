type InputModality = 'keyboard' | 'pointer'

let lastInput: InputModality = 'pointer'
let isTracking = false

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

export function lastInputWasKeyboard(): boolean {
  return lastInput === 'keyboard'
}
