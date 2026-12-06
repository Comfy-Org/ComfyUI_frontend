import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, within } from 'storybook/test'
import { computed, provide, ref, watch } from 'vue'

import { assetPreview } from '@/platform/assets/utils/mediaPreviewUtil'
import type { AssetKind } from '@/types/widgetTypes'

import FormDropdown from './FormDropdown.vue'
import FormDropdownMenuItem from './FormDropdownMenuItem.vue'
import { AssetKindKey } from './types'
import type { FormDropdownItem } from './types'

const variedImages: FormDropdownItem[] = Object.entries(
  import.meta.glob<string>('@e2e/assets/images/picker-*', {
    eager: true,
    query: '?url',
    import: 'default'
  })
).map(([path, url]) => {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return {
    id: name,
    name,
    preview: assetPreview({
      name,
      mime_type: name.endsWith('.webp') ? 'image/webp' : 'image/png',
      preview_url: url
    })
  }
})

const images: FormDropdownItem[] = [
  ...variedImages,
  ...Array.from({ length: 16 }, (_, index) => {
    const name = `fennec-daisies-${String(index + 1).padStart(2, '0')}.png`
    return {
      id: name,
      name,
      preview: assetPreview({
        name,
        mime_type: 'image/png',
        preview_url: '/assets/images/fennec-daisies.png'
      })
    }
  })
]

const videos: FormDropdownItem[] = [
  {
    id: 'wide',
    name: 'wide.webm',
    preview: assetPreview({
      name: 'wide.webm',
      mime_type: 'video/webm',
      preview_url: new URL(
        '../../../../../../../../browser_tests/assets/video/video-preview-wide.webm',
        import.meta.url
      ).href
    })
  },
  {
    id: 'portrait',
    name: 'portrait.webm',
    preview: assetPreview({
      name: 'portrait.webm',
      mime_type: 'video/webm',
      preview_url: new URL(
        '../../../../../../../../browser_tests/assets/video/video-preview-portrait.webm',
        import.meta.url
      ).href
    })
  }
]

const meta: Meta<{
  kind: Extract<AssetKind, 'image' | 'video'>
  uploadable: boolean
  disabled: boolean
  multiple: boolean | number
}> = {
  title: 'Widgets/FormDropdown',
  component: FormDropdown,
  tags: ['autodocs'],
  args: { kind: 'image', uploadable: true, disabled: false, multiple: false },
  argTypes: { kind: { control: 'radio', options: ['image', 'video'] } },
  render: (args) => ({
    components: { FormDropdown },
    setup() {
      const items = computed(() => (args.kind === 'image' ? images : videos))
      const selected = ref(new Set<string>())
      watch(items, (next) => (selected.value = new Set([next[0].id])), {
        immediate: true
      })
      provide(
        AssetKindKey,
        computed(() => args.kind)
      )
      return { args, items, selected }
    },
    template: `
      <div class="mx-auto w-full max-w-103 rounded-lg bg-node p-4">
        <FormDropdown
          v-model:selected="selected"
          :items="items"
          :placeholder="args.kind === 'image' ? 'Select image...' : 'Select video...'"
          :accept="args.kind === 'image' ? 'image/*,.exr' : 'video/*'"
          :uploadable="args.uploadable"
          :disabled="args.disabled"
          :multiple="args.multiple"
        />
      </div>
    `
  })
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const UnavailablePreviews: Story = {
  render: () => ({
    components: { FormDropdownMenuItem },
    setup() {
      const items = [
        { name: 'studio-light.exr', mime_type: 'image/x-exr' },
        {
          name: 'checkpoint.safetensors',
          mime_type: 'application/octet-stream'
        },
        {
          name: 'expired-image.png',
          mime_type: 'image/png',
          preview_url: '/unavailable/image.png'
        },
        {
          name: 'expired-video.mp4',
          mime_type: 'video/mp4',
          preview_url: '/unavailable/video.mp4'
        }
      ].map((asset) => ({ name: asset.name, preview: assetPreview(asset) }))
      return { items }
    },
    template: `
      <div class="grid w-2xl grid-cols-4 gap-4 rounded-lg bg-node p-4">
        <FormDropdownMenuItem
          v-for="(item, index) in items"
          :key="item.name"
          v-bind="item"
          :index="index"
          :selected="false"
          layout="grid"
        />
      </div>
    `
  })
}

export const BrowseMedia: Story = {
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    const { name } = (args.kind === 'image' ? images : videos)[0]
    await userEvent.click(canvas.getByRole('button', { name }))
    const picker = within(canvasElement.ownerDocument.body).getByRole('dialog')
    await expect(picker).toBeVisible()
    await expect(within(picker).getByText(name)).toBeVisible()
  }
}
