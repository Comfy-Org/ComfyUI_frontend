import { composeStories } from '@storybook/vue3'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import type { Component } from 'vue'
import { defineComponent, ref } from 'vue'

import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import PopoverContent from '@comfyorg/design-system/popover/PopoverContent'
import * as assetBrowserModalStories from '@/platform/assets/components/AssetBrowserModal.stories'
import * as mediaLightboxStories from '@/platform/assets/components/MediaLightbox.stories'
import * as assetBrowserDialogStories from '@/platform/assets/composables/useAssetBrowserDialog.stories'
import * as jobDetailsPopoverStories from '@/platform/queue/components/job/JobDetailsPopover.stories'
import { i18n } from '@/i18n'
import { ComfyDialog } from '@/scripts/ui/dialog'
import { registerStorybookApp } from '@/storybook/mocks/app'
import { isModalOpen } from '@/utils/modalUtil'

/**
 * `isModalOpen` recognises overlays by their rendered markup, so hand-written
 * DOM fixtures only ever test it against what their author believed the
 * components emit. #15639 is what that gap costs: a PrimeVue `Popover`
 * announced `aria-modal="true"`, nobody knew, and Ctrl+S stopped saving
 * whenever one was on screen. PrimeVue has since been removed, but the same
 * question applies to every overlay vocabulary that replaced it.
 *
 * These cases mount the real components and pin whether each must suppress the
 * app's global keybindings. `modalUtil.test.ts` covers the predicate's logic;
 * this file covers its premises.
 */

const NO_MANAGED_DIALOGS = 0

/**
 * The overlay vocabularies in use, keyed by how a component reaches for one.
 * Every overlay in the app is one of these composed into something bigger, and
 * the gate reads attributes each library emits unconditionally, so one case
 * pins how the gate treats every component built on that vocabulary. That is
 * also why the gate must never key on anything a call site can switch off.
 *
 * What it does not pin is whether that treatment is still *right* for a call
 * site that changes the surface's blocking semantics. Reka's `modal` prop is
 * the live example: `<Popover modal>` inerts the page, and the gate reports no
 * modal, because popper content is excluded wholesale. Nothing passes it today.
 * A call site that does needs its own case, and a decision about the gate.
 *
 * Sibling entries from the same libraries are listed even when nothing uses
 * them yet, so adopting one trips the coverage guard below. A whole new overlay
 * library would not: that is the limit of a source scan, and it is a far more
 * visible event than reusing a vocabulary the app already ships.
 */
const OVERLAY_VOCABULARIES = {
  'Reka Dialog': /\bDialogRoot\b|\bDialogContent\b|design-system\/dialog\//,
  'Reka Popover': /\bPopoverRoot\b|\bPopoverContent\b|design-system\/popover\//,
  'Reka AlertDialog': /\bAlertDialogRoot\b|\bAlertDialogContent\b/,
  'hand-written ARIA modal': /aria-modal/,
  'native dialog': /<dialog[\s>]|createElement\('dialog'\)|showModal\(/,
  'legacy ComfyDialog': /comfy-modal/
} as const

type OverlayVocabulary = keyof typeof OVERLAY_VOCABULARIES

type User = ReturnType<typeof userEvent.setup>

interface OverlayCase {
  label: string
  /** Vocabularies this case puts through the gate, if any. */
  covers?: OverlayVocabulary[]
  /** Puts the overlay on screen the way a user would. */
  open: (user: User) => Promise<void>
  /**
   * Something `open` must have put on screen. Without it a surface that
   * silently stopped rendering would still satisfy every `blocksShortcuts:
   * false` case, which is most of them.
   */
  onScreen: () => HTMLElement
  /** Whether the surface must suppress the app's global keybindings. */
  blocksShortcuts: boolean
}

/**
 * What `.storybook/preview.ts` installs through Storybook's `setup()`, which
 * only Storybook's own renderer replays. Pinia comes from the global test setup.
 */
beforeAll(() => registerStorybookApp())

function mount(component: Component): void {
  render(component, { global: { plugins: [i18n] } })
}

/**
 * The design-system packages' stories are not importable from the app, so
 * their two overlay primitives are mounted the way the stories mount them.
 */
const RekaDialogHost = defineComponent({
  components: {
    Dialog,
    DialogContent,
    DialogOverlay,
    DialogPortal,
    DialogTitle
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
  `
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
  `
})

/** Overlays reached through a story, so the story doubles as the fixture. */
const storyCases: OverlayCase[] = [
  {
    label: 'the media lightbox',
    covers: ['hand-written ARIA modal'],
    open: async (user) => {
      mount(composeStories(mediaLightboxStories).SingleImage)
      await user.click(screen.getByRole('button', { name: 'Open lightbox' }))
    },
    onScreen: () => screen.getByRole('dialog', { name: 'Gallery' }),
    blocksShortcuts: true
  },
  {
    label: 'the job details panel',
    open: async () => {
      mount(composeStories(jobDetailsPopoverStories).Queued)
    },
    onScreen: () => screen.getByText('Job Details'),
    blocksShortcuts: false
  },
  {
    label: 'a bare AssetBrowserModal',
    open: async () => {
      mount(composeStories(assetBrowserModalStories).Default)
    },
    onScreen: () => screen.getByLabelText('Search models'),
    blocksShortcuts: false
  },
  {
    // The story hand-rolls the scrim; in the app this modal is opened through
    // the managed dialog stack, which gates on its own count.
    label: 'the asset browser behind its own scrim',
    open: async (user) => {
      mount(composeStories(assetBrowserDialogStories).Demo)
      await user.click(
        screen.getByRole('button', { name: 'Browse Checkpoints' })
      )
    },
    onScreen: () => screen.getByLabelText('Search models'),
    blocksShortcuts: false
  }
]

/** Overlays no app story reaches, mounted directly. */
const unstoriedCases: OverlayCase[] = [
  {
    label: 'a Reka Popover',
    covers: ['Reka Popover'],
    open: async (user) => {
      mount(RekaPopoverHost)
      await user.click(screen.getByRole('button', { name: 'Open popover' }))
    },
    onScreen: () => screen.getByText('Popover item'),
    blocksShortcuts: false
  },
  {
    label: 'a Reka Dialog',
    covers: ['Reka Dialog'],
    open: async (user) => {
      mount(RekaDialogHost)
      await user.click(screen.getByRole('button', { name: 'Open dialog' }))
    },
    onScreen: () => screen.getByText('Are you sure?'),
    blocksShortcuts: true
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
    blocksShortcuts: true
  },
  {
    label: 'an open ComfyDialog',
    covers: ['legacy ComfyDialog'],
    open: async () => {
      new ComfyDialog().show('Something went wrong')
    },
    onScreen: () => screen.getByText('Something went wrong'),
    blocksShortcuts: true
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
    blocksShortcuts: false
  }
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

  /** The app, plus the shared components it composes its overlays from. */
  const SOURCE_ROOTS = ['src', join('packages', 'design-system', 'src')]

  /** The gate's own selector strings are not markup the app renders. */
  const GATE_SOURCE = join('src', 'utils', 'modalUtil.ts')

  function sourceFiles(root: string): string[] {
    return readdirSync(join(REPO_ROOT, root), {
      recursive: true,
      encoding: 'utf8'
    }).map((file) => join(root, file))
  }

  function vocabulariesUsedInSource(): OverlayVocabulary[] {
    const sources = SOURCE_ROOTS.flatMap(sourceFiles)
      .filter(
        (file) =>
          /\.(vue|tsx?)$/.test(file) &&
          !/\.(test|spec|stories)\.tsx?$/.test(file) &&
          file !== GATE_SOURCE
      )
      .map((file) => readFileSync(join(REPO_ROOT, file), 'utf8'))

    return Object.entries(OVERLAY_VOCABULARIES)
      .filter(([, marker]) => sources.some((source) => marker.test(source)))
      .map(([vocabulary]) => vocabulary as OverlayVocabulary)
  }

  it('classifies every overlay vocabulary the app renders', () => {
    const classified = new Set(
      overlayCases.flatMap(({ covers }) => covers ?? [])
    )

    const unclassified = vocabulariesUsedInSource()
      .filter((vocabulary) => !classified.has(vocabulary))
      .map((vocabulary) => `${vocabulary} - add a case to overlayCases`)

    expect(unclassified).toEqual([])
  })
})
