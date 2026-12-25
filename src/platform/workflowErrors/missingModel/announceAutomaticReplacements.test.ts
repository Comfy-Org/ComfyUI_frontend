import { describe, expect, it } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { announceAutomaticReplacements } from '@/platform/workflowErrors/missingModel/announceAutomaticReplacements'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'

function rewritten(
  from: string,
  to: string,
  replacedAutomatically?: boolean,
): MissingModelCandidate {
  return {
    nodeType: 'UNETLoader',
    widgetName: 'unet_name',
    isAssetSupported: false,
    isMissing: false,
    name: to,
    rewrittenFrom: from,
    replacedAutomatically,
  }
}

describe('announceAutomaticReplacements', () => {
  it('lists each automatic replacement once and skips separator fixes', () => {
    announceAutomaticReplacements([
      rewritten('a-fp8.safetensors', 'a-bf16.safetensors', true),
      rewritten('a-fp8.safetensors', 'a-bf16.safetensors', true),
      rewritten('x/b.safetensors', 'b.safetensors', true),
      rewritten('SDXL/c.safetensors', 'SDXL\\c.safetensors'),
    ])

    expect(useToast().toasts).toMatchObject([
      {
        kind: 'info',
        title: 'Replaced 2 missing models',
        description:
          'a-fp8.safetensors → a-bf16.safetensors\nx/b.safetensors → b.safetensors',
      },
    ])
  })

  it('shows nothing when only separators were fixed', () => {
    announceAutomaticReplacements([
      rewritten('SDXL/c.safetensors', 'SDXL\\c.safetensors'),
    ])

    expect(useToast().toasts).toEqual([])
  })
})
