import { beforeEach, describe, expect, it } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { safeLocalStorage } from '@/base/storage/safeStorage'
import { t } from '@/i18n'

import { markAltDropUsed, showAltDropHint } from './altDropHint'

describe('altDropHint', () => {
  beforeEach(() => {
    safeLocalStorage.removeItem('Comfy.AltDropHint.ShownCount')
  })

  it('shows a short info hint that dismisses itself', () => {
    showAltDropHint()

    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'info',
        title: t('toastMessages.altDropHint'),
        duration: 6000
      })
    ])
  })

  it('stops after three hints', () => {
    for (let i = 0; i < 5; i++) {
      showAltDropHint()
      useToast().toasts.forEach((toast) => useToast().dismiss(toast.id))
    }

    expect(safeLocalStorage.getItem('Comfy.AltDropHint.ShownCount')).toBe('3')
    showAltDropHint()
    expect(useToast().toasts).toEqual([])
  })

  it('never shows the hint once the user has used Alt-drop', () => {
    markAltDropUsed()
    showAltDropHint()

    expect(useToast().toasts).toEqual([])
  })
})
