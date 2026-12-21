import type { PreviewSubscribeResult } from '@comfyorg/account-core/billing'

import { useCheckoutPromo } from '@/composables/useCheckoutPromo'
import { previewOf } from '@/test/fakeBillingClient'

/** Mirrors `usePreviewSubscribe.quote()`: a newer quote supersedes the pending one. */
function supersedingRequote() {
  const pending: ((result: PreviewSubscribeResult) => void)[] = []
  const requote = vi.fn(
    (_code?: string) =>
      new Promise<PreviewSubscribeResult>((resolve) => {
        pending.at(-1)?.({ status: 'error', code: 'SUPERSEDED' })
        pending.push(resolve)
      }),
  )
  const answerLatest = (result: PreviewSubscribeResult) =>
    pending.at(-1)?.(result)
  return { requote, answerLatest }
}

describe('useCheckoutPromo', () => {
  it('ignores a second Apply while the first code is still being priced', async () => {
    const { requote, answerLatest } = supersedingRequote()
    const promo = useCheckoutPromo({
      prefill: { promotionCode: 'LAUNCH20' },
      live: () => true,
      requote,
      memory: { recall: () => undefined, keep: () => {} },
    })

    const first = promo.apply()
    const second = promo.apply()
    answerLatest({
      status: 'ok',
      value: previewOf({ promotion_code: 'LAUNCH20' }),
    })
    await Promise.all([first, second])

    expect(promo.entry.value).toEqual({ kind: 'applied', code: 'LAUNCH20' })
    expect(requote).toHaveBeenCalledOnce()
  })

  describe('applyCarried', () => {
    const accepted: PreviewSubscribeResult = {
      status: 'ok',
      value: previewOf({ promotion_code: 'LAUNCH20' }),
    }
    const carrying = (promotionCode?: string) => {
      const requote = vi.fn(async (_code?: string) => accepted)
      const promo = useCheckoutPromo({
        prefill: promotionCode === undefined ? undefined : { promotionCode },
        live: () => true,
        requote,
        memory: { recall: () => undefined, keep: () => {} },
      })
      return { promo, requote }
    }

    it('prices the code the entry URL carried', async () => {
      const { promo, requote } = carrying('LAUNCH20')

      expect(await promo.applyCarried(() => true)).toBe(true)

      expect(requote).toHaveBeenCalledWith('LAUNCH20')
      expect(promo.entry.value).toEqual({ kind: 'applied', code: 'LAUNCH20' })
    })

    it.for([
      {
        name: 'the customer edited the carried code',
        setup: (promo: ReturnType<typeof useCheckoutPromo>) =>
          promo.edit('OTHER'),
      },
      {
        name: 'the customer closed the field',
        setup: (promo: ReturnType<typeof useCheckoutPromo>) => promo.dismiss(),
      },
    ])('leaves the field alone when $name', async ({ setup }) => {
      const { promo, requote } = carrying('LAUNCH20')
      setup(promo)

      await promo.applyCarried(() => true)

      expect(requote).not.toHaveBeenCalled()
    })

    it('leaves the code typed when the claim is refused', async () => {
      const { promo, requote } = carrying('LAUNCH20')

      expect(await promo.applyCarried(() => false)).toBe(false)

      expect(requote).not.toHaveBeenCalled()
      expect(promo.entry.value).toEqual({ kind: 'editing', draft: 'LAUNCH20' })
    })

    it('does nothing when the entry URL carried no code', async () => {
      const { promo, requote } = carrying()
      promo.open()
      promo.edit('LAUNCH20')

      await promo.applyCarried(() => true)

      expect(requote).not.toHaveBeenCalled()
      expect(promo.entry.value).toEqual({ kind: 'editing', draft: 'LAUNCH20' })
    })
  })
})
