import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createUuidv4 } from '@comfyorg/graph-model/uuid'
import { widgetId as toWidgetId } from '@comfyorg/graph-model/widgetId'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fn, waitFor, within } from 'storybook/test'
import { onBeforeUnmount, ref, watch } from 'vue'

import WidgetSelectDefault from './WidgetSelectDefault.vue'

const meta: Meta<{
  value: string
  width: number
  advanced: boolean
  disabled: boolean
  filenameSummary: boolean
  options: string[]
  onChange: ReturnType<typeof fn>
}> = {
  title: 'Widgets/WidgetSelectDefault',
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  args: {
    value: 'None',
    width: 320,
    advanced: false,
    disabled: false,
    filenameSummary: true,
    options: [
      'None',
      'studio/models/portrait.safetensors',
      'studio/models/landscape.safetensors',
      'archive/portrait.safetensors',
    ],
    onChange: fn(),
  },
  render: (args) => ({
    components: { WidgetSelectDefault },
    setup() {
      const value = ref(args.value)
      watch(
        () => args.value,
        (next) => {
          value.value = next
        },
      )
      const graphId = createUuidv4()
      const widgetId = toWidgetId(graphId, toNodeId(1), 'ckpt_name')
      const store = useWidgetValueStore()
      watch(
        () => ({
          value: value.value,
          options: {
            values: args.options,
            disabled: args.disabled,
            advanced: args.advanced,
          },
        }),
        ({ value, options }) => {
          store.registerWidget(widgetId, { type: 'COMBO', value, options })
          store.setValue(widgetId, value)
        },
        { immediate: true },
      )
      onBeforeUnmount(() => store.clearGraph(graphId))
      return { args, widgetId, value }
    },
    template: `
      <div class="flex flex-col gap-4 rounded-lg bg-node p-4 text-xs" :style="{ width: args.width + 'px' }">
        <output aria-label="Selected model" class="break-all text-muted-foreground">{{ value }}</output>
        <WidgetSelectDefault v-model="value" :widget-id :filename-summary="args.filenameSummary" @update:model-value="args.onChange" />
      </div>
    `,
  }),
}

export default meta
type Story = StoryObj<typeof meta>

function labyrinthBranch(directory: string, depth: number): string[] {
  return [
    ...Array.from(
      { length: 3 },
      (_, index) => `${directory}/model-${index}.safetensors`,
    ),
    ...(depth === 0
      ? []
      : Array.from({ length: 3 }, (_, index) =>
          labyrinthBranch(`${directory}/door-${index}`, depth - 1),
        ).flat()),
  ]
}

const labyrinthCorridor = Array.from(
  { length: 48 },
  (_, index) => `turn-${String(index + 1).padStart(2, '0')}`,
)
const labyrinthDeepFolder = [
  'Labyrinth',
  'vault',
  ...labyrinthCorridor.slice(0, 40),
].join('/')
const labyrinthOptions = [
  'None',
  ...labyrinthBranch('Labyrinth/atrium', 7),
  ...labyrinthCorridor.flatMap((_, index) => {
    const directory = [
      'Labyrinth',
      'vault',
      ...labyrinthCorridor.slice(0, index + 1),
    ].join('/')
    return [
      `${directory}/anchor.safetensors`,
      `${directory}/exit.safetensors`,
      ...Array.from({ length: 3 }, (_, branch) => [
        `${directory}/detour-${branch}/portrait.safetensors`,
        `${directory}/detour-${branch}/landscape.safetensors`,
      ]).flat(),
    ]
  }),
]

export const Default: Story = {
  args: {
    value: 'portrait.safetensors',
    width: 300,
    filenameSummary: false,
    options: ['portrait.safetensors', 'landscape.safetensors'],
  },
}

export const MissingModel: Story = {
  args: { ...Default.args, value: 'missing-model.safetensors' },
  play: async ({ canvas, userEvent }) => {
    const trigger = canvas.getByRole('combobox', { name: 'ckpt_name' })
    await expect(trigger).toHaveAttribute('aria-invalid', 'true')
    await userEvent.tab()
    await expect(trigger).toHaveFocus()
  },
}

export const Folders: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole('combobox', { name: 'ckpt_name' }))
    const popup = within(canvasElement.ownerDocument.body)
    await expect(
      popup.getByRole('option', { name: 'Folder: studio' }),
    ).toBeVisible()
  },
}

export const NestedFolder: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    const trigger = canvas.getByRole('combobox', { name: 'ckpt_name' })
    const popup = within(canvasElement.ownerDocument.body)
    await userEvent.click(trigger)
    await userEvent.click(popup.getByRole('option', { name: 'Folder: studio' }))
    await userEvent.click(popup.getByRole('option', { name: 'Folder: models' }))
    await userEvent.click(
      popup.getByRole('button', { name: 'Back: studio / models' }),
    )
    await expect(
      popup.getByRole('option', { name: 'Folder: models' }),
    ).toBeVisible()
    await expect(canvas.getByLabelText('Selected model')).toHaveTextContent(
      'None',
    )
    await userEvent.click(popup.getByRole('option', { name: 'Folder: models' }))
    await userEvent.click(
      popup.getByRole('option', { name: 'landscape.safetensors' }),
    )
    await expect(canvas.getByLabelText('Selected model')).toHaveTextContent(
      'studio/models/landscape.safetensors',
    )
    await expect(trigger).toHaveTextContent('landscape.safetensors')
    await userEvent.click(trigger)
    await expect(
      popup.getByRole('option', {
        name: 'landscape.safetensors',
        selected: true,
      }),
    ).toBeVisible()
  },
}

export const EmptySearch: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    const popup = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByRole('combobox', { name: 'ckpt_name' }))
    await userEvent.click(popup.getByRole('option', { name: 'Folder: studio' }))
    const search = popup.getByRole('combobox', { name: 'Search' })
    await userEvent.type(search, 'missing-model')
    await expect(popup.getByRole('status', { name: '' })).toHaveTextContent(
      'No Results Found',
    )
    await expect(search).not.toHaveAttribute('aria-activedescendant')
    await userEvent.clear(search)
    await expect(
      popup.getByRole('option', { name: 'Folder: models' }),
    ).toBeVisible()
    await userEvent.type(search, 'missing-model')
    await expect(canvas.getByLabelText('Selected model')).toHaveTextContent(
      'None',
    )
  },
}

export const WindowsPaths: Story = {
  args: {
    options: [
      'None',
      'studio\\models\\portrait.safetensors',
      'studio\\models\\landscape.safetensors',
    ],
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const popup = within(canvasElement.ownerDocument.body)
    const trigger = canvas.getByRole('combobox', { name: 'ckpt_name' })
    await userEvent.click(trigger)
    await userEvent.click(popup.getByRole('option', { name: 'Folder: studio' }))
    await userEvent.click(popup.getByRole('option', { name: 'Folder: models' }))
    await userEvent.click(
      popup.getByRole('option', { name: 'portrait.safetensors' }),
    )
    await expect(canvas.getByLabelText('Selected model')).toHaveTextContent(
      'studio\\models\\portrait.safetensors',
    )
    await userEvent.click(trigger)
    await expect(
      popup.getByRole('option', {
        name: 'portrait.safetensors',
        selected: true,
      }),
    ).toBeVisible()
  },
}

export const DeepSearch: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    const popup = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByRole('combobox', { name: 'ckpt_name' }))
    await userEvent.click(popup.getByRole('option', { name: 'Folder: studio' }))
    await userEvent.click(popup.getByRole('option', { name: 'Folder: models' }))
    await userEvent.type(
      popup.getByRole('combobox', { name: 'Search' }),
      'PORTRAIT',
    )
    await expect(
      popup.getByRole('option', { name: 'archive/portrait.safetensors' }),
    ).toBeVisible()
    await expect(
      popup.getByRole('option', { name: 'studio/models/portrait.safetensors' }),
    ).toBeVisible()
  },
}

export const SelectedFolder: Story = {
  args: {
    value: 'studio/models/model_0999.safetensors',
    options: Array.from(
      { length: 1000 },
      (_, index) =>
        `studio/models/model_${String(index).padStart(4, '0')}.safetensors`,
    ),
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole('combobox', { name: 'ckpt_name' }))
    const popup = within(canvasElement.ownerDocument.body)
    const selected = await popup.findByRole('option', {
      name: 'model_0999.safetensors',
      selected: true,
    })
    await waitFor(() =>
      expect(popup.getByRole('combobox', { name: 'Search' })).toHaveAttribute(
        'aria-activedescendant',
        selected.id,
      ),
    )
  },
}

export const ManyOptions: Story = {
  parameters: { layout: 'fullscreen' },
  args: {
    value: 'model_00.safetensors',
    options: Array.from(
      { length: 40 },
      (_, index) => `model_${String(index).padStart(2, '0')}.safetensors`,
    ),
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole('combobox', { name: 'ckpt_name' }))
    const popup = within(canvasElement.ownerDocument.body)
    await waitFor(async () => {
      const viewport = popup.getByRole('listbox').getBoundingClientRect()
      const option = popup
        .getByRole('option', { name: 'model_14.safetensors' })
        .getBoundingClientRect()
      await expect(option.top).toBeGreaterThanOrEqual(viewport.top)
      await expect(option.bottom).toBeLessThanOrEqual(viewport.bottom)
    })
  },
}

export const Labyrinth: Story = {
  args: {
    value: `${labyrinthDeepFolder}/anchor.safetensors`,
    options: labyrinthOptions,
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const popup = within(canvasElement.ownerDocument.body)
    const trigger = canvas.getByRole('combobox', { name: 'ckpt_name' })
    const previous = canvas.getByRole('button', { name: 'ckpt_name: Previous' })
    const next = canvas.getByRole('button', { name: 'ckpt_name: Next' })
    await userEvent.click(trigger)
    await userEvent.click(popup.getByRole('button', { name: /^Lock folder:/ }))
    await expect(previous).toBeDisabled()
    await expect(next).toBeEnabled()
    const search = popup.getByRole('combobox', { name: 'Search' })
    await userEvent.type(search, 'atrium')
    await expect(popup.getByRole('status', { name: '' })).toHaveTextContent(
      'No Results Found',
    )
    await userEvent.tab()
    await expect(
      popup.getByRole('button', { name: /^Unlock folder:/ }),
    ).toHaveFocus()
    await userEvent.keyboard(' ')
    await expect(search).toHaveFocus()
    await expect(search).toHaveValue('atrium')
    await expect(
      await popup.findByRole('option', {
        name: 'Labyrinth/atrium/model-0.safetensors',
      }),
    ).toBeVisible()
    await userEvent.clear(search)
    await userEvent.click(popup.getByRole('button', { name: /^Lock folder:/ }))
    await userEvent.click(
      popup.getByRole('option', { name: 'exit.safetensors' }),
    )
    await userEvent.click(previous)
    await expect(canvas.getByLabelText('Selected model')).toHaveTextContent(
      `${labyrinthDeepFolder}/anchor.safetensors`,
    )
    await expect(previous).toBeDisabled()
    await userEvent.click(trigger)
    await expect(
      popup.getByRole('option', { name: 'Folder: turn-41' }),
    ).toBeVisible()
    await expect(popup.queryByRole('button', { name: /^Back:/ })).toBeNull()
  },
}
