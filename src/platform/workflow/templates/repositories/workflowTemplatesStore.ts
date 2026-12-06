import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'

import { i18n, st } from '@/i18n'
import { isCloud } from '@/platform/distribution/types'
import { api } from '@/scripts/api'
import type {
  NavGroupData,
  NavItemData
} from '@comfyorg/design-system/lib/navigation/types'
import { generateCategoryId, getCategoryIcon } from '@/utils/categoryUtil'
import { normalizeI18nKey } from '@/utils/formatUtil'

import { zLogoIndex } from '@comfyorg/api-client/templateSchema'
import type { LogoIndex } from '@comfyorg/api-client/templateSchema'
import type {
  TemplateGroup,
  TemplateInfo,
  WorkflowTemplates
} from '@comfyorg/api-client/templateTypes'

interface EnhancedTemplate extends TemplateInfo {
  sourceModule: string
  category?: string
  categoryType?: string
  categoryGroup?: string
  isEssential?: boolean
  isPartnerNode?: boolean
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
      () => activeTemplateLoad.value?.id ?? null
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
    const isLoaded = ref(false)
    const knownTemplateNames = ref(new Set<string>())

    const getTemplateByName = (name: string): EnhancedTemplate | undefined => {
      return enhancedTemplates.value.find((template) => template.name === name)
    }

    type FilterData = {
      category?: string
      categoryGroup?: string
    }

    const categoryFilters = ref(new Map<string, FilterData>())

    const addLocalizedFieldsToTemplate = (
      template: TemplateInfo,
      categoryTitle: string
    ) => ({
      ...template,
      localizedTitle: st(
        `templateWorkflows.template.${normalizeI18nKey(categoryTitle)}.${normalizeI18nKey(template.name)}`,
        template.title ?? template.name
      ),
      localizedDescription: st(
        `templateWorkflows.templateDescription.${normalizeI18nKey(categoryTitle)}.${normalizeI18nKey(template.name)}`,
        template.description
      )
    })

    const localizeTemplateList = (
      templates: TemplateInfo[],
      categoryTitle: string
    ) =>
      templates.map((template) =>
        addLocalizedFieldsToTemplate(template, categoryTitle)
      )

    const localizeTemplateCategory = (templateCategory: WorkflowTemplates) => ({
      ...templateCategory,
      localizedTitle: st(
        `templateWorkflows.category.${normalizeI18nKey(templateCategory.title)}`,
        templateCategory.title
      ),
      templates: localizeTemplateList(
        templateCategory.templates,
        templateCategory.title
      )
    })

    const createAllCategory = () => {
      const coreTemplatesWithSourceModule = coreTemplates.value.flatMap(
        (category) =>
          category.templates.map((template) => {
            const localizedTemplate = addLocalizedFieldsToTemplate(
              template,
              category.title
            )
            return {
              ...localizedTemplate,
              sourceModule: category.moduleName
            }
          })
      )

      const customTemplatesWithSourceModule = Object.entries(
        customTemplates.value
      ).flatMap(([moduleName, templates]) =>
        templates.map((name) => ({
          name,
          mediaType: 'image',
          mediaSubtype: 'jpg',
          description: name,
          sourceModule: moduleName
        }))
      )

      return {
        moduleName: 'all',
        title: 'All',
        localizedTitle: st('templateWorkflows.category.All', 'All Templates'),
        templates: [
          ...coreTemplatesWithSourceModule,
          ...customTemplatesWithSourceModule
        ]
      }
    }

    const groupedTemplates = computed<TemplateGroup[]>(() => {
      const allTemplates = [
        ...coreTemplates.value.map(localizeTemplateCategory),
        ...Object.entries(customTemplates.value).map(
          ([moduleName, templates]) => ({
            moduleName,
            title: moduleName,
            localizedTitle: st(
              `templateWorkflows.category.${normalizeI18nKey(moduleName)}`,
              moduleName
            ),
            templates: templates.map((name) => ({
              name,
              mediaType: 'image',
              mediaSubtype: 'jpg',
              description: name
            }))
          })
        )
      ]

      const groupedByCategory = [
        {
          label: st(
            'templateWorkflows.category.ComfyUI Examples',
            'ComfyUI Examples'
          ),
          modules: [
            createAllCategory(),
            ...allTemplates.filter((t) => t.moduleName === 'default')
          ]
        },
        ...(Object.keys(customTemplates.value).length > 0
          ? [
              {
                label: st(
                  'templateWorkflows.category.Custom Nodes',
                  'Custom Nodes'
                ),
                modules: allTemplates.filter((t) => t.moduleName !== 'default')
              }
            ]
          : [])
      ]

      return groupedByCategory
    })

    const enhancedTemplates = computed<EnhancedTemplate[]>(() => {
      const allTemplates: EnhancedTemplate[] = []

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
              ...(template.models || [])
            ].join(' ')
          }

          allTemplates.push(enhancedTemplate)
        })
      })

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
              searchableText: `${name} ${moduleName} extension`
            }
            allTemplates.push(enhancedTemplate)
          })
        }
      )

      const filteredTemplates = isCloud
        ? allTemplates
        : allTemplates.filter(
            (template) => !template.requiresCustomNodes?.length
          )

      return filteredTemplates
    })

    const filterTemplatesByCategory = (categoryId: string) => {
      if (categoryId === 'all') {
        return enhancedTemplates.value
      }

      if (categoryId.startsWith('basics-')) {
        return enhancedTemplates.value.filter(
          (t) =>
            t.isEssential &&
            t.category?.toLowerCase().replace(/\s+/g, '-') ===
              categoryId.replace('basics-', '')
        )
      }

      if (categoryId === 'popular') {
        return enhancedTemplates.value
      }

      if (categoryId === 'partner-nodes') {
        return enhancedTemplates.value.filter((t) => t.isPartnerNode)
      }

      if (categoryId.startsWith('extension-')) {
        const moduleName = categoryId.replace('extension-', '')
        return enhancedTemplates.value.filter(
          (t) => t.sourceModule === moduleName
        )
      }

      const filter = categoryFilters.value.get(categoryId)
      if (!filter) {
        return enhancedTemplates.value
      }

      return enhancedTemplates.value.filter((template) => {
        if (filter.category && template.category !== filter.category) {
          return false
        }
        if (
          filter.categoryGroup &&
          template.categoryGroup !== filter.categoryGroup
        ) {
          return false
        }
        return true
      })
    }

    const navGroupedTemplates = computed<(NavItemData | NavGroupData)[]>(() => {
      if (!isLoaded.value) return []

      const items: (NavItemData | NavGroupData)[] = []

      categoryFilters.value.clear()

      items.push({
        id: 'all',
        label: st('templateWorkflows.category.All', 'All Templates'),
        icon: getCategoryIcon('all')
      })

      items.push({
        id: 'popular',
        label: st('templateWorkflows.category.Popular', 'Popular'),
        icon: 'icon-[lucide--flame]'
      })

      const essentialCats = coreTemplates.value.filter(
        (cat) => cat.isEssential && cat.templates.length > 0
      )

      if (essentialCats.length > 0) {
        essentialCats.forEach((essentialCat) => {
          const categoryIcon = essentialCat.icon
          const categoryTitle = essentialCat.title
          const categoryId = generateCategoryId('basics', essentialCat.title)
          items.push({
            id: categoryId,
            label: st(
              `templateWorkflows.category.${normalizeI18nKey(categoryTitle)}`,
              categoryTitle
            ),
            icon:
              categoryIcon ||
              getCategoryIcon(essentialCat.type || 'getting-started')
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
              items: []
            })
          }

          const group = categoryGroups.get(categoryGroup)!

          const categoryId = generateCategoryId(categoryGroup, category.title)

          categoryFilters.value.set(categoryId, {
            category: category.title,
            categoryGroup: categoryGroup
          })

          group.items.push({
            id: categoryId,
            label: st(
              `templateWorkflows.category.${normalizeI18nKey(category.title)}`,
              category.title
            ),
            icon: categoryIcon || getCategoryIcon(category.type || 'default')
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
                    word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
                )
                .join(' ')
            ),
            items: group.items
          })
        }
      })

      const partnerNodeCount = enhancedTemplates.value.filter(
        (t) => t.isPartnerNode
      ).length

      if (partnerNodeCount > 0) {
        items.push({
          id: 'partner-nodes',
          label: st(
            'templateWorkflows.category.Partner Nodes',
            'Partner Nodes'
          ),
          icon: 'icon-[lucide--handshake]'
        })
      }

      const extensionCounts = enhancedTemplates.value.filter(
        (t) => t.sourceModule !== 'default'
      ).length

      if (extensionCounts > 0) {
        const extensionModules = Array.from(
          new Set(
            enhancedTemplates.value
              .filter((t) => t.sourceModule !== 'default')
              .map((t) => t.sourceModule)
          )
        ).sort()

        const extensionItems: NavItemData[] = extensionModules.map(
          (moduleName) => ({
            id: `extension-${moduleName}`,
            label: st(
              `templateWorkflows.category.${normalizeI18nKey(moduleName)}`,
              moduleName
            ),
            icon: getCategoryIcon('extensions')
          })
        )

        items.push({
          title: st('templateWorkflows.category.Extensions', 'Extensions'),
          items: extensionItems,
          collapsible: true
        })
      }

      return items
    })

    function resolveCategoryId(categoryId: string) {
      const categoryIds = navGroupedTemplates.value.flatMap((item) =>
        'id' in item ? item.id : item.items.map(({ id }) => id)
      )
      if (categoryIds.includes(categoryId)) return categoryId
      return categoryIds.includes('popular') ? 'popular' : 'all'
    }

    async function fetchCoreTemplates() {
      const locale = i18n.global.locale.value
      const [coreResult, englishResult, logoIndexResult] = await Promise.all([
        api.getCoreWorkflowTemplates(locale),
        isCloud && locale !== 'en'
          ? api.getCoreWorkflowTemplates('en')
          : Promise.resolve([]),
        fetchLogoIndex()
      ])

      coreTemplates.value = coreResult
      englishTemplates.value = englishResult
      logoIndex.value = logoIndexResult

      const coreNames = coreTemplates.value.flatMap((category) =>
        category.templates.map((template) => template.name)
      )
      const customNames = Object.values(customTemplates.value).flat()
      knownTemplateNames.value = new Set([...coreNames, ...customNames])
    }

    async function loadWorkflowTemplates() {
      try {
        if (!isLoaded.value) {
          customTemplates.value = await api.getWorkflowTemplates()
          await fetchCoreTemplates()
          isLoaded.value = true
        }
      } catch (error) {
        console.error('Error fetching workflow templates:', error)
      }
    }

    watch(
      () => i18n.global.locale.value,
      async () => {
        if (!isLoaded.value) return
        try {
          await fetchCoreTemplates()
        } catch (error) {
          console.error('Error reloading templates for new locale:', error)
        }
      }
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

    function getLogoUrl(provider: string): string {
      const logoPath = logoIndex.value[provider]
      if (!logoPath) return ''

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
            license: template.license
          }
        }
      }

      return null
    }

    return {
      groupedTemplates,
      navGroupedTemplates,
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
      getLogoUrl
    }
  }
)
