<template>
  <div
    :class="
      cn(
        'relative overflow-hidden rounded-2xl border bg-background shadow-lg',
        sizeClasses,
      )
    "
    @keydown.esc.capture="handleEscape"
  >
    <div
      class="grid size-full transition-[grid-template-columns] duration-300 ease-out"
      :style="gridStyle"
    >
      <nav
        :class="
          cn(
            'flex h-full flex-col overflow-hidden bg-card',
            !notMobile && 'absolute inset-0 z-20 w-full',
            !notMobile && !showLeftPanel && 'hidden',
          )
        "
        :inert="!showLeftPanel"
        :aria-hidden="!showLeftPanel"
      >
        <header
          data-component-id="LeftPanelHeader"
          class="flex h-18 w-full shrink-0 items-center-safe gap-2 pr-3 pl-6"
        >
          <slot name="leftPanelHeaderTitle" />
          <Button
            v-if="!notMobile && showLeftPanel"
            size="lg"
            class="ml-auto w-10 p-0"
            :aria-label="labels.hideLeftPanel"
            @click="toggleLeftPanel"
          >
            <i class="icon-[lucide--panel-left-close]" />
          </Button>
        </header>
        <slot name="leftPanel" />
      </nav>

      <div
        :inert="mainContentInert"
        :aria-hidden="mainContentInert || undefined"
        class="flex flex-col overflow-hidden bg-background"
      >
        <header v-if="$slots.header" :class="headerClass">
          <div :class="headerContentClass">
            <Button
              v-if="!notMobile && hasLeftPanel && !showLeftPanel"
              size="lg"
              class="w-10 p-0"
              :aria-label="labels.showLeftPanel"
              @click="toggleLeftPanel"
            >
              <i class="icon-[lucide--panel-left]" />
            </Button>
            <slot name="header" />
          </div>
          <slot name="header-right-area" />
          <template v-if="!isRightPanelOpen">
            <Button
              v-if="hasRightPanel"
              size="lg"
              class="w-10 p-0"
              :aria-label="labels.showRightPanel"
              @click="toggleRightPanel"
            >
              <i class="icon-[lucide--panel-right]" />
            </Button>
            <Button
              size="lg"
              class="w-10"
              :variant="closeButtonVariant"
              :aria-label="labels.close"
              @click="emit('close')"
            >
              <i :class="closeIcon" />
            </Button>
          </template>
        </header>

        <main class="flex min-h-0 flex-1 flex-col">
          <slot name="contentFilter" />
          <DialogTitle
            :class="
              cn(
                'px-6 pt-2 pb-6 text-2xl font-normal capitalize select-none',
                hasLeftPanel && 'sr-only',
              )
            "
          >
            {{ contentTitle }}
          </DialogTitle>
          <div
            ref="contentContainer"
            data-testid="base-modal-content"
            :class="contentContainerClass"
          >
            <slot name="content" />
          </div>
        </main>
      </div>

      <aside
        v-if="hasRightPanel"
        :class="
          cn(
            'overflow-hidden',
            !notMobile && 'absolute inset-0 z-20 w-full bg-card',
            !notMobile && !isRightPanelOpen && 'hidden',
          )
        "
        :inert="!isRightPanelOpen"
        :aria-hidden="!isRightPanelOpen"
      >
        <div
          :class="
            cn(
              'flex h-full flex-col bg-card',
              notMobile ? 'w-72 min-w-72' : 'w-full',
            )
          "
        >
          <header
            data-component-id="RightPanelHeader"
            class="flex h-18 shrink-0 items-center gap-2 px-6"
          >
            <h2
              v-if="rightPanelTitle"
              class="flex-1 text-base font-semibold select-none"
            >
              {{ rightPanelTitle }}
            </h2>
            <div v-else class="flex-1">
              <slot name="rightPanelHeaderTitle" />
            </div>
            <slot name="rightPanelHeaderActions" />
            <Button
              size="lg"
              class="w-10 p-0"
              :aria-label="labels.hideRightPanel"
              @click="toggleRightPanel"
            >
              <i class="icon-[lucide--panel-right-close]" />
            </Button>
            <Button
              size="lg"
              class="w-10 p-0"
              :variant="closeButtonVariant"
              :aria-label="labels.close"
              @click="emit('close')"
            >
              <i :class="closeIcon" />
            </Button>
          </header>
          <div class="min-h-0 flex-1 overflow-y-auto">
            <slot name="rightPanel" />
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ButtonVariants } from '@comfyorg/design-system/button.variants'
import Button from '@comfyorg/design-system/button/Button'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import { cn } from '@comfyorg/tailwind-utils'
import { useBreakpoints } from '@vueuse/core'
import { computed, ref, useSlots, watch } from 'vue'

const SIZE_CLASSES = {
  md: 'h-[80vh] w-[90vw] max-w-[1400px]',
  lg: 'h-[80vh] max-h-[1026px] w-[90vw] max-w-[1280px] min-[1450px]:max-w-[1724px] min-[3000px]:max-h-[1320px] min-[3000px]:max-w-[2200px]',
} as const

type ModalSize = keyof typeof SIZE_CLASSES
type ContentPadding = 'default' | 'compact' | 'none'
type HeaderPadding = 'default' | 'symmetric'

const {
  contentTitle,
  labels,
  rightPanelTitle,
  size = 'lg',
  leftPanelWidth = '14rem',
  contentPadding = 'default',
  headerPadding = 'default',
  closeButtonVariant,
  closeIcon = 'icon-[lucide--x]',
} = defineProps<{
  contentTitle: string
  labels: {
    showLeftPanel: string
    hideLeftPanel: string
    showRightPanel: string
    hideRightPanel: string
    close: string
  }
  rightPanelTitle?: string
  size?: ModalSize
  leftPanelWidth?: string
  contentPadding?: ContentPadding
  headerPadding?: HeaderPadding
  closeButtonVariant?: ButtonVariants['variant']
  closeIcon?: string
}>()

const emit = defineEmits<{
  close: []
}>()

const sizeClasses = computed(() => SIZE_CLASSES[size])

const isRightPanelOpen = defineModel<boolean>('rightPanelOpen', {
  default: false,
})

const slots = useSlots()
const hasLeftPanel = computed(() => !!slots.leftPanel)
const hasRightPanel = computed(() => !!slots.rightPanel)

const BREAKPOINTS = { md: 880 }

const breakpoints = useBreakpoints(BREAKPOINTS)
const notMobile = breakpoints.greater('md')

const isLeftPanelOpen = ref<boolean>(true)
const mobileMenuOpen = ref<boolean>(false)
const contentContainer = ref<HTMLElement | null>(null)

watch(notMobile, (isDesktop) => {
  if (!isDesktop) {
    mobileMenuOpen.value = false
  }
})

const showLeftPanel = computed(() => {
  if (!hasLeftPanel.value) return false
  return notMobile.value ? isLeftPanelOpen.value : mobileMenuOpen.value
})

const headerClass = computed(() =>
  cn(
    'flex w-full items-center justify-between gap-2',
    headerPadding === 'symmetric' ? 'px-6 py-5' : 'h-18 px-6',
  ),
)

const headerContentClass = computed(() =>
  cn(
    'flex min-w-0 flex-1 gap-2',
    headerPadding === 'symmetric' && 'min-h-10 items-center',
  ),
)

const contentContainerClass = computed(() =>
  cn(
    'flex scrollbar-custom min-h-0 flex-1 flex-col overflow-y-auto',
    contentPadding === 'default' && 'px-6 pt-0 pb-10',
    contentPadding === 'compact' && 'px-6 pt-0 pb-2',
  ),
)

const gridStyle = computed(() => {
  if (!notMobile.value) return { gridTemplateColumns: '1fr' }
  return {
    gridTemplateColumns: hasRightPanel.value
      ? `${hasLeftPanel.value && showLeftPanel.value ? leftPanelWidth : '0rem'} 1fr ${isRightPanelOpen.value ? '18rem' : '0rem'}`
      : `${hasLeftPanel.value && showLeftPanel.value ? leftPanelWidth : '0rem'} 1fr`,
  }
})

const mainContentInert = computed(
  () => !notMobile.value && (showLeftPanel.value || isRightPanelOpen.value),
)

const toggleLeftPanel = () => {
  if (!hasLeftPanel.value) return
  if (notMobile.value) {
    isLeftPanelOpen.value = !isLeftPanelOpen.value
  } else {
    mobileMenuOpen.value = !mobileMenuOpen.value
  }
}

const toggleRightPanel = () => {
  isRightPanelOpen.value = !isRightPanelOpen.value
}

function handleEscape(event: KeyboardEvent) {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  ) {
    return
  }
  if (isRightPanelOpen.value) {
    event.stopPropagation()
    isRightPanelOpen.value = false
    return
  }
  if (!notMobile.value && mobileMenuOpen.value) {
    event.stopPropagation()
    mobileMenuOpen.value = false
  }
}

defineExpose({
  closeLeftPanel: () => {
    if (!notMobile.value) mobileMenuOpen.value = false
  },
  getContentScrollTop: () => contentContainer.value?.scrollTop ?? 0,
  setContentScrollTop: (scrollTop: number) => {
    if (contentContainer.value) contentContainer.value.scrollTop = scrollTop
  },
})
</script>
