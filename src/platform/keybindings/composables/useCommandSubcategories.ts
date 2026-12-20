import { computed } from 'vue'
import type { ComputedRef } from 'vue'

import type { ComfyCommandImpl } from '@comfyorg/keybindings/commandStore'

type SubcategoryRule = {
  pattern: string | RegExp
  subcategory: string
}

type SubcategoryConfig = {
  defaultSubcategory: string
  rules: SubcategoryRule[]
}

export function useCommandSubcategories(
  commands: ComputedRef<ComfyCommandImpl[]>,
  config: SubcategoryConfig,
) {
  const subcategories = computed(() => {
    const result: Partial<Record<string, ComfyCommandImpl[]>> = {}

    for (const command of commands.value) {
      let subcategory = config.defaultSubcategory

      for (const rule of config.rules) {
        const matches =
          typeof rule.pattern === 'string'
            ? command.id.includes(rule.pattern)
            : rule.pattern.test(command.id)

        if (matches) {
          subcategory = rule.subcategory
          break
        }
      }

      const commands = (result[subcategory] ||= [])
      commands.push(command)
    }

    return result as Record<string, ComfyCommandImpl[]>
  })

  return {
    subcategories,
  }
}

export const VIEW_CONTROLS_CONFIG: SubcategoryConfig = {
  defaultSubcategory: 'view',
  rules: [
    { pattern: 'Zoom', subcategory: 'view' },
    { pattern: 'Fit', subcategory: 'view' },
    { pattern: 'Panel', subcategory: 'panel-controls' },
    { pattern: 'Sidebar', subcategory: 'panel-controls' },
  ],
}

export const ESSENTIALS_CONFIG: SubcategoryConfig = {
  defaultSubcategory: 'workflow',
  rules: [
    { pattern: 'Workflow', subcategory: 'workflow' },
    { pattern: 'Node', subcategory: 'node' },
    { pattern: 'Queue', subcategory: 'queue' },
  ],
}
