import { reportError } from '@comfyorg/telemetry/reportError'
import { useTelemetry } from '@comfyorg/telemetry'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'

import { i18n, st } from '@/i18n'
import { isCloud } from '@/platform/distribution/types'
import { api } from '@/scripts/api'
import { catalogMediaUrl } from '@/platform/workflow/templates/utils/catalogMediaUrl'
import { useCatalogTemplateSource } from '@/platform/workflow/templates/composables/useCatalogTemplateSource'
import {
  fetchCatalogTemplateIndex,
  fetchCatalogTemplatePage,
  refreshTemplateCatalog,
  serverHasTemplateCatalog,
  toCatalogLocale,
  untilServerFeaturesSettled,
} from '@/platform/workflow/templates/repositories/catalogTemplateSource'
import type {
  CatalogFetchFailure,
  CatalogListOrigin,
  CatalogTemplatesPage,
} from '@/platform/workflow/templates/repositories/catalogTemplateSource'
import type { TemplateMetadata } from '@comfyorg/telemetry/types'
import {
  toCatalogTemplateInfo,
  toWorkflowTemplates,
} from '@/platform/workflow/templates/utils/catalogTemplateInfo'
import { virtualNavItem } from '@/platform/workflow/templates/utils/virtualNavItems'
import type {
  NavGroupData,
  NavItemData,
} from '@comfyorg/design-system/lib/navigation/types'
import { getCategoryIcon } from '@/utils/categoryUtil'
import { normalizeI18nKey } from '@/utils/formatUtil'

import {
  filterTemplatesByCategoryKey,
  templateCategoryFilters,
  templateCategoryKey,
} from '@comfyorg/shared-frontend-utils/templateCategories'
import { zLogoIndex } from '@comfyorg/api-client/templateSchema'
import type { LogoIndex } from '@comfyorg/api-client/templateSchema'
import type {
  TemplateGroup,
  TemplateInfo,
  WorkflowTemplates,
} from '@comfyorg/api-client/templateTypes'

type CoreIndexResult =
  | {
      ok: true
      templates: WorkflowTemplates[]
      logoUrls?: Record<string, string>
      origin?: CatalogListOrigin | { source: 'bundled' }
    }
  | { ok: false; error: unknown }

// Enhanced template interface for easier filtering
interface EnhancedTemplate extends TemplateInfo {
  sourceModule: string
  category?: string
  categoryType?: string
  categoryGroup?: string // 'GENERATION TYPE' or 'CLOSED SOURCE MODELS'
  isEssential?: boolean
  isPartnerNode?: boolean // Computed from OpenSource === false
  searchableText?: string
}

export const useWorkflowTemplatesStore = defineStore(
  'workflowTemplates',
  () => {
    const activeTemplateLoad = shallowRef<{
      id: string
      controller: AbortController
      phase: 'preparing' | 'loading'
    } | null>(null)
    const loadingTemplateId = computed(
      () => activeTemplateLoad.value?.id ?? null,
    )

    function startTemplateLoad(id: string) {
      if (activeTemplateLoad.value?.phase === 'loading') return
      activeTemplateLoad.value?.controller.abort()
      const controller = new AbortController()
      activeTemplateLoad.value = { id, controller, phase: 'preparing' }
      return controller
    }

    function startTemplateGraphLoad(controller: AbortController) {
      const load = activeTemplateLoad.value
      if (load?.controller !== controller) return false
      activeTemplateLoad.value = { ...load, phase: 'loading' }
      return true
    }

    function finishTemplateLoad(controller: AbortController) {
      if (activeTemplateLoad.value?.controller === controller)
        activeTemplateLoad.value = null
    }

    function cancelTemplateLoad(controller: AbortController | undefined) {
      const load = activeTemplateLoad.value
      if (load?.controller !== controller || load?.phase !== 'preparing') return
      load.controller.abort()
      activeTemplateLoad.value = null
    }
    const customTemplates = shallowRef<{ [moduleName: string]: string[] }>({})
    const coreTemplates = shallowRef<WorkflowTemplates[]>([])
    const englishTemplates = shallowRef<WorkflowTemplates[]>([])
    const logoIndex = shallowRef<LogoIndex>({})
    const catalogLogoUrls = shallowRef<Record<string, string>>({})
    const catalogListOrigin = shallowRef<
      CatalogListOrigin | { source: 'bundled' } | undefined
    >()
    const catalogSnapshotIds = new Map<string, string>()
    const isLoaded = ref(false)
    const knownTemplateNames = ref(new Set<string>())

    const catalogTemplates = shallowRef(new Map<string, EnhancedTemplate>())

    const MAX_NAME_LENGTH = 200
    const MAX_NAMES_PER_REQUEST = 50

    function catalogTemplate(name: string): EnhancedTemplate | undefined {
      return useCatalogTemplateSource().source() === 'catalog'
        ? catalogTemplates.value.get(name)
        : undefined
    }

    const getTemplateByName = (name: string): EnhancedTemplate | undefined =>
      catalogTemplate(name) ??
      enhancedTemplates.value.find((template) => template.name === name)

    function getDefaultTemplate(name: string): EnhancedTemplate | undefined {
      return (
        catalogTemplate(name) ??
        enhancedTemplates.value.find(
          (template) =>
            template.name === name && template.sourceModule === 'default',
        )
      )
    }

    function isKnownTemplateName(name: string): boolean {
      return (
        knownTemplateNames.value.has(name) || catalogTemplates.value.has(name)
      )
    }

    function rememberCatalogTemplates(
      items: CatalogTemplatesPage['items'],
      snapshot?: string | Readonly<Record<string, string>>,
    ) {
      const next = new Map(catalogTemplates.value)
      for (const item of items) {
        next.set(item.name, toCatalogTemplateInfo(item))
        const snapshotId =
          typeof snapshot === 'string' ? snapshot : snapshot?.[item.name]
        if (snapshotId) catalogSnapshotIds.set(item.name, snapshotId)
      }
      catalogTemplates.value = next
    }

    const englishCatalogTemplates = shallowRef(
      new Map<string, EnhancedTemplate>(),
    )

    const englishNamesInFlight = new Set<string>()

    const sendsTelemetry = () => useTelemetry() !== null

    async function resolveEnglishTemplates(names: readonly string[]) {
      const source = useCatalogTemplateSource()
      const missing = [...new Set(names)]
        .filter(
          (name) =>
            !englishCatalogTemplates.value.has(name) &&
            !englishNamesInFlight.has(name),
        )
        .slice(0, MAX_NAMES_PER_REQUEST)
      if (
        missing.length === 0 ||
        !sendsTelemetry() ||
        source.source() !== 'catalog' ||
        toCatalogLocale(i18n.global.locale.value) === 'en'
      )
        return
      for (const name of missing) englishNamesInFlight.add(name)
      const result = await fetchCatalogTemplatePage(
        { name: missing },
        'en',
        new AbortController().signal,
      )
      for (const name of missing) englishNamesInFlight.delete(name)
      if (!result.ok) {
        if (result.failure.reason !== 'aborted')
          reportError(new Error('Catalog English template lookup failed'), {
            errorType: 'failure_loading_catalog_english_templates',
            surface: 'platform',
            sentryMode: 'once_per_page',
            tags: { reason: result.failure.reason },
          })
        return
      }
      const next = new Map(englishCatalogTemplates.value)
      for (const item of result.value.items)
        next.set(item.name, toCatalogTemplateInfo(item))
      englishCatalogTemplates.value = next
    }

    const catalogTemplateList = computed(() =>
      useCatalogTemplateSource().source() === 'catalog'
        ? [...catalogTemplates.value.values()]
        : [],
    )

    async function fallBackFromLookup(
      attempt: number,
      failure: CatalogFetchFailure,
    ) {
      const source = useCatalogTemplateSource()
      if (source.attempt() !== attempt) return
      source.fallBackToStatic(failure)
      await loadStaticTemplates()
    }

    async function resolvePopularTemplates(limit: number) {
      const source = useCatalogTemplateSource()
      if (source.source() !== 'catalog') return
      const attempt = source.attempt()
      const locale = i18n.global.locale.value
      const result = await fetchCatalogTemplatePage(
        { category: 'popular', sort: 'popular', limit },
        toCatalogLocale(locale),
        new AbortController().signal,
      )
      if (result.ok) {
        if (i18n.global.locale.value === locale)
          rememberCatalogTemplates(result.value.items, result.value.snapshot_id)
        return
      }
      await fallBackFromLookup(attempt, result.failure)
    }

    async function resolveTemplatesByName(names: readonly string[]) {
      const source = useCatalogTemplateSource()
      const missing = [...new Set(names)].filter(
        (name) =>
          name.length <= MAX_NAME_LENGTH && !catalogTemplates.value.has(name),
      )
      if (missing.length === 0 || source.source() !== 'catalog') return
      const attempt = source.attempt()
      const locale = i18n.global.locale.value
      const result = await fetchCatalogTemplatePage(
        { name: missing.slice(0, MAX_NAMES_PER_REQUEST) },
        toCatalogLocale(locale),
        new AbortController().signal,
      )
      if (result.ok) {
        if (i18n.global.locale.value === locale)
          rememberCatalogTemplates(result.value.items, result.value.snapshot_id)
        return
      }
      await fallBackFromLookup(attempt, result.failure)
    }

    const categoryFilters = computed(() =>
      templateCategoryFilters(coreTemplates.value),
    )

    /**
     * Add localization fields to a template.
     */
    const addLocalizedFieldsToTemplate = (
      template: TemplateInfo,
      categoryTitle: string,
    ) => ({
      ...template,
      localizedTitle: st(
        `templateWorkflows.template.${normalizeI18nKey(categoryTitle)}.${normalizeI18nKey(template.name)}`,
        template.title ?? template.name,
      ),
      localizedDescription: st(
        `templateWorkflows.templateDescription.${normalizeI18nKey(categoryTitle)}.${normalizeI18nKey(template.name)}`,
        template.description,
      ),
    })

    /**
     * Add localization fields to all templates in a list of templates.
     */
    const localizeTemplateList = (
      templates: TemplateInfo[],
      categoryTitle: string,
    ) =>
      templates.map((template) =>
        addLocalizedFieldsToTemplate(template, categoryTitle),
      )

    /**
     * Add localization fields to a template category and all its constituent templates.
     */
    const localizeTemplateCategory = (templateCategory: WorkflowTemplates) => ({
      ...templateCategory,
      localizedTitle: st(
        `templateWorkflows.category.${normalizeI18nKey(templateCategory.title)}`,
        templateCategory.title,
      ),
      templates: localizeTemplateList(
        templateCategory.templates,
        templateCategory.title,
      ),
    })

    // Create an "All" category that combines all templates
    const createAllCategory = () => {
      // First, get core templates with source module added
      const coreTemplatesWithSourceModule = coreTemplates.value.flatMap(
        (category) =>
          // For each template in each category, add the sourceModule and pass through any localized fields
          category.templates.map((template) => {
            // Get localized template with its original category title for i18n lookup
            const localizedTemplate = addLocalizedFieldsToTemplate(
              template,
              category.title,
            )
            return {
              ...localizedTemplate,
              sourceModule: category.moduleName,
            }
          }),
      )

      // Now handle custom templates
      const customTemplatesWithSourceModule = Object.entries(
        customTemplates.value,
      ).flatMap(([moduleName, templates]) =>
        templates.map((name) => ({
          name,
          mediaType: 'image',
          mediaSubtype: 'jpg',
          description: name,
          sourceModule: moduleName,
        })),
      )

      return {
        moduleName: 'all',
        title: 'All',
        localizedTitle: st('templateWorkflows.category.All', 'All Templates'),
        templates: [
          ...coreTemplatesWithSourceModule,
          ...customTemplatesWithSourceModule,
        ],
      }
    }

    /**
     * Original grouped templates for backward compatibility
     */
    const groupedTemplates = computed<TemplateGroup[]>(() => {
      // Get regular categories
      const allTemplates = [
        ...coreTemplates.value.map(localizeTemplateCategory),
        ...Object.entries(customTemplates.value).map(
          ([moduleName, templates]) => ({
            moduleName,
            title: moduleName,
            localizedTitle: st(
              `templateWorkflows.category.${normalizeI18nKey(moduleName)}`,
              moduleName,
            ),
            templates: templates.map((name) => ({
              name,
              mediaType: 'image',
              mediaSubtype: 'jpg',
              description: name,
            })),
          }),
        ),
      ]

      // Group templates by their main category
      const groupedByCategory = [
        {
          label: st(
            'templateWorkflows.category.ComfyUI Examples',
            'ComfyUI Examples',
          ),
          modules: [
            createAllCategory(),
            ...allTemplates.filter((t) => t.moduleName === 'default'),
          ],
        },
        ...(Object.keys(customTemplates.value).length > 0
          ? [
              {
                label: st(
                  'templateWorkflows.category.Custom Nodes',
                  'Custom Nodes',
                ),
                modules: allTemplates.filter((t) => t.moduleName !== 'default'),
              },
            ]
          : []),
      ]

      return groupedByCategory
    })

    /**
     * Enhanced templates with proper categorization for filtering
     */
    const enhancedTemplates = computed<EnhancedTemplate[]>(() => {
      const allTemplates: EnhancedTemplate[] = []

      // Process core templates
      coreTemplates.value.forEach((category) => {
        category.templates.forEach((template) => {
          const enhancedTemplate: EnhancedTemplate = {
            ...template,
            sourceModule: category.moduleName,
            category: category.title,
            categoryType: category.type,
            categoryGroup: category.category,
            isEssential: category.isEssential,
            isPartnerNode: template.openSource === false,
            searchableText: [
              template.title || template.name,
              template.description || '',
              category.title,
              ...(template.tags || []),
              ...(template.models || []),
            ].join(' '),
          }

          allTemplates.push(enhancedTemplate)
        })
      })

      // Process custom templates
      Object.entries(customTemplates.value).forEach(
        ([moduleName, templates]) => {
          templates.forEach((name) => {
            const enhancedTemplate: EnhancedTemplate = {
              name,
              title: name,
              description: name,
              mediaType: 'image',
              mediaSubtype: 'jpg',
              sourceModule: moduleName,
              category: 'Extensions',
              categoryType: 'extension',
              searchableText: `${name} ${moduleName} extension`,
            }
            allTemplates.push(enhancedTemplate)
          })
        },
      )

      // TODO: Temporary filtering of custom node templates on local installations
      // Future: Add UX that allows local users to opt-in to templates with custom nodes,
      // potentially conditional on whether they have those specific custom nodes installed.
      // This would provide better template discovery while respecting local user workflows.
      const filteredTemplates = isCloud
        ? allTemplates
        : allTemplates.filter(
            (template) => !template.requiresCustomNodes?.length,
          )

      return filteredTemplates
    })

    const filterTemplatesByCategory = (categoryId: string) =>
      filterTemplatesByCategoryKey(
        enhancedTemplates.value,
        categoryId,
        categoryFilters.value,
      )

    /**
     * New navigation structure dynamically built from JSON categories
     */
    const extensionNavGroup = computed<NavGroupData | undefined>(() => {
      const extensionModules = Array.from(
        new Set(
          enhancedTemplates.value
            .filter((t) => t.sourceModule !== 'default')
            .map((t) => t.sourceModule),
        ),
      ).sort()
      if (extensionModules.length === 0) return undefined
      return {
        title: st('templateWorkflows.category.Extensions', 'Extensions'),
        items: extensionModules.map((moduleName) => ({
          id: `extension-${moduleName}`,
          label: st(
            `templateWorkflows.category.${normalizeI18nKey(moduleName)}`,
            moduleName,
          ),
          icon: getCategoryIcon('extensions'),
        })),
        collapsible: true,
      }
    })

    const navGroupedTemplates = computed<(NavItemData | NavGroupData)[]>(() => {
      if (!isLoaded.value) return []

      const items: (NavItemData | NavGroupData)[] = []

      for (const key of ['all', 'popular']) {
        const item = virtualNavItem(key)
        if (item) items.push(item)
      }

      const essentialCats = coreTemplates.value.filter(
        (cat) => cat.isEssential && cat.templates.length > 0,
      )

      if (essentialCats.length > 0) {
        essentialCats.forEach((essentialCat) => {
          const categoryIcon = essentialCat.icon
          const categoryTitle = essentialCat.title
          const categoryId = templateCategoryKey('basics', essentialCat.title)
          items.push({
            id: categoryId,
            label: st(
              `templateWorkflows.category.${normalizeI18nKey(categoryTitle)}`,
              categoryTitle,
            ),
            icon:
              categoryIcon ||
              getCategoryIcon(essentialCat.type || 'getting-started'),
          })
        })
      }

      const categoryGroups = new Map<
        string,
        { title: string; items: NavItemData[] }
      >()

      coreTemplates.value.forEach((category) => {
        if (category.isEssential) return

        const categoryGroup = category.category
        const categoryIcon = category.icon

        if (categoryGroup) {
          if (!categoryGroups.has(categoryGroup)) {
            categoryGroups.set(categoryGroup, {
              title: categoryGroup,
              items: [],
            })
          }

          const group = categoryGroups.get(categoryGroup)!

          const categoryId = templateCategoryKey(categoryGroup, category.title)

          group.items.push({
            id: categoryId,
            label: st(
              `templateWorkflows.category.${normalizeI18nKey(category.title)}`,
              category.title,
            ),
            icon: categoryIcon || getCategoryIcon(category.type || 'default'),
          })
        }
      })

      categoryGroups.forEach((group, groupName) => {
        if (group.items.length > 0) {
          items.push({
            title: st(
              `templateWorkflows.category.${normalizeI18nKey(groupName)}`,
              groupName
                .split(' ')
                .map(
                  (word) =>
                    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
                )
                .join(' '),
            ),
            items: group.items,
          })
        }
      })

      const partnerNodeCount = enhancedTemplates.value.filter(
        (t) => t.isPartnerNode,
      ).length

      const partnerNodesItem = virtualNavItem('partner-nodes')
      if (partnerNodeCount > 0 && partnerNodesItem) items.push(partnerNodesItem)

      if (extensionNavGroup.value) items.push(extensionNavGroup.value)

      return items
    })

    let staticIndexRequested = false
    let staticIndexSkipped = false
    const loadingStaticTemplates = ref(false)

    function resolveCategoryId(
      categoryId: string,
      sidebar: (NavItemData | NavGroupData)[] = navGroupedTemplates.value,
    ) {
      const categoryIds = sidebar.flatMap((item) =>
        'id' in item ? item.id : item.items.map(({ id }) => id),
      )
      if (categoryIds.includes(categoryId)) return categoryId
      return categoryIds.includes('popular') ? 'popular' : 'all'
    }

    async function fetchCoreIndex(locale: string): Promise<CoreIndexResult> {
      if (serverHasTemplateCatalog() !== true)
        return api.fetchCoreWorkflowTemplates(locale)
      const result = await fetchCatalogTemplateIndex(
        toCatalogLocale(locale),
        new AbortController().signal,
      )
      if (result.ok)
        return {
          ok: true,
          templates: toWorkflowTemplates(result.value),
          logoUrls: result.value.logoUrls,
          origin: result.origin,
        }
      const bundled = await api.fetchCoreWorkflowTemplates(locale)
      return bundled.ok
        ? { ...bundled, origin: { source: 'bundled' } }
        : bundled
    }

    function showStaticIndex(
      coreResult: CoreIndexResult,
      englishResult: CoreIndexResult | undefined,
    ) {
      if (!coreResult.ok)
        console.error(
          'Error loading core workflow templates:',
          coreResult.error,
        )
      const core = coreResult.ok ? coreResult.templates : []
      staticIndexRequested = core.length > 0 || !staticIndexSkipped
      coreTemplates.value = core
      englishTemplates.value = englishResult?.ok ? englishResult.templates : []
      if (coreResult.ok && coreResult.logoUrls)
        setCatalogLogoUrls(coreResult.logoUrls)
      catalogListOrigin.value = coreResult.ok ? coreResult.origin : undefined
    }

    async function fetchCoreTemplates() {
      const locale = i18n.global.locale.value
      const useStatic = useCatalogTemplateSource().source() === 'static'
      if (useStatic) staticIndexRequested = true
      else staticIndexSkipped = true
      const [coreResult, englishResult, logoIndexResult] = await Promise.all([
        useStatic
          ? fetchCoreIndex(locale)
          : Promise.resolve<CoreIndexResult>({ ok: true, templates: [] }),
        useStatic && sendsTelemetry() && locale !== 'en'
          ? fetchCoreIndex('en')
          : Promise.resolve(undefined),
        fetchLogoIndex(),
      ])

      if (useStatic) showStaticIndex(coreResult, englishResult)
      logoIndex.value = logoIndexResult

      const coreNames = coreTemplates.value.flatMap((category) =>
        category.templates.map((template) => template.name),
      )
      const customNames = Object.values(customTemplates.value).flat()
      knownTemplateNames.value = new Set([...coreNames, ...customNames])
      return coreResult
    }

    async function retryCatalog() {
      const refresh = await refreshTemplateCatalog()
      if (!refresh.ok)
        reportError(refresh.error, {
          errorType: 'failure_refreshing_template_catalog',
          surface: 'platform',
          level: 'warning',
        })
      staticIndexRequested = false
      catalogListOrigin.value = undefined
      useCatalogTemplateSource().retryCatalog()
    }

    function catalogTelemetry(
      templateName: string,
    ): Pick<
      TemplateMetadata,
      'template_catalog_source' | 'template_catalog_version'
    > {
      if (serverHasTemplateCatalog() !== true) return {}
      if (useCatalogTemplateSource().source() === 'catalog')
        return {
          template_catalog_source: 'catalog',
          template_catalog_version: catalogSnapshotIds.get(templateName),
        }
      const origin = catalogListOrigin.value
      if (!origin) return {}
      return {
        template_catalog_source: origin.source,
        template_catalog_version:
          'snapshotId' in origin ? origin.snapshotId : undefined,
      }
    }

    async function loadWorkflowTemplates() {
      try {
        if (!isLoaded.value) {
          await untilServerFeaturesSettled()
          customTemplates.value = await api.getWorkflowTemplates()
          await fetchCoreTemplates()
          isLoaded.value = true
        } else {
          await loadStaticTemplates()
        }
      } catch (error) {
        console.error('Error fetching workflow templates:', error)
      }
    }

    async function loadStaticTemplates() {
      if (
        staticIndexRequested ||
        useCatalogTemplateSource().source() !== 'static'
      )
        return
      loadingStaticTemplates.value = true
      try {
        const core = await fetchCoreTemplates()
        if (!core.ok)
          reportError(core.error, {
            errorType: 'failure_loading_static_templates',
            surface: 'platform',
          })
      } finally {
        loadingStaticTemplates.value = false
      }
    }

    watch(
      () => i18n.global.locale.value,
      async () => {
        catalogTemplates.value = new Map()
        if (!isLoaded.value) return
        try {
          await fetchCoreTemplates()
        } catch (error) {
          console.error('Error reloading templates for new locale:', error)
        }
      },
    )

    async function fetchLogoIndex(): Promise<LogoIndex> {
      try {
        const response = await fetch(api.fileURL('/templates/index_logo.json'))
        const contentType = response.headers.get('content-type')
        if (!contentType?.includes('application/json')) return {}
        const data = await response.json()
        const result = zLogoIndex.safeParse(data)
        return result.success ? result.data : {}
      } catch {
        return {}
      }
    }

    function setCatalogLogoUrls(urls: Record<string, string>) {
      catalogLogoUrls.value = urls
    }

    function getLogoUrl(provider: string): string {
      const listFromCatalog =
        useCatalogTemplateSource().source() === 'catalog' ||
        (catalogListOrigin.value !== undefined &&
          catalogListOrigin.value.source !== 'bundled')
      const catalogLogo = listFromCatalog
        ? catalogMediaUrl(catalogLogoUrls.value[provider])
        : undefined
      if (catalogLogo) return catalogLogo
      const logoPath = logoIndex.value[provider]
      if (!logoPath) return ''

      // Validate path to prevent directory traversal and ensure safe file extensions
      const safePathPattern = /^[a-z0-9_\-./]+\.(png|jpg|jpeg|svg|webp)$/i
      if (
        !safePathPattern.test(logoPath) ||
        logoPath.includes('..') ||
        logoPath.startsWith('/')
      ) {
        return ''
      }

      return api.fileURL(`/templates/${logoPath}`)
    }

    function getEnglishMetadata(templateName: string): {
      tags?: string[]
      category?: string
      useCase?: string
      models?: string[]
      license?: string
    } | null {
      const englishCatalogTemplate =
        englishCatalogTemplates.value.get(templateName)
      if (englishCatalogTemplate) {
        return {
          tags: englishCatalogTemplate.tags,
          category: englishCatalogTemplate.category,
          useCase: englishCatalogTemplate.useCase,
          models: englishCatalogTemplate.models,
          license: englishCatalogTemplate.license,
        }
      }
      if (englishTemplates.value.length === 0) {
        return null
      }

      for (const category of englishTemplates.value) {
        const template = category.templates.find((t) => t.name === templateName)
        if (template) {
          return {
            tags: template.tags,
            category: category.title,
            useCase: template.useCase,
            models: template.models,
            license: template.license,
          }
        }
      }

      return null
    }

    return {
      groupedTemplates,
      navGroupedTemplates,
      extensionNavGroup,
      enhancedTemplates,
      filterTemplatesByCategory,
      resolveCategoryId,
      isLoaded,
      loadWorkflowTemplates,
      loadingTemplateId,
      startTemplateLoad,
      startTemplateGraphLoad,
      finishTemplateLoad,
      cancelTemplateLoad,
      knownTemplateNames,
      getTemplateByName,
      getEnglishMetadata,
      getLogoUrl,
      setCatalogLogoUrls,
      getDefaultTemplate,
      isKnownTemplateName,
      rememberCatalogTemplates,
      catalogListOrigin,
      retryCatalog,
      catalogTelemetry,
      resolveTemplatesByName,
      resolvePopularTemplates,
      catalogTemplateList,
      resolveEnglishTemplates,
      loadStaticTemplates,
      loadingStaticTemplates,
    }
  },
)
