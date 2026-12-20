import { useDevicePixelRatio, useResizeObserver } from '@vueuse/core'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ref } from 'vue'
import { nextTick, ref, shallowRef } from 'vue'

import { useCanvasResize } from './useCanvasResize'

vi.mock(import('@vueuse/core'), { spy: true })

describe('useCanvasResize', () => {
  let dpr: Ref<number>

  beforeEach(() => {
    dpr = ref(1)
    vi.mocked(useDevicePixelRatio).mockReturnValue(
      fromPartial({ pixelRatio: dpr }),
    )
    vi.mocked(useResizeObserver).mockReturnValue(fromPartial({}))
  })

  it('resizes the canvas when the device pixel ratio changes at the same CSS size', async () => {
    const canvas = document.createElement('canvas')
    const onResize = vi.fn()
    const stop = useCanvasResize(shallowRef(canvas), onResize)

    dpr.value = 1.5
    await nextTick()

    expect(onResize).toHaveBeenCalledExactlyOnceWith(canvas)
    stop()
  })

  it('does nothing on a DPR change before the canvas exists', async () => {
    const onResize = vi.fn()
    const stop = useCanvasResize(shallowRef<HTMLCanvasElement>(), onResize)

    dpr.value = 2
    await nextTick()

    expect(onResize).not.toHaveBeenCalled()
    stop()
  })

  it('stops resizing on a DPR change once stopped, even when registered outside any scope', async () => {
    const onResize = vi.fn()
    const stop = useCanvasResize(
      shallowRef(document.createElement('canvas')),
      onResize,
    )

    stop()
    dpr.value = 2
    await nextTick()

    expect(onResize).not.toHaveBeenCalled()
  })
})
