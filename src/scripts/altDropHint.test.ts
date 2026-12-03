import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { safeLocalStorage } from '@/base/storage/safeStorage'
import { t } from '@/i18n'

import type * as AltDropHintModule from './altDropHint'

type AltDropHint = typeof AltDropHintModule

describe('altDropHint', () => {
  let showAltDropHint: AltDropHint['showAltDropHint']
  let markAltDropUsed: AltDropHint['markAltDropUsed']

  beforeEach(async () => {
    safeLocalStorage.removeItem('Comfy.AltDropHint.ShownCount')
    vi.resetModules()
    ;({ showAltDropHint, markAltDropUsed } = await import('./altDropHint'))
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

  it('replaces its own toast instead of stacking a second one', () => {
    showAltDropHint()
    showAltDropHint()

    expect(useToast().toasts).toHaveLength(1)
  })

  it('keeps the limit when storage rejects writes', () => {
    vi.spyOn(safeLocalStorage, 'setItem').mockReturnValue('failed')
    for (let i = 0; i < 5; i++) {
      showAltDropHint()
      useToast().toasts.forEach((toast) => useToast().dismiss(toast.id))
    }
    expect(useToast().toasts).toEqual([])

    markAltDropUsed()
    showAltDropHint()
    expect(useToast().toasts).toEqual([])
  })
})
