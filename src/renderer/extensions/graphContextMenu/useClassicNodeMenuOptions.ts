import { reportError } from '@comfyorg/telemetry/reportError'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useDialogService } from '@/services/dialogService'

import type { MenuOption, SubMenuOption } from './menuOption'

type PropertyInfo = ReturnType<LGraphNode['getPropertyInfo']>
type PropertyValue = Parameters<LGraphNode['setProperty']>[1]
type SetProperty = (name: string, value: PropertyValue) => void

const TEXT_TYPES = new Set(['string', 'number', 'array', 'object'])
const CHOICE_TYPES = new Set(['enum', 'combo'])
const TOGGLE_TYPES = new Set(['boolean', 'toggle'])

function keepNumeric(current: unknown, value: PropertyValue): PropertyValue {
  if (typeof current !== 'number' || typeof value !== 'string') return value
  const number = value.trim() ? Number(value) : NaN
  return Number.isFinite(number) ? number : value
}

function matchesDeclaredType(
  type: string,
  current: unknown,
  value: unknown,
): boolean {
  if (type === 'array') return Array.isArray(value)
  if (type === 'object')
    return (
      value !== null &&
      typeof value === 'object' &&
      Array.isArray(value) === Array.isArray(current)
    )
  return true
}

function choiceSubmenu(
  node: LGraphNode,
  name: string,
  values: NonNullable<PropertyInfo['values']>,
  setProperty: SetProperty,
): SubMenuOption[] {
  const choices: [string, PropertyValue][] = Array.isArray(values)
    ? values.map((value) => [value, value])
    : Object.entries(values)
  return choices.map(([label, value]) => ({
    label,
    action: () => setProperty(name, keepNumeric(node.properties[name], value)),
  }))
}

export function useClassicNodeMenuOptions() {
  const { t, te } = useI18n()
  const toast = useToast()
  const dialogService = useDialogService()

  function changeNodes(
    nodes: LGraphNode[],
    change: (node: LGraphNode) => void,
  ) {
    const graph = nodes[0]?.graph
    graph?.beforeChange()
    try {
      for (const node of nodes) change(node)
    } finally {
      graph?.afterChange()
      nodes[0]?.setDirtyCanvas(true, true)
    }
  }

  function getModeOption(nodes: LGraphNode[], bump: () => void): MenuOption {
    return {
      id: 'mode',
      label: t('contextMenu.Mode'),
      hasSubmenu: true,
      submenu: LiteGraph.NODE_MODES.map((label, mode) => ({
        label: te(`contextMenu.${label}`) ? t(`contextMenu.${label}`) : label,
        action: () => {
          changeNodes(nodes, (node) => node.changeMode(mode))
          bump()
        },
      })),
    }
  }

  async function promptForValue({
    node,
    name,
    info,
    setProperty,
  }: {
    node: LGraphNode
    name: string
    info: PropertyInfo
    setProperty: SetProperty
  }) {
    const current = node.properties[name]
    const isText = info.type === 'string'
    const workflowStore = useWorkflowStore()
    const workflow = workflowStore.activeWorkflow
    const entered = await dialogService.prompt({
      title: t('contextMenu.Properties'),
      message: info.label || name,
      defaultValue: isText ? String(current ?? '') : JSON.stringify(current),
    })
    if (
      entered === null ||
      !node.graph ||
      workflowStore.activeWorkflow !== workflow
    )
      return
    const value = parseEntry(entered, current, info.type)
    if (value === undefined) return
    try {
      setProperty(name, value)
    } finally {
      workflow?.changeTracker.captureCanvasState()
    }
  }

  function parseEntry(
    entered: string,
    current: unknown,
    type: string,
  ): PropertyValue | undefined {
    if (type === 'string') return entered
    if (type === 'number' || typeof current === 'number') {
      const number = entered.trim() ? Number(entered) : NaN
      if (Number.isFinite(number)) return number
      toast.error(t('g.error'), {
        description: t('contextMenu.invalidNumberPropertyValue'),
      })
      return undefined
    }
    const parsed = parseJson(entered)
    if (parsed.ok && matchesDeclaredType(type, current, parsed.value))
      return parsed.value
    toast.error(t('g.error'), {
      description: t('contextMenu.invalidPropertyValue'),
    })
    return undefined
  }

  function parseJson(
    entered: string,
  ): { ok: true; value: PropertyValue } | { ok: false } {
    try {
      return { ok: true, value: JSON.parse(entered) }
    } catch {
      return { ok: false }
    }
  }

  function propertyEntry(
    node: LGraphNode,
    name: string,
    setProperty: SetProperty,
  ): SubMenuOption {
    const info = node.getPropertyInfo(name)
    const value = node.properties[name]
    const printed =
      value !== null && typeof value === 'object'
        ? JSON.stringify(value)
        : CHOICE_TYPES.has(info.type)
          ? LGraphCanvas.getPropertyPrintableValue(value, info.values)
          : String(value ?? '')
    const entry = { label: info.label || name, detail: printed }
    if (CHOICE_TYPES.has(info.type) && info.values)
      return {
        ...entry,
        submenu: choiceSubmenu(node, name, info.values, setProperty),
      }
    if (TOGGLE_TYPES.has(info.type))
      return {
        ...entry,
        action: () => setProperty(name, !node.properties[name]),
      }
    if (TEXT_TYPES.has(info.type))
      return {
        ...entry,
        action: () =>
          promptForValue({ node, name, info, setProperty }).catch((error) => {
            reportError(error, {
              surface: 'graph',
              errorType: 'error_editing_node_property',
            })
            toast.error(t('g.error'), {
              description: t('contextMenu.propertyEditFailed'),
            })
          }),
      }
    return { ...entry, disabled: true }
  }

  function getPropertiesOption(node: LGraphNode, bump: () => void): MenuOption {
    const setProperty: SetProperty = (name, value) => {
      changeNodes([node], () => node.setProperty(name, value))
      bump()
    }
    const submenu = Object.keys(node.properties).map((name) => {
      try {
        return propertyEntry(node, name, setProperty)
      } catch (error) {
        reportError(error, {
          surface: 'graph',
          errorType: 'error_listing_node_property',
        })
        return { label: name, disabled: true }
      }
    })
    return {
      id: 'properties',
      label: t('contextMenu.Properties'),
      hasSubmenu: submenu.length > 0,
      submenu: submenu.length ? submenu : undefined,
      disabled: !submenu.length,
    }
  }

  return { getModeOption, getPropertiesOption }
}
