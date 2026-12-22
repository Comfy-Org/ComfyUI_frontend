import { computed, shallowRef } from 'vue'

import { reportError } from '@comfyorg/telemetry/reportError'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import type {
  AugmentedWidget,
  WidgetAugmentation,
} from '@/platform/extensions/widgetAugmentation'

const reportedSelectors = new WeakSet<WidgetAugmentation>()

function matches(
  augmentation: WidgetAugmentation,
  widget: AugmentedWidget,
): boolean {
  const { target } = augmentation
  if (typeof target !== 'function')
    return (
      target.nodeType === widget.nodeType &&
      target.widgetName === widget.widgetName
    )
  try {
    return target(widget)
  } catch (error) {
    if (!reportedSelectors.has(augmentation)) {
      reportedSelectors.add(augmentation)
      reportError(error, {
        errorType: 'error_evaluating_widget_augmentation',
        surface: 'platform',
        context: { augmentation: augmentation.id },
      })
    }
    return false
  }
}

interface Contribution {
  key: string
  extension: string
  augmentation: WidgetAugmentation
}

export function useWidgetAugmentations(
  target: () => AugmentedWidget | undefined,
) {
  const extensions = useExtensionStore()
  const failed = shallowRef(new Set<WidgetAugmentation>())
  const nodeType = computed(() => target()?.nodeType)
  const widgetName = computed(() => target()?.widgetName)
  const nodeLocator = computed(() => target()?.nodeLocator)
  const rootGraphId = computed(() => target()?.rootGraphId)
  const widget = computed<AugmentedWidget | undefined>(() =>
    nodeType.value === undefined || widgetName.value === undefined
      ? undefined
      : Object.freeze({
          nodeType: nodeType.value,
          widgetName: widgetName.value,
          nodeLocator: nodeLocator.value,
          rootGraphId: rootGraphId.value,
        }),
  )
  const registrations = computed(() => {
    const current = widget.value
    if (!current) return []
    return extensions.extensions
      .filter((extension) => extensions.contributes(extension.name))
      .flatMap((extension) =>
        extensions
          .getWidgetAugmentations(extension)
          .filter((augmentation) => matches(augmentation, current))
          .map((augmentation) => ({
            key: `${extension.name}:${augmentation.id}`,
            extension: extension.name,
            augmentation,
          })),
      )
  })
  const contributions = computed(() =>
    registrations.value.filter((item) => !failed.value.has(item.augmentation)),
  )

  function disable(contribution: Contribution, error: unknown) {
    failed.value = new Set([...failed.value, contribution.augmentation])
    reportError(error, {
      errorType: 'error_evaluating_widget_augmentation',
      surface: 'platform',
      context: {
        extension: contribution.extension,
        augmentation: contribution.augmentation.id,
      },
    })
  }

  function evaluate<T>(
    contribution: Contribution,
    read: () => { ok: true; value: T } | { ok: false; cause: Error },
  ): T | undefined {
    if (
      !contributions.value.some(
        (item) =>
          item.extension === contribution.extension &&
          item.augmentation === contribution.augmentation,
      )
    )
      return undefined
    try {
      const result = read()
      if (result.ok) return result.value
      disable(contribution, result.cause)
    } catch (error) {
      disable(contribution, error)
    }
  }

  return { widget, registrations, contributions, evaluate }
}
