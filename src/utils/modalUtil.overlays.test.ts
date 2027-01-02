import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import PopoverContent from '@comfyorg/design-system/popover/PopoverContent'
import { composeStories } from '@storybook/vue3'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Component } from 'vue'
import { defineComponent, ref } from 'vue'

import { i18n } from '@/i18n'
import * as assetBrowserModalStories from '@/platform/assets/components/AssetBrowserModal.stories'
import * as mediaLightboxStories from '@/platform/assets/components/MediaLightbox.stories'
import * as assetBrowserDialogStories from '@/platform/assets/composables/useAssetBrowserDialog.stories'
import * as jobDetailsPopoverStories from '@/platform/queue/components/job/JobDetailsPopover.stories'
import { ComfyDialog } from '@/scripts/ui/dialog'
import { registerStorybookApp } from '@/storybook/mocks/app'
import { isModalOpen } from '@/utils/modalUtil'

const NO_MANAGED_DIALOGS = 0

const OVERLAY_VOCABULARIES = {
  'Reka Dialog': /\bDialogRoot\b|\bDialogContent\b|design-system\/dialog\//,
  'Reka Popover': /\bPopoverRoot\b|\bPopoverContent\b|design-system\/popover\//,
  'Reka AlertDialog': /\bAlertDialogRoot\b|\bAlertDialogContent\b/,
  'hand-written ARIA modal': /aria-modal/,
  'native dialog': /<dialog[\s>]|createElement\('dialog'\)|showModal\(/,
  'legacy ComfyDialog': /comfy-modal/,
} as const

type OverlayVocabulary = keyof typeof OVERLAY_VOCABULARIES

type User = ReturnType<typeof userEvent.setup>

interface OverlayCase {
  label: string
  covers?: OverlayVocabulary[]
  open: (user: User) => Promise<void>
  onScreen: () => HTMLElement
  blocksShortcuts: boolean
}

beforeAll(() => registerStorybookApp())

function mount(component: Component): void {
  render(component, { global: { plugins: [i18n] } })
}

const RekaDialogHost = defineComponent({
  components: {
    Dialog,
    DialogContent,
    DialogOverlay,
    DialogPortal,
    DialogTitle,
  },
  setup: () => ({ open: ref(false) }),
  template: `
    <button @click="open = true">Open dialog</button>
    <Dialog v-model:open="open">
      <DialogPortal>
        <DialogOverlay />
        <DialogContent>
          <DialogTitle>Are you sure?</DialogTitle>
        </DialogContent>
      </DialogPortal>
    </Dialog>
  `,
})

const RekaPopoverHost = defineComponent({
  components: { PopoverContent, PopoverRoot, PopoverTrigger },
  template: `
    <PopoverRoot>
      <PopoverTrigger>Open popover</PopoverTrigger>
      <PopoverContent>
        <p>Popover item</p>
      </PopoverContent>
    </PopoverRoot>
  `,
})

const storyCases: OverlayCase[] = [
  {
    label: 'the media lightbox',
    covers: ['hand-written ARIA modal'],
    open: async (user) => {
      mount(composeStories(mediaLightboxStories).SingleImage)
      await user.click(screen.getByRole('button', { name: 'Open lightbox' }))
    },
    onScreen: () => screen.getByRole('dialog', { name: 'Gallery' }),
    blocksShortcuts: true,
  },
  {
    label: 'the job details panel',
    open: async () => {
      mount(composeStories(jobDetailsPopoverStories).Queued)
    },
    onScreen: () => screen.getByText('Job Details'),
    blocksShortcuts: false,
  },
  {
    label: 'a bare AssetBrowserModal',
    open: async () => {
      mount(composeStories(assetBrowserModalStories).Default)
    },
    onScreen: () => screen.getByLabelText('Search models'),
    blocksShortcuts: false,
  },
  {
    label: 'the asset browser behind its own scrim',
    open: async (user) => {
      mount(composeStories(assetBrowserDialogStories).Demo)
      await user.click(
        screen.getByRole('button', { name: 'Browse Checkpoints' }),
      )
    },
    onScreen: () => screen.getByLabelText('Search models'),
    blocksShortcuts: false,
  },
]

const unstoriedCases: OverlayCase[] = [
  {
    label: 'a Reka Popover',
    covers: ['Reka Popover'],
    open: async (user) => {
      mount(RekaPopoverHost)
      await user.click(screen.getByRole('button', { name: 'Open popover' }))
    },
    onScreen: () => screen.getByText('Popover item'),
    blocksShortcuts: false,
  },
  {
    label: 'a Reka Dialog',
    covers: ['Reka Dialog'],
    open: async (user) => {
      mount(RekaDialogHost)
      await user.click(screen.getByRole('button', { name: 'Open dialog' }))
    },
    onScreen: () => screen.getByText('Are you sure?'),
    blocksShortcuts: true,
  },
  {
    label: 'a native dialog',
    covers: ['native dialog'],
    open: async () => {
      const dialog = document.createElement('dialog')
      dialog.textContent = 'Native dialog'
      document.body.appendChild(dialog).showModal()
    },
    onScreen: () => screen.getByText('Native dialog'),
    blocksShortcuts: true,
  },
  {
    label: 'an open ComfyDialog',
    covers: ['legacy ComfyDialog'],
    open: async () => {
      new ComfyDialog().show('Something went wrong')
    },
    onScreen: () => screen.getByText('Something went wrong'),
    blocksShortcuts: true,
  },
  {
    label: 'a closed ComfyDialog',
    covers: ['legacy ComfyDialog'],
    open: async () => {
      const dialog = new ComfyDialog()
      dialog.show('Something went wrong')
      dialog.close()
    },
    onScreen: () => screen.getByText('Something went wrong'),
    blocksShortcuts: false,
  },
]

const overlayCases = [...storyCases, ...unstoriedCases]

describe('overlay surfaces', () => {
  overlayCases.forEach(({ label, open, onScreen, blocksShortcuts }) => {
    const outcome = blocksShortcuts ? 'suppresses' : 'passes through'

    it(`${label} ${outcome} global shortcuts`, async () => {
      expect(isModalOpen(NO_MANAGED_DIALOGS)).toBe(false)

      await open(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }))

      expect(onScreen()).toBeInTheDocument()
      expect(isModalOpen(NO_MANAGED_DIALOGS)).toBe(blocksShortcuts)
    })
  })
})

describe('overlay coverage', () => {
  const REPO_ROOT = join(import.meta.dirname, '..', '..')

  const SOURCE_ROOTS = ['src', join('packages', 'design-system', 'src')]

  const GATE_SOURCE = join('src', 'utils', 'modalUtil.ts')

  function sourceFiles(root: string): string[] {
    return readdirSync(join(REPO_ROOT, root), {
      recursive: true,
      encoding: 'utf8',
    }).map((file) => join(root, file))
  }

  function vocabulariesUsedInSource(): OverlayVocabulary[] {
    const sources = SOURCE_ROOTS.flatMap(sourceFiles)
      .filter(
        (file) =>
          /\.(vue|tsx?)$/.test(file) &&
          !/\.(test|spec|stories)\.tsx?$/.test(file) &&
          file !== GATE_SOURCE,
      )
      .map((file) => readFileSync(join(REPO_ROOT, file), 'utf8'))

    return Object.entries(OVERLAY_VOCABULARIES)
      .filter(([, marker]) => sources.some((source) => marker.test(source)))
      .map(([vocabulary]) => vocabulary as OverlayVocabulary)
  }

  it('classifies every overlay vocabulary the app renders', () => {
    const classified = new Set(
      overlayCases.flatMap(({ covers }) => covers ?? []),
    )

    const unclassified = vocabulariesUsedInSource()
      .filter((vocabulary) => !classified.has(vocabulary))
      .map((vocabulary) => `${vocabulary} - add a case to overlayCases`)

    expect(unclassified).toEqual([])
  })
})
