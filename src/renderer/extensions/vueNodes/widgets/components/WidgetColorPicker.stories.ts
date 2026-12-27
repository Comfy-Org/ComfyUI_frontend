import type { IWidgetOptions } from '@comfyorg/graph-model/widgets'
import type { ColorFormat } from '@comfyorg/shared-frontend-utils/colorUtil'
import type {
  ComponentPropsAndSlots,
  Meta,
  StoryObj,
} from '@storybook/vue3-vite'
import { ref, toRefs } from 'vue'

import { useStoryWidget } from '@/storybook/mocks/useStoryWidget'

import WidgetColorPicker from './WidgetColorPicker.vue'

type WidgetOptions = IWidgetOptions & { format?: ColorFormat }

interface StoryArgs extends ComponentPropsAndSlots<typeof WidgetColorPicker> {
  format: ColorFormat
}

const meta: Meta<StoryArgs> = {
  title: 'Widgets/WidgetColorPicker',
  component: WidgetColorPicker,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  argTypes: {
    format: {
      control: 'select',
      options: ['hex', 'rgb', 'hsv', 'hsb'],
    },
  },
  args: {
    format: 'hex',
  },
  decorators: [
    (story) => ({
      components: { story },
      template:
        '<div class="grid grid-cols-[auto_1fr] gap-1 w-80"><story /></div>',
    }),
  ],
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  render: (args) => ({
    components: { WidgetColorPicker },
    setup() {
      const { format } = toRefs(args)
      const value = ref('#E06CBD')
      const widgetId = useStoryWidget<string, WidgetOptions>(() => ({
        name: 'color',
        type: 'STRING',
        value: '',
        options: { format: format.value },
      }))
      return { value, widgetId }
    },
    template: '<WidgetColorPicker :widget-id="widgetId" v-model="value" />',
  }),
}

export const RGBFormat: Story = {
  args: { format: 'rgb' },
  render: (args) => ({
    components: { WidgetColorPicker },
    setup() {
      const { format } = toRefs(args)
      const value = ref('#3498DB')
      const widgetId = useStoryWidget<string, WidgetOptions>(() => ({
        name: 'color',
        type: 'STRING',
        value: '',
        options: { format: format.value },
      }))
      return { value, widgetId }
    },
    template: '<WidgetColorPicker :widget-id="widgetId" v-model="value" />',
  }),
}

export const HSVFormat: Story = {
  args: { format: 'hsv' },
  render: (args) => ({
    components: { WidgetColorPicker },
    setup() {
      const { format } = toRefs(args)
      const value = ref('#2ECC71')
      const widgetId = useStoryWidget<string, WidgetOptions>(() => ({
        name: 'color',
        type: 'STRING',
        value: '',
        options: { format: format.value },
      }))
      return { value, widgetId }
    },
    template: '<WidgetColorPicker :widget-id="widgetId" v-model="value" />',
  }),
}

export const CustomColor: Story = {
  render: (args) => ({
    components: { WidgetColorPicker },
    setup() {
      const { format } = toRefs(args)
      const value = ref('#FF5733')
      const widgetId = useStoryWidget<string, WidgetOptions>(() => ({
        name: 'accent_color',
        type: 'STRING',
        value: '',
        options: { format: format.value },
      }))
      return { value, widgetId }
    },
    template: '<WidgetColorPicker :widget-id="widgetId" v-model="value" />',
  }),
}

export const WithLabel: Story = {
  render: () => ({
    components: { WidgetColorPicker },
    setup() {
      const value = ref('#9B59B6')
      const widgetId = useStoryWidget<string, WidgetOptions>(() => ({
        name: 'background',
        type: 'STRING',
        value: '',
        label: 'Background Color',
        options: { format: 'hex' },
      }))
      return { value, widgetId }
    },
    template: '<WidgetColorPicker :widget-id="widgetId" v-model="value" />',
  }),
}
