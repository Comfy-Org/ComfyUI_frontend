import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { ComfyApp } from '@/scripts/app'

import { legacyVhsUnbatchWarningExtension as extension } from './legacyVhsUnbatchWarning'

vi.mock(import('@comfyorg/telemetry/reportError'))

const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => distribution)

function register(nodeData: Partial<ComfyNodeDef>) {
  return extension.beforeRegisterNodeDef?.(
    fromPartial<typeof LGraphNode>({}),
    fromPartial<ComfyNodeDef>(nodeData),
    fromPartial<ComfyApp>({}),
  )
}

it('stays silent on Cloud, where the deployment pins the pack version, before the once-per-page-load warning is spent', async () => {
  distribution.isCloud = true
  await register({ name: 'VHS_Unbatch', output: ['*'] })
  expect(useToast().toasts).toEqual([])
  expect(reportError).not.toHaveBeenCalled()
  distribution.isCloud = false
})

it('warns once, only for the pre-MatchType VHS Unbatch definition', async () => {
  await register({ name: 'VHS_Unbatch', output: ['COMFY_MATCHTYPE_V3'] })
  await register({ name: 'PreviewAny', output: ['*'] })
  expect(useToast().toasts).toEqual([])
  expect(reportError).not.toHaveBeenCalled()

  await register({ name: 'VHS_Unbatch', output: ['*'] })
  await register({ name: 'VHS_Unbatch', output: ['*'] })

  expect(useToast().toasts).toMatchObject([
    {
      kind: 'warning',
      title: 'Update ComfyUI-VideoHelperSuite',
      description: expect.stringContaining('Update it from the Manager'),
    },
  ])
  expect(reportError).toHaveBeenCalledOnce()
  expect(reportError).toHaveBeenCalledWith(
    expect.any(Error),
    expect.objectContaining({
      errorType: 'deprecated_extension_graph_patch',
      level: 'warning',
      sentryMode: 'never',
      tags: { extension: 'VideoHelperSuite' },
    }),
  )
})
