import { getActivePinia } from 'pinia'
import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type {
  MissingModelGroup,
  MissingModelViewModel
} from '@/platform/workflowErrors/missingModel/types'
import { downloadModel } from '@/platform/workflowErrors/missingModel/missingModelDownload'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useTelemetry } from '@comfyorg/telemetry'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { fromPartial } from '@total-typescript/shoehorn'

vi.mock(import('@comfyorg/telemetry'))

const mockDownloadModel = vi.mocked(downloadModel)

vi.mock(import('@/platform/workflowErrors/missingModel/missingModelDownload'), {
  spy: true
})

vi.mock<unknown>(import('./MissingModelRow.vue'), () => ({
  default: {
    name: 'MissingModelRow',
    template: `
      <div
        data-testid="model-row"
        class="model-row"
        :data-model-name="model.name"
        :data-is-asset-supported="isAssetSupported"
        :data-directory="directory"
        :data-can-cloud-import="canCloudImport"
      >
        <button
          class="locate-trigger"
          @click="$emit('locate-model', model?.representative?.nodeId)"
        >
          Locate
        </button>
      </div>
    `,
    props: ['model', 'directory', 'isAssetSupported', 'canCloudImport'],
    emits: ['locate-model']
  }
}))

const mockIsCloud = vi.hoisted(() => ({ value: true }))
vi.mock(
  import('@/platform/distribution/types'),
  () =>
    ({
      DISTRIBUTION: 'cloud',
      get isCloud() {
        return mockIsCloud.value
      },
      isDesktop: false,
      isNightly: false
    }) as const
)

import MissingModelCard from './MissingModelCard.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
  missingWarn: false,
  fallbackWarn: false
})

function makeViewModel(
  name: string,
  nodeId: string = '1',
  opts: {
    url?: string
    directory?: string
  } = {}
): MissingModelViewModel {
  return {
    name,
    representative: {
      name,
      nodeId,
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'ckpt_name',
      isAssetSupported: true,
      isMissing: true,
      url: opts.url,
      directory: opts.directory
    },
    referencingNodes: [{ nodeId, widgetName: 'ckpt_name' }]
  }
}

function makeGroup(
  opts: {
    directory?: string | null
    isAssetSupported?: boolean
    modelNames?: string[]
    withDownloadUrls?: boolean
  } = {}
): MissingModelGroup {
  const names = opts.modelNames ?? ['model.safetensors']
  const directory =
    'directory' in opts ? (opts.directory ?? null) : 'checkpoints'
  return {
    directory,
    isAssetSupported: opts.isAssetSupported ?? true,
    models: names.map((n, i) =>
      makeViewModel(n, String(i + 1), {
        url: opts.withDownloadUrls
          ? `https://huggingface.co/comfy/test/resolve/main/${n}`
          : undefined,
        directory: directory ?? undefined
      })
    )
  }
}

function mountCard(
  props: Partial<{
    missingModelGroups: MissingModelGroup[]
    onDeployment: boolean
  }> = {},
  onLocateModel?: (nodeId: string) => void,
  initialGatedRepoUrls: Record<string, string> = {}
) {
  useMissingModelStore().gatedRepoUrls = initialGatedRepoUrls
  return render(MissingModelCard, {
    props: {
      missingModelGroups: [makeGroup()],
      ...props,
      ...(onLocateModel ? { onLocateModel } : {})
    },
    global: {
      plugins: [getActivePinia()!, i18n]
    }
  })
}

function getRows() {
  return screen.queryAllByTestId('model-row')
}

function getRowsIn(testId: string) {
  return within(screen.getByTestId(testId)).getAllByTestId('model-row')
}

function useGatedHintSentinels() {
  i18n.global.setLocaleMessage('en', {
    ...enMessages,
    rightSidePanel: {
      ...enMessages.rightSidePanel,
      missingModels: {
        ...enMessages.rightSidePanel.missingModels,
        gatedModelsHintLabel: 'GATED NOTE:',
        gatedModelsHint: 'SINGULAR GATED MODEL | {count} PLURAL GATED MODELS'
      }
    }
  })
}

describe('MissingModelCard', () => {
  beforeEach(() => {
    i18n.global.setLocaleMessage('en', enMessages)
    mockIsCloud.value = true
    mockDownloadModel.mockResolvedValue(undefined)
  })

  describe('Rendering & Props', () => {
    it('passes the model directory to rows', () => {
      mockIsCloud.value = false
      mountCard({
        missingModelGroups: [makeGroup({ directory: 'loras' })]
      })
      expect(getRows()[0].getAttribute('data-directory')).toBe('loras')
    })

    it('renders correct number of MissingModelRow components', () => {
      mountCard({
        missingModelGroups: [
          makeGroup({
            modelNames: ['a.safetensors', 'b.safetensors', 'c.safetensors']
          })
        ]
      })
      expect(getRows()).toHaveLength(3)
    })

    it('flattens multiple groups into rows', () => {
      mockIsCloud.value = false
      mountCard({
        missingModelGroups: [
          makeGroup({ directory: 'checkpoints' }),
          makeGroup({ directory: 'loras' })
        ]
      })
      expect(getRows()).toHaveLength(2)
    })

    it('sorts importable rows by model type order in cloud', () => {
      mountCard({
        missingModelGroups: [
          makeGroup({ directory: null, modelNames: ['unknown.safetensors'] }),
          makeGroup({ directory: 'loras', modelNames: ['lora.safetensors'] }),
          makeGroup({
            directory: 'checkpoints',
            modelNames: ['checkpoint.safetensors']
          })
        ]
      })

      expect(
        getRowsIn('missing-model-importable-rows').map((row) =>
          row.getAttribute('data-model-name')
        )
      ).toEqual(['checkpoint.safetensors', 'lora.safetensors'])
    })

    it('moves cloud rows without import context into the unsupported section', () => {
      mountCard({
        missingModelGroups: [
          makeGroup({
            directory: 'checkpoints',
            modelNames: ['importable.safetensors']
          }),
          makeGroup({
            directory: null,
            modelNames: ['unknown.safetensors']
          }),
          makeGroup({
            directory: 'loras',
            isAssetSupported: false,
            modelNames: ['custom-node-model.safetensors']
          })
        ]
      })

      expect(
        getRowsIn('missing-model-importable-rows').map((row) =>
          row.getAttribute('data-model-name')
        )
      ).toEqual(['importable.safetensors'])

      const unsupportedSection = screen.getByTestId(
        'missing-model-import-not-supported-section'
      )
      expect(
        within(unsupportedSection)
          .getAllByTestId('model-row')
          .map((row) => row.getAttribute('data-model-name'))
      ).toEqual(['custom-node-model.safetensors', 'unknown.safetensors'])
      expect(
        within(unsupportedSection).getByText('Import Not Supported')
      ).toBeInTheDocument()
      expect(
        within(unsupportedSection).getByText(
          /Nodes that reference the models below do not support imported models/
        )
      ).toBeInTheDocument()
    })

    it('on a deployment, lists every row in one list', () => {
      mountCard({
        onDeployment: true,
        missingModelGroups: [
          makeGroup({
            directory: 'checkpoints',
            modelNames: ['importable.safetensors']
          }),
          makeGroup({
            directory: 'loras',
            isAssetSupported: false,
            modelNames: ['custom-node-model.safetensors']
          })
        ]
      })

      const rows = getRowsIn('missing-model-importable-rows')
      expect(rows.map((row) => row.getAttribute('data-model-name'))).toEqual([
        'importable.safetensors',
        'custom-node-model.safetensors'
      ])
      expect(
        screen.queryByTestId('missing-model-import-not-supported-section')
      ).not.toBeInTheDocument()
    })

    it('renders zero rows when missingModelGroups is empty', () => {
      mountCard({ missingModelGroups: [] })
      expect(getRows()).toHaveLength(0)
    })

    it('hides bulk actions in cloud', () => {
      mountCard({
        missingModelGroups: [makeGroup({ withDownloadUrls: true })]
      })

      expect(
        screen.queryByTestId('missing-model-actions')
      ).not.toBeInTheDocument()
    })

    it('does not show gated model guidance in cloud', async () => {
      const group = makeGroup({ withDownloadUrls: true })
      const url =
        'https://huggingface.co/comfy/test/resolve/main/model.safetensors'
      mountCard({ missingModelGroups: [group] })

      useMissingModelStore().gatedRepoUrls[url] =
        'https://huggingface.co/comfy/test'
      await nextTick()

      expect(
        screen.queryByTestId('missing-model-gated-hint')
      ).not.toBeInTheDocument()
    })
  })

  describe('Event Handling', () => {
    it('emits locateModel when child emits locate-model', async () => {
      const onLocateModel = vi.fn()
      mountCard({}, onLocateModel)
      const locateButton = screen.getByRole('button', { name: 'Locate' })
      await userEvent.click(locateButton)
      expect(onLocateModel).toHaveBeenCalledWith('1')
    })
  })
})

describe('MissingModelCard (OSS)', () => {
  beforeEach(() => {
    i18n.global.setLocaleMessage('en', enMessages)
    mockIsCloud.value = false
  })

  afterEach(() => {
    mockIsCloud.value = true
  })

  it('shows directory name instead of "Import Not Supported" for unsupported groups', () => {
    mountCard({
      missingModelGroups: [
        makeGroup({ directory: 'checkpoints', isAssetSupported: false })
      ]
    })
    expect(getRows()[0].getAttribute('data-directory')).toBe('checkpoints')
  })

  it('passes null directory for unknown category rows in OSS', () => {
    mountCard({
      missingModelGroups: [
        makeGroup({ directory: null, isAssetSupported: false })
      ]
    })
    expect(getRows()[0].hasAttribute('data-directory')).toBe(false)
  })

  it('shows Download all above the model rows when one model is downloadable', () => {
    mountCard({
      missingModelGroups: [makeGroup({ withDownloadUrls: true })]
    })

    const actions = screen.getByTestId('missing-model-actions')
    expect(actions).toBeVisible()
    expect(actions.compareDocumentPosition(getRows()[0])).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    expect(
      within(actions).getByRole('button', { name: /Download all/ })
    ).toBeVisible()
  })

  it('clears and repeats the same announcement when gating returns', async () => {
    useGatedHintSentinels()
    const group = makeGroup({ withDownloadUrls: true })
    mountCard({ missingModelGroups: [group] })

    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()
    expect(screen.queryByRole('note')).not.toBeInTheDocument()

    const store = useMissingModelStore()
    const modelUrl =
      'https://huggingface.co/comfy/test/resolve/main/model.safetensors'
    store.gatedRepoUrls[modelUrl] = 'https://huggingface.co/comfy/test'
    await nextTick()

    expect(screen.getByRole('note')).toHaveTextContent(
      'GATED NOTE: SINGULAR GATED MODEL'
    )
    expect(status).toHaveTextContent('GATED NOTE: SINGULAR GATED MODEL')

    delete store.gatedRepoUrls[modelUrl]
    await nextTick()

    expect(screen.queryByRole('note')).not.toBeInTheDocument()
    expect(status).toBeEmptyDOMElement()

    store.gatedRepoUrls[modelUrl] = 'https://huggingface.co/comfy/test'
    await nextTick()

    expect(screen.getByRole('note')).toHaveTextContent(
      'GATED NOTE: SINGULAR GATED MODEL'
    )
    expect(status).toHaveTextContent('GATED NOTE: SINGULAR GATED MODEL')
  })

  it('shows plural guidance without announcing warm cached gating', () => {
    useGatedHintSentinels()
    const modelNames = ['first.safetensors', 'second.safetensors']
    const group = makeGroup({ modelNames, withDownloadUrls: true })
    const gatedRepoUrls = Object.fromEntries(
      modelNames.map((name) => [
        `https://huggingface.co/comfy/test/resolve/main/${name}`,
        'https://huggingface.co/comfy/test'
      ])
    )

    mountCard({ missingModelGroups: [group] }, undefined, gatedRepoUrls)

    expect(screen.getByRole('note')).toHaveTextContent(
      'GATED NOTE: 2 PLURAL GATED MODELS'
    )
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('associates Download all with visible gated model guidance', async () => {
    const group = makeGroup({ withDownloadUrls: true })
    const url =
      'https://huggingface.co/comfy/test/resolve/main/model.safetensors'
    mountCard({ missingModelGroups: [group] })

    useMissingModelStore().gatedRepoUrls[url] =
      'https://huggingface.co/comfy/test'
    await nextTick()

    const hint = screen.getByRole('note')
    expect(hint.id).not.toBe('')
    expect(screen.getByTestId('missing-model-download-all')).toHaveAttribute(
      'aria-describedby',
      hint.id
    )
  })

  it('does not show or describe untrusted gated guidance', async () => {
    const group = makeGroup({ withDownloadUrls: true })
    const url =
      'https://huggingface.co/comfy/test/resolve/main/model.safetensors'
    mountCard({
      missingModelGroups: [group]
    })

    useMissingModelStore().gatedRepoUrls[url] = 'https://example.com/untrusted'
    await nextTick()

    expect(screen.queryByRole('note')).not.toBeInTheDocument()
    expect(
      screen.getByTestId('missing-model-download-all')
    ).not.toHaveAttribute('aria-describedby')
  })

  it('does not show gated guidance for a model that is not downloadable', async () => {
    const group = makeGroup({
      modelNames: ['model.bin'],
      withDownloadUrls: true
    })
    const url = 'https://huggingface.co/comfy/test/resolve/main/model.bin'
    mountCard({ missingModelGroups: [group] })

    useMissingModelStore().gatedRepoUrls[url] =
      'https://huggingface.co/comfy/test'
    await nextTick()

    expect(
      screen.queryByTestId('missing-model-gated-hint')
    ).not.toBeInTheDocument()
  })

  it('routes Download all through the shared missing-model download handler', async () => {
    mountCard({
      missingModelGroups: [
        makeGroup({
          withDownloadUrls: true,
          modelNames: ['first.safetensors', 'second.safetensors']
        })
      ]
    })

    await userEvent.click(screen.getByTestId('missing-model-download-all'))

    expect(mockDownloadModel).toHaveBeenCalledTimes(2)
    expect(mockDownloadModel).toHaveBeenCalledWith(
      {
        name: 'first.safetensors',
        url: 'https://huggingface.co/comfy/test/resolve/main/first.safetensors',
        directory: 'checkpoints'
      },
      {}
    )
    expect(mockDownloadModel).toHaveBeenCalledWith(
      {
        name: 'second.safetensors',
        url: 'https://huggingface.co/comfy/test/resolve/main/second.safetensors',
        directory: 'checkpoints'
      },
      {}
    )
  })

  it.for([
    {
      known: 'every size',
      fileSizes: {
        'https://huggingface.co/comfy/test/resolve/main/first.safetensors': 2048,
        'https://huggingface.co/comfy/test/resolve/main/second.safetensors': 2048
      },
      label: /^Download all \(4 KB\)$/
    },
    {
      known: 'one of two sizes',
      fileSizes: {
        'https://huggingface.co/comfy/test/resolve/main/first.safetensors': 2048
      },
      label: /^Download all$/
    }
  ])(
    'labels Download all as $label when $known is known',
    async ({ fileSizes, label }) => {
      mountCard({
        missingModelGroups: [
          makeGroup({
            withDownloadUrls: true,
            modelNames: ['first.safetensors', 'second.safetensors']
          })
        ]
      })

      Object.assign(useMissingModelStore().fileSizes, fileSizes)
      await nextTick()

      expect(
        screen.getByTestId('missing-model-download-all')
      ).toHaveTextContent(label, { normalizeWhitespace: true })
    }
  )

  it('hides Download all when no model is downloadable', () => {
    mountCard()

    expect(
      screen.queryByRole('button', { name: /Download all/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('missing-model-actions')
    ).not.toBeInTheDocument()
  })

  it('logs missing-model card impression and download_all action with active workflow_name and search_id', async () => {
    useWorkflowTemplatesStore().knownTemplateNames = new Set(['flux-fill'])
    useWorkflowStore().activeWorkflow = fromPartial({
      instanceId: 'wf-1',
      filename: 'flux-fill',
      fullFilename: 'flux-fill.json',
      searchId: 'search-card-1',
      searchSessionId: 'session-card-1'
    })

    mountCard({
      missingModelGroups: [
        makeGroup({
          withDownloadUrls: true,
          modelNames: ['first.safetensors', 'second.safetensors']
        })
      ]
    })

    expect(useTelemetry()?.trackMissingModelsShown).toHaveBeenCalledWith({
      surface: 'error_panel',
      missing_model_count: 2,
      downloadable_count: 2,
      gated_count: 0,
      is_template: true,
      workflow_name: 'flux-fill',
      search_id: 'search-card-1',
      search_session_id: 'session-card-1'
    })

    await userEvent.click(screen.getByTestId('missing-model-download-all'))

    expect(useTelemetry()?.trackMissingModelsAction).toHaveBeenCalledWith({
      surface: 'error_panel',
      action: 'download_all',
      missing_model_count: 2,
      is_template: true,
      workflow_name: 'flux-fill',
      search_id: 'search-card-1',
      search_session_id: 'session-card-1'
    })

    useWorkflowStore().activeWorkflow = null
    useWorkflowTemplatesStore().knownTemplateNames = new Set()
  })
})
