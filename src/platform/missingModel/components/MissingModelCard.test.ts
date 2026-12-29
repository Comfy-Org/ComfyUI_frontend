import { getActivePinia } from 'pinia'
import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type {
  MissingModelGroup,
  MissingModelViewModel
} from '@/platform/missingModel/types'
import { downloadModel } from '@/platform/missingModel/missingModelDownload'
import { useMissingModelStore } from '@/platform/missingModel/missingModelStore'
import { usePortableModelDownloadStore } from '@/platform/missingModel/portableModelDownloadStore'
import { api } from '@/scripts/api'

const mockDownloadModel = vi.mocked(downloadModel)

vi.mock(import('@/platform/missingModel/missingModelDownload'), { spy: true })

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
          v-if="downloadOnServer"
          :disabled="downloadDisabled"
          class="download-trigger"
          @click="$emit('download-model', {
            name: model.representative.name,
            url: model.representative.url,
            directory: model.representative.directory
          })"
        >
          Download {{ model.name }}
        </button>
        <button
          class="locate-trigger"
          @click="$emit('locate-model', model?.representative?.nodeId)"
        >
          Locate
        </button>
      </div>
    `,
    props: [
      'model',
      'directory',
      'isAssetSupported',
      'canCloudImport',
      'downloadOnServer',
      'downloadDisabled'
    ],
    emits: ['locate-model', 'download-model']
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
      plugins: [getActivePinia()!, PrimeVue, i18n]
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

  it('shows Download all at the bottom when one model is downloadable', () => {
    mountCard({
      missingModelGroups: [makeGroup({ withDownloadUrls: true })]
    })

    const actions = screen.getByTestId('missing-model-actions')
    expect(actions).toBeVisible()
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

  it('starts one portable batch containing every downloadable model', async () => {
    const supportsDestinationSelection = vi
      .spyOn(api, 'serverSupportsFeature')
      .mockReturnValue(false)
    useMissingModelStore().setFolderPaths({
      vae: ['/models/vae', '/shared/vae']
    })
    const start = vi
      .spyOn(usePortableModelDownloadStore(), 'start')
      .mockResolvedValue(undefined)
    mountCard({
      missingModelGroups: [
        makeGroup({
          withDownloadUrls: true,
          directory: 'diffusion_models',
          modelNames: ['diffusion.safetensors']
        }),
        makeGroup({
          withDownloadUrls: true,
          directory: 'vae',
          modelNames: ['vae.safetensors']
        })
      ]
    })

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    await userEvent.click(screen.getByTestId('missing-model-download-all'))

    expect(start).toHaveBeenCalledWith([
      {
        name: 'vae.safetensors',
        url: 'https://huggingface.co/comfy/test/resolve/main/vae.safetensors',
        directory: 'vae'
      },
      {
        name: 'diffusion.safetensors',
        url: 'https://huggingface.co/comfy/test/resolve/main/diffusion.safetensors',
        directory: 'diffusion_models'
      }
    ])
    expect(mockDownloadModel).not.toHaveBeenCalled()
    supportsDestinationSelection.mockRestore()
  })

  it('shows the configured destination and uses the selected root for one model or all models', async () => {
    const start = vi
      .spyOn(usePortableModelDownloadStore(), 'start')
      .mockResolvedValue(undefined)
    const supportsDestinationSelection = vi
      .spyOn(api, 'serverSupportsFeature')
      .mockImplementation(
        (feature) => feature === 'supports_model_download_destination_selection'
      )
    useMissingModelStore().setFolderPaths({
      vae: ['/models/vae', '/shared/vae'],
      diffusion_models: ['/models/diffusion_models']
    })
    mountCard({
      missingModelGroups: [
        makeGroup({
          directory: 'vae',
          withDownloadUrls: true,
          modelNames: ['vae.safetensors']
        }),
        makeGroup({
          directory: 'diffusion_models',
          withDownloadUrls: true,
          modelNames: ['model.safetensors']
        })
      ]
    })
    const selector = screen.getByRole('combobox', { name: 'vae' })
    expect(selector).toHaveValue('/models/vae')
    expect(screen.getByText('/models/diffusion_models')).toBeVisible()
    await userEvent.selectOptions(selector, '/shared/vae')
    await userEvent.click(
      screen.getByRole('button', { name: 'Download vae.safetensors' })
    )
    const vae = {
      name: 'vae.safetensors',
      url: 'https://huggingface.co/comfy/test/resolve/main/vae.safetensors',
      directory: 'vae',
      path_index: 1
    }
    expect(start).toHaveBeenLastCalledWith([vae])
    await userEvent.click(screen.getByTestId('missing-model-download-all'))
    expect(start).toHaveBeenLastCalledWith([
      vae,
      {
        name: 'model.safetensors',
        url: 'https://huggingface.co/comfy/test/resolve/main/model.safetensors',
        directory: 'diffusion_models'
      }
    ])
    expect(mockDownloadModel).not.toHaveBeenCalled()
    supportsDestinationSelection.mockRestore()
  })

  it('names failed models after a partial portable download', () => {
    usePortableModelDownloadStore().state = {
      phase: 'finished',
      models: [
        {
          name: 'first.safetensors',
          directory: 'checkpoints',
          status: 'completed',
          bytes_downloaded: 12,
          bytes_total: 12,
          error: null
        },
        {
          name: 'second.safetensors',
          directory: 'checkpoints',
          status: 'failed',
          bytes_downloaded: 0,
          bytes_total: null,
          error: 'HTTP 403'
        }
      ]
    }
    mountCard({
      missingModelGroups: [
        makeGroup({
          withDownloadUrls: true,
          modelNames: ['first.safetensors', 'second.safetensors']
        })
      ]
    })

    expect(
      screen.getByText('Downloads complete: 1/2. Failed: second.safetensors.')
    ).toHaveAttribute('role', 'status')
    expect(screen.getByTestId('missing-model-download-all')).toBeEnabled()
  })

  it('hides Download all when no model is downloadable', () => {
    mountCard()

    expect(
      screen.queryByRole('button', { name: /Download all/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('missing-model-actions')
    ).not.toBeInTheDocument()
  })
})
