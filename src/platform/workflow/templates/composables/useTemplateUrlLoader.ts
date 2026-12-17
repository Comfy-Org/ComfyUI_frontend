import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { clearPreservedQuery } from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import {
  normalizeSearchAttribution,
  parseTemplateUrlOpenSource
} from '@/platform/telemetry/utils/searchAttribution'
import { useTelemetry } from '@comfyorg/telemetry'
// oxlint-disable-next-line comfy/no-restricted-paths
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { parsePromptPrefillParam } from '@/platform/workflow/templates/utils/promptPrefill'
import type { TemplateActivationOptions } from './useTemplateWorkflows'
import { useTemplateWorkflows } from './useTemplateWorkflows'

/**
 * Composable for loading templates from URL query parameters
 *
 * Supports URLs like:
 * - /?template=flux_simple (loads with default source)
 * - /?template=flux_simple&source=custom (loads from custom source)
 * - /?template=flux_simple&mode=linear (loads template in linear mode)
 *
 * Input validation:
 * - Template, source, and mode parameters must match: ^[a-zA-Z0-9_-]+$
 * - Invalid formats are rejected with console warnings
 */
export function useTemplateUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const toast = useToast()
  const templateWorkflows = useTemplateWorkflows()
  const canvasStore = useCanvasStore()
  const TEMPLATE_NAMESPACE = PRESERVED_QUERY_NAMESPACES.TEMPLATE
  const SUPPORTED_MODES = ['linear'] as const
  type SupportedMode = (typeof SUPPORTED_MODES)[number]

  /**
   * Validates parameter format to prevent path traversal and injection attacks
   * Allows: letters, numbers, underscores, hyphens, and dots (for version numbers)
   * Blocks: path separators (/, \), special chars that could enable injection
   */
  const isValidParameter = (param: string): boolean => {
    return /^[a-zA-Z0-9_.-]+$/.test(param)
  }

  /**
   * Type guard to check if a value is a supported mode
   */
  const isSupportedMode = (mode: string): mode is SupportedMode => {
    return SUPPORTED_MODES.includes(mode as SupportedMode)
  }

  const clearTemplateUrlIntent = () => {
    const newQuery = { ...route.query }
    delete newQuery.template
    delete newQuery.source
    delete newQuery.mode
    delete newQuery.search_id
    delete newQuery.search_session_id
    delete newQuery.open_source
    delete newQuery.prompt_prefill
    clearPreservedQuery(TEMPLATE_NAMESPACE)
    return router.replace({ query: newQuery, hash: route.hash })
  }

  const withTemplateOptions = (
    mode: string | undefined,
    searchOptions: Pick<
      TemplateActivationOptions,
      'openSource' | 'searchId' | 'searchSessionId' | 'promptPrefill'
    >,
    activation?: TemplateActivationOptions
  ): TemplateActivationOptions | undefined => {
    const hasSearchOptions =
      searchOptions.openSource !== undefined ||
      searchOptions.searchId !== undefined ||
      searchOptions.searchSessionId !== undefined ||
      searchOptions.promptPrefill !== undefined
    const baseActivation =
      hasSearchOptions || activation
        ? { ...searchOptions, ...activation }
        : undefined
    if (mode !== 'linear') return baseActivation
    return {
      ...baseActivation,
      onActivated(workflow) {
        activation?.onActivated?.(workflow)
        if (activation?.isCurrent?.() === false) return
        useTelemetry()?.trackEnterLinear({ source: 'template_url' })
        canvasStore.linearMode = true
      }
    }
  }

  const parseTemplateUrlParams = (): {
    templateParam: string
    sourceParam: string
    modeParam: string | undefined
  } | null => {
    const templateParam = route.query.template
    if (!templateParam || typeof templateParam !== 'string') return null

    if (!isValidParameter(templateParam)) {
      console.warn(
        `[useTemplateUrlLoader] Invalid template parameter format: ${templateParam}`
      )
      return null
    }

    const sourceParam = (route.query.source as string | undefined) || 'default'
    if (!isValidParameter(sourceParam)) {
      console.warn(
        `[useTemplateUrlLoader] Invalid source parameter format: ${sourceParam}`
      )
      return null
    }

    const modeParam = route.query.mode as string | undefined
    if (
      modeParam &&
      (typeof modeParam !== 'string' || !isValidParameter(modeParam))
    ) {
      console.warn(
        `[useTemplateUrlLoader] Invalid mode parameter format: ${modeParam}`
      )
      return null
    }

    if (modeParam && !isSupportedMode(modeParam)) {
      console.warn(
        `[useTemplateUrlLoader] Unsupported mode parameter: ${modeParam}. Supported modes: ${SUPPORTED_MODES.join(', ')}`
      )
    }

    return { templateParam, sourceParam, modeParam }
  }

  const buildTemplateSearchOptions = (): Pick<
    TemplateActivationOptions,
    'openSource' | 'searchId' | 'searchSessionId' | 'promptPrefill'
  > => {
    const { searchId, searchSessionId } = normalizeSearchAttribution({
      searchId: route.query.search_id,
      searchSessionId: route.query.search_session_id
    })
    const openSource = parseTemplateUrlOpenSource({
      rawOpenSource: route.query.open_source,
      hasSearchAttribution: Boolean(searchId)
    })
    const promptPrefill = parsePromptPrefillParam(route.query.prompt_prefill)
    return {
      ...(openSource && { openSource }),
      ...(searchId && { searchId }),
      ...(searchSessionId && { searchSessionId }),
      ...(promptPrefill && { promptPrefill })
    }
  }

  /**
   * Loads template from URL query parameters if present
   * Handles errors internally and shows appropriate user feedback
   * @returns the id of the template that loaded, if one did
   */
  const loadTemplateFromUrl = async (
    deferCleanup = false,
    activation?: TemplateActivationOptions
  ): Promise<{ id: string; source: string } | undefined> => {
    const params = parseTemplateUrlParams()
    if (!params) return

    const { templateParam, sourceParam, modeParam } = params
    const searchOptions = buildTemplateSearchOptions()

    try {
      await templateWorkflows.loadTemplates()
      if (sourceParam === 'default')
        await useWorkflowTemplatesStore().resolveTemplatesByName([
          templateParam
        ])

      const result = await templateWorkflows.loadWorkflowTemplate(
        templateParam,
        sourceParam,
        withTemplateOptions(modeParam, searchOptions, activation)
      )

      if (result !== 'loaded') return

      return { id: templateParam, source: sourceParam }
    } catch (error) {
      console.error(
        '[useTemplateUrlLoader] Failed to load template from URL:',
        error
      )
      toast.error(t('g.error'), {
        description: t('templateWorkflows.error.loading')
      })
    } finally {
      if (!deferCleanup) void clearTemplateUrlIntent()
    }
  }

  return {
    loadTemplateFromUrl,
    clearTemplateUrlIntent
  }
}
