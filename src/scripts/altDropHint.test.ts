import type * as SafeStorageModule from '@comfyorg/shared-frontend-utils/safeStorage'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'

import type * as AltDropHintModule from './altDropHint'

const KEY = 'Comfy.AltDropHint.ShownCount'

describe('altDropHint', () => {
  let showAltDropHint: typeof AltDropHintModule.showAltDropHint
  let markAltDropUsed: typeof AltDropHintModule.markAltDropUsed
  let safeLocalStorage: typeof SafeStorageModule.safeLocalStorage

  beforeEach(async () => {
    vi.resetModules()
    ;({ safeLocalStorage } =
      await import('@comfyorg/shared-frontend-utils/safeStorage'))
    safeLocalStorage.removeItem(KEY)
    ;({ showAltDropHint, markAltDropUsed } = await import('./altDropHint'))
  })

  function dismissAll() {
    useToast().toasts.forEach((toast) => useToast().dismiss(toast.id))
  }

  function expectHintShownThreeTimesThenNever() {
    for (let i = 0; i < 3; i++) {
      showAltDropHint()
      expect(useToast().toasts).toHaveLength(1)
      dismissAll()
    }
    showAltDropHint()
    expect(useToast().toasts).toEqual([])
  }

  it('shows a short info hint that dismisses itself', () => {
    showAltDropHint()

    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'info',
        title: t('toastMessages.altDropHint'),
        duration: 6000,
      }),
    ])
  })

  it('stops after three hints and remembers the count', () => {
    expectHintShownThreeTimesThenNever()
    expect(safeLocalStorage.getItem(KEY)).toBe('3')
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

  describe('when storage rejects writes', () => {
    beforeEach(() => {
      vi.spyOn(safeLocalStorage, 'setItem').mockReturnValue('failed')
    })

    it('still stops after three hints', () => {
      expectHintShownThreeTimesThenNever()
      expect(safeLocalStorage.getItem(KEY)).toBeNull()
    })

    it('still retires the hint after Alt-drop', () => {
      markAltDropUsed()
      showAltDropHint()

      expect(useToast().toasts).toEqual([])
      expect(safeLocalStorage.getItem(KEY)).toBeNull()
    })
  })
})
