// For more info, see https://github.com/storybookjs/eslint-plugin-storybook#configuration-flat-config-format

import path from 'node:path'

import pluginJs from '@eslint/js'
import pluginI18n from '@intlify/eslint-plugin-vue-i18n'
import type { ESLint } from 'eslint'
// eslint-config-prettier disables ESLint rules that conflict with formatters (oxfmt)
import eslintConfigPrettier from 'eslint-config-prettier'
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript'
import betterTailwindcss from 'eslint-plugin-better-tailwindcss'
import { getDefaultSelectors } from 'eslint-plugin-better-tailwindcss/api/defaults'
import {
  MatcherType,
  SelectorKind,
} from 'eslint-plugin-better-tailwindcss/api/types'
import { importX } from 'eslint-plugin-import-x'
import oxlint from 'eslint-plugin-oxlint'
import unusedImports from 'eslint-plugin-unused-imports'
import pluginVue from 'eslint-plugin-vue'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import {
  configs as tseslintConfigs,
  parser as tseslintParser,
} from 'typescript-eslint'
import vueParser from 'vue-eslint-parser'

import {
  tailwindScriptFiles,
  tailwindScriptIgnores,
  templateFiles,
} from './scripts/eslintScope.ts'
import posthogCapture from './tools/eslint-plugins/posthogCapture.ts'
import productLinks from './tools/eslint-plugins/productLinks.ts'
import templateClasses from './tools/eslint-plugins/templateClasses.ts'

const extraFileExtensions = ['.vue']

// Only utilities that resolve a theme token are checked, so a class like
// `text-danger` with no `--color-danger` fails lint while custom CSS hooks
// (`side-bar-button`, `lg-node`, PrimeIcons `pi-*`) stay allowed.
const tailwindTokenUtilityPrefixPattern = [
  'accent',
  'animate',
  'bg',
  'border',
  'caret',
  'decoration',
  'divide',
  'fill',
  'font',
  'from',
  'inset-ring',
  'inset-shadow',
  'outline',
  'placeholder',
  'ring',
  'rounded',
  'shadow',
  'stroke',
  'text',
  'to',
  'via',
].join('|')
const nonTokenUtilityClassPattern = `^(?!(?:.*:)?!?(?:${tailwindTokenUtilityPrefixPattern})-)`

const themeColorUtilityPattern = [
  'accent',
  'bg',
  'border(?:-[trblsexy])?',
  'caret',
  'decoration',
  'divide',
  'fill',
  'from',
  'inset-ring',
  'inset-shadow',
  'outline',
  'placeholder',
  'ring',
  'shadow',
  'stroke',
  'text',
  'to',
  'via',
].join('|')
const specializedThemeTokenPattern = [
  'button-',
  'comfy-',
  'component-',
  'dialog-',
  'input-surface(?:/|$)',
  'interface-',
  'modal-',
  'nav-',
  'node-',
  'text-(?:primary|secondary)(?:/|$)',
  'video-',
].join('|')
const specializedThemeClassPattern = `^(?:.*:)?!?(?:${themeColorUtilityPattern})-(?:${specializedThemeTokenPattern})`

const i18nPlugin = pluginI18n as unknown as ESLint.Plugin

// .oxlintrc.json `ignorePatterns` is the shared ignore list for both linters;
// the rest of the oxlint configs switch off ESLint rules oxlint already runs.
const noTooltipDirective = {
  selector: "VAttribute[directive=true][key.name.name='tooltip']",
  message:
    'Use the Button tooltip prop or the design-system Tooltip compound instead of v-tooltip.',
}

const tooltipProviderRestriction = {
  selector: "VElement[rawName='TooltipProvider']",
  message:
    'App.vue owns the tooltip provider. Add a nested provider only for a surface with its own open delay, and list it here.',
}

const tooltipProviderSurfaces = [
  'src/components/graph/SelectionToolbox.vue',
  'src/renderer/core/layout/transform/TransformPane.vue',
]

const graphCanvasTemplates = [
  'src/components/graph/**/*.vue',
  'src/renderer/**/*.vue',
]

const transformBindingRestriction = {
  selector:
    "VAttribute[directive=true][key.name.name='bind'][key.argument.name='style'] Property:matches([computed=false][key.name=/^(transform|translate|scale|rotate)$/], [key.value=/^(transform|translate|scale|rotate)$/]):not(CallExpression Property)",
  message:
    'A bound transform makes Chrome recomposite the whole page each time it changes. Set it with useCompositedTransform, or list the file here when the transform only changes outside pan, zoom and drag.',
}

const agentPlatformChannelRestrictions = [
  {
    selector:
      "MemberExpression:matches([object.name='navigator'], [object.object.name='window'][object.property.name='navigator']):matches([computed=false][property.name='clipboard'], [computed=true][property.value='clipboard'])",
    message: 'Use the shared clipboard composables.',
  },
  {
    selector:
      "CallExpression:matches([callee.name='getServerFeature'], [callee.property.name='getServerFeature'])",
    message: 'Read server flags through useFeatureFlags.',
  },
  {
    selector:
      ":matches(AssignmentExpression > MemberExpression.left, UpdateExpression > MemberExpression.argument):matches([object.property.name='ds'], [object.object.property.name='ds'])",
    message: 'Use the canvas viewport methods.',
  },
  {
    // Syntax cannot tell a Date from a number, and the platform owns both:
    // src/utils/dateTimeUtil.ts, src/utils/numberUtil.ts, and vue-i18n d()/n().
    selector:
      'CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/]',
    message:
      'Format dates and numbers with the platform formatting utilities or vue-i18n.',
  },
  {
    selector:
      "ImportDeclaration[source.value='@/i18n'] > ImportSpecifier[imported.name='t']",
    message: 'Use useI18n in composition scope or a platform service.',
  },
]

const oxlintConfigs = oxlint.buildFromOxlintConfigFile(
  path.resolve(import.meta.dirname, '.oxlintrc.json'),
)
const sharedIgnores = oxlintConfigs.filter((config) => !config.rules)
const rulesCoveredByOxlint = oxlintConfigs.filter((config) => config.rules)

const commonGlobals = {
  ...globals.browser,
  __COMFYUI_FRONTEND_VERSION__: 'readonly',
  __COMFYUI_FRONTEND_COMMIT__: 'readonly',
  __DISTRIBUTION__: 'readonly',
  __IS_NIGHTLY__: 'readonly',
} as const

const settings = {
  'import-x/resolver-next': [
    createTypeScriptImportResolver({
      alwaysTryTypes: true,
      project: [
        './tsconfig.json',
        './browser_tests/tsconfig.json',
        './apps/*/tsconfig.json',
        './packages/*/tsconfig.json',
      ],
      noWarnOnMultipleProjects: true,
    }),
  ],
  'vue-i18n': {
    // The rule checks that a path exists, not that it reaches a string, so
    // t('g') is accepted. packages/** is left out because a shared package is
    // consumed against all three catalogs, so there is no single one to pin.
    //
    // ESLint's --cache keys on file content and config, never on catalog
    // content, so removing a key without touching its call sites can survive a
    // cache hit.
    localeDir: [
      { pattern: './src/locales/en/main.json', localeKey: 'path' },
      {
        pattern: './scripts/i18n/eslint-generated-messages.js',
        localeKey: 'key',
      },
    ],
    // localeDir is relative to ESLint's cwd, so a workspace-local lint run
    // would resolve it to nothing and silently report no missing keys.
    cwd: import.meta.dirname,
    messageSyntaxVersion: '^9.0.0',
  },
} as const

const billingWebI18nSettings = {
  'vue-i18n': {
    localeDir: [
      {
        pattern: './apps/billing-web/src/locales/en/main.json',
        localeKey: 'path',
      },
    ],
    cwd: import.meta.dirname,
    messageSyntaxVersion: '^9.0.0',
  },
} as const

const commonParserOptions = {
  parser: tseslintParser,
  ecmaVersion: 2020,
  sourceType: 'module',
  extraFileExtensions,
} as const

const layerClassRestriction = {
  pattern: '^(?:.*:)?!?-?z-(?:[0-9]{3,}|\\[.*\\]|\\(.*\\))!?$',
  message:
    'Use a named layer for cross-component ordering; keep local stacking inside an isolated owner.',
}

const arbitraryVariantWithHas = '\\[(?:[^\\[\\]]|\\[[^\\[\\]]*\\])*:has\\('

const compoundVariantPrefixes = '(?:(?:not|in|peer|group)-)*'

const nestedHasClassRestriction = {
  pattern: `(?:^|:)${compoundVariantPrefixes}(?:group-|not-in-)${compoundVariantPrefixes}(?:has-|${arbitraryVariantWithHas})|(?:^|:)(?:not-)?has-.+:\\*{1,2}:`,
  message:
    'This compiles to :has() inside :is() or :not() ahead of a descendant combinator, which makes Chrome restyle the whole document on any DOM insertion. Use an arbitrary variant such as [.group:has(:focus-visible)_&]: instead.',
}

const darkVariantRestriction = {
  pattern: '(?:^|:)dark(?:-theme)?:',
  message:
    'Do not use the dark: variant. Use a semantic token from the design-system theme, such as bg-node-component-surface, which already resolves per theme.',
}

const compositorUpdateUtilities = [
  '(?:opacity|translate|scale|rotate|w|h|size|min|max|z|will-change|backdrop|mask|clip|overflow)-VALUE',
  '(?:inset-(?!shadow|ring)|(?:top|right|bottom|left|start|end)-)VALUE',
  '[mp][xytrblse]?-VALUE',
  '(?:transform|inline|filter|blur)(?:-VALUE)?',
  'visible|invisible|collapse|hidden|block|flex|grid|contents',
  'static|relative|absolute|fixed|sticky',
]
  .join('|')
  .replaceAll('VALUE', '(?:[^:\\[(]|\\[[^\\]]*\\]|\\([^)]*\\))+')

const nodeHoverClassRestriction = {
  pattern: `(?:^|:)(?:not-)?group-hover/node:(?:.*:)?!?-?(?:${compositorUpdateUtilities})!?$`,
  message:
    'Changing geometry, visibility or opacity on node hover forces a full compositor update. Change color or stroke-opacity instead.',
}

const classPropertySelector = {
  kind: SelectorKind.Variable,
  name: '.+',
  match: [
    {
      type: MatcherType.ObjectValue,
      path: '[cC]lass(?:es)?$',
    },
  ],
}

const classConstantSelector = {
  kind: SelectorKind.Variable,
  name: '.*[cC]lass(?:es)?',
  match: [{ type: MatcherType.String }],
}

const tailwindConfigs = defineConfig([
  betterTailwindcss.configs.recommended,
  {
    settings: {
      'better-tailwindcss': {
        entryPoint: path.resolve(
          import.meta.dirname,
          'packages/design-system/src/css/style.css',
        ),
        selectors: [
          ...getDefaultSelectors(),
          {
            kind: SelectorKind.Callee,
            name: '^cva$',
            match: [{ type: MatcherType.ObjectValue, path: '^base$' }],
          },
        ],
      },
    },
    rules: {
      'better-tailwindcss/no-unknown-classes': [
        'error',
        { ignore: [nonTokenUtilityClassPattern] },
      ],
      // Off: may conflict with oxfmt formatting
      'better-tailwindcss/enforce-consistent-line-wrapping': 'off',
      // Off: large batch change, enable and apply with `eslint --fix`
      'better-tailwindcss/enforce-consistent-class-order': 'error',
      // collapse (mt-2 mb-2 → my-2) is an unmemoized subset search: ~30 s per lint
      'better-tailwindcss/enforce-canonical-classes': [
        'error',
        { collapse: false },
      ],
      'better-tailwindcss/no-deprecated-classes': 'error',
      'better-tailwindcss/no-restricted-classes': [
        'error',
        { restrict: [darkVariantRestriction, nestedHasClassRestriction] },
      ],
    },
  },
  {
    name: 'design-system/owned-layers',
    files: ['src/**/*.{ts,vue}'],
    rules: {
      'better-tailwindcss/no-restricted-classes': [
        'error',
        {
          restrict: [
            darkVariantRestriction,
            layerClassRestriction,
            nestedHasClassRestriction,
          ],
        },
      ],
    },
  },
  {
    name: 'design-system/core-ui-theme-tokens',
    files: [
      'src/components/ui/**/*.{ts,vue}',
      'packages/design-system/src/components/**/*.{ts,vue}',
    ],
    rules: {
      'better-tailwindcss/no-restricted-classes': [
        'error',
        {
          restrict: [
            darkVariantRestriction,
            layerClassRestriction,
            nestedHasClassRestriction,
            {
              pattern: specializedThemeClassPattern,
              message:
                'Generic UI components must use core semantic theme tokens instead of specialized tokens.',
            },
          ],
        },
      ],
    },
  },
  {
    name: 'comfy/vue-node-hover',
    files: ['src/renderer/extensions/vueNodes/**/*.{ts,vue}'],
    ignores: ['**/*.test.ts', '**/*.stories.ts'],
    rules: {
      'better-tailwindcss/no-restricted-classes': [
        'error',
        {
          restrict: [
            darkVariantRestriction,
            layerClassRestriction,
            nestedHasClassRestriction,
            nodeHoverClassRestriction,
          ],
          selectors: {
            extends: [classPropertySelector, classConstantSelector],
          },
        },
      ],
    },
  },
  {
    files: ['apps/billing-web/**/*.{ts,vue}'],
    settings: {
      'better-tailwindcss': {
        entryPoint: path.resolve(
          import.meta.dirname,
          'apps/billing-web/src/styles.css',
        ),
      },
    },
  },
])

export default defineConfig([
  ...sharedIgnores,
  {
    name: 'comfy/agent-shared-deadlines',
    files: [
      'src/workbench/extensions/agent/composables/agent/useAttachment.ts',
      'src/workbench/extensions/agent/services/agent/agentEventSource.ts',
    ],
    rules: {
      'no-restricted-globals': ['error', 'setTimeout', 'clearTimeout'],
      'no-restricted-properties': [
        'error',
        { property: 'setTimeout', message: 'Use VueUse or es-toolkit timers.' },
        {
          property: 'clearTimeout',
          message: 'Use VueUse or es-toolkit timers.',
        },
      ],
    },
  },
  {
    files: tailwindScriptFiles,
    ignores: [...tailwindScriptIgnores, ...templateFiles],
    extends: tailwindConfigs,
    languageOptions: {
      parser: tseslintParser,
      parserOptions: { ecmaVersion: 2020, sourceType: 'module' },
    },
  },
  {
    files: templateFiles,
    extends: [
      {
        files: ['./**/*.{ts,mts}'],
        settings,
        languageOptions: {
          globals: commonGlobals,
          parserOptions: commonParserOptions,
        },
      },
      {
        files: ['./**/*.vue'],
        settings,
        languageOptions: {
          globals: commonGlobals,
          parser: vueParser,
          parserOptions: commonParserOptions,
        },
      },
      pluginJs.configs.recommended,

      tseslintConfigs.recommended,
      {
        // vue-tsc owns undefined-name checks in .vue script blocks
        files: ['**/*.vue'],
        rules: {
          'no-undef': 'off',
        },
      },
      // Difference in typecheck on CI vs Local
      pluginVue.configs['flat/recommended'],
      ...tailwindConfigs,
      {
        files: ['**/*.vue'],
        plugins: { 'template-classes': templateClasses },
        rules: {
          'template-classes/icon-element': 'error',
        },
      },
      {
        files: [
          'src/**/*.vue',
          'apps/billing-web/**/*.vue',
          'packages/account-ui/**/*.vue',
          'packages/layer-editor-ui/**/*.vue',
          'packages/mask-editor/src/ui/**/*.vue',
        ],
        plugins: { 'template-classes': templateClasses },
        rules: {
          'template-classes/no-default-utilities': 'error',
          'template-classes/no-redundant-component-classes': 'error',
          'template-classes/no-inherited-utilities': 'error',
          'template-classes/prefer-design-system-button': 'error',
        },
      },
      // Disables ESLint rules that conflict with formatters
      eslintConfigPrettier,
      importX.flatConfigs.recommended,
      importX.flatConfigs.typescript,
      {
        // oxlint runs this rule elsewhere; it cannot see template usages in SFCs
        files: ['**/*.vue'],
        plugins: { 'unused-imports': unusedImports },
        rules: { 'unused-imports/no-unused-imports': 'error' },
      },
      {
        plugins: { '@intlify/vue-i18n': i18nPlugin },
        rules: {
          '@typescript-eslint/no-explicit-any': 'off',
          '@typescript-eslint/no-unused-vars': 'off',
          '@typescript-eslint/prefer-as-const': 'off',
          '@typescript-eslint/consistent-type-imports': 'error',
          'vue/no-v-html': 'off',
          'vue/multi-word-component-names': 'off', // TODO: fix
          'vue/no-template-shadow': 'off', // TODO: fix
          'vue/match-component-import-name': 'error',
          'vue/no-content-outside-block': 'error',
          'vue/no-props-shadow': 'error',
          'vue/no-unused-properties': 'error',
          'vue/no-unused-refs': 'error',
          'vue/no-useless-mustaches': 'error',
          'vue/no-useless-v-bind': 'error',
          'vue/no-unused-emit-declarations': 'error',
          'vue/no-use-v-else-with-v-for': 'error',
          'vue/one-component-per-file': 'error',
          'vue/require-default-prop': 'off', // TODO: fix -- this one is very worthwhile

          // i18n rules
          '@intlify/vue-i18n/no-raw-text': [
            'error',
            {
              attributes: {
                '/.+/': [
                  'aria-label',
                  'aria-placeholder',
                  'aria-roledescription',
                  'aria-valuetext',
                  'label',
                  'placeholder',
                  'title',
                  'tooltip',
                ],
                img: ['alt'],
              },
              // Ignore strings that are:
              // 1. Less than 2 characters
              // 2. Only symbols/numbers/whitespace (no letters)
              // 3. Match specific patterns
              ignorePattern:
                '^[^a-zA-Z]*$|^.{0,1}$|^[\\w._%+-]+@[\\w.-]+\\.[A-Za-z]{2,}$',
              ignoreNodes: [
                'md-icon',
                'v-icon',
                'pre',
                'code',
                'script',
                'style',
              ],
              // Brand names and technical terms that shouldn't be translated
              ignoreText: [
                'API',
                'App Data:',
                'App Path:',
                'ComfyUI',
                'CPU',
                'fps',
                'GB',
                'GitHub',
                'GPU',
                'JSON',
                'KB',
                'LoRA',
                'MB',
                'ms',
                'OpenAI',
                'png',
                'px',
                'RAM',
                'URL',
                'YAML',
                '1.2 MB',
              ],
            },
          ],
        },
      },
      ...rulesCoveredByOxlint,
      {
        rules: {
          'import-x/default': 'off',
          'import-x/export': 'off',
          'import-x/namespace': 'off',
          'import-x/no-duplicates': 'off',
          'import-x/no-named-as-default': 'off',
          'import-x/consistent-type-specifier-style': 'off',
        },
      },

      {
        name: 'comfy/enforce-sanitized-html-boundary',
        files: ['src/**/*.vue'],
        rules: {
          'vue/no-v-html': 'error',
        },
      },
      {
        name: 'comfy/design-system-tooltip',
        files: ['src/**/*.vue'],
        rules: {
          'vue/no-restricted-syntax': ['error', noTooltipDirective],
        },
      },
      {
        name: 'comfy/single-tooltip-provider',
        files: ['src/**/*.vue'],
        ignores: ['src/App.vue', ...tooltipProviderSurfaces],
        rules: {
          'vue/no-restricted-syntax': [
            'error',
            noTooltipDirective,
            tooltipProviderRestriction,
          ],
        },
      },
      {
        name: 'comfy/composited-transform',
        files: graphCanvasTemplates,
        ignores: [
          ...tooltipProviderSurfaces,
          'src/renderer/extensions/linearMode/MobileDisplay.vue',
          'src/renderer/extensions/vueNodes/components/LGraphNode.vue',
        ],
        rules: {
          'vue/no-restricted-syntax': [
            'error',
            noTooltipDirective,
            tooltipProviderRestriction,
            transformBindingRestriction,
          ],
        },
      },
      {
        name: 'comfy/composited-transform-tooltip-surfaces',
        files: tooltipProviderSurfaces,
        rules: {
          'vue/no-restricted-syntax': [
            'error',
            noTooltipDirective,
            transformBindingRestriction,
          ],
        },
      },
    ],
  },
  ...(
    [
      ['src', settings],
      ['packages/mask-editor/src/ui', settings],
      ['apps/billing-web', billingWebI18nSettings],
    ] as const
  ).map(([root, treeSettings]) => ({
    files: [`${root}/**/*.{ts,vue}`],
    ignores: tailwindScriptIgnores,
    settings: treeSettings,
    plugins: { '@intlify/vue-i18n': i18nPlugin },
    rules: { '@intlify/vue-i18n/no-missing-keys': 'error' as const },
  })),
  {
    name: 'comfy/product-links',
    files: ['src/**/*.{ts,vue}'],
    ignores: [
      'src/lib/**',
      '**/*.d.ts',
      '**/*.test.ts',
      '**/*.stories.ts',
      '**/__tests__/**',
      '**/__fixtures__/**',
    ],
    plugins: { 'product-links': productLinks },
    rules: { 'product-links/require-utm': 'error' },
  },
  {
    name: 'comfy/posthog-capture',
    files: ['{src,apps,packages}/**/*.{ts,vue}'],
    ignores: [
      ...tailwindScriptIgnores,
      '**/*.stories.ts',
      'src/platform/telemetry/providers/cloud/PostHogTelemetryProvider.ts',
      'apps/billing-web/src/telemetry/billingWebTelemetry.ts',
    ],
    plugins: { 'posthog-capture': posthogCapture },
    rules: { 'posthog-capture/no-raw-capture': 'error' },
  },
  {
    name: 'comfy/agent-platform-channels',
    files: ['src/workbench/extensions/agent/**/*.{ts,vue}'],
    ignores: [
      '**/*.test.ts',
      '**/*.stories.ts',
      '**/CrdtDevPanel.vue',
      '**/crdtLog.ts',
    ],
    rules: {
      'no-console': 'error',
      'no-restricted-syntax': ['error', ...agentPlatformChannelRestrictions],
    },
  },
  {
    // After the channels block: flat config replaces a rule's options per
    // file, so this entry repeats the channel restrictions and adds its own.
    name: 'comfy/agent-shared-filenames',
    files: [
      'src/workbench/extensions/agent/utils/attachableFiles.ts',
      'src/workbench/extensions/agent/utils/resolveReplyAssetDownload.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...agentPlatformChannelRestrictions,
        {
          selector:
            "CallExpression[callee.property.name=/^(split|lastIndexOf)$/]:matches([arguments.0.value='.'], [arguments.0.value='/'], [arguments.0.value='\\\\'])",
          message:
            'Use the platform filename utilities (getFilenameDetails, getPathDetails).',
        },
      ],
    },
  },
  {
    name: 'comfy/mask-editor-package-direction',
    files: ['packages/mask-editor/src/**/*.{ts,vue}'],
    ignores: ['**/*.test.ts'],
    plugins: { 'import-x': importX },
    settings,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/*'],
              message:
                'Keep application integration in the mask-editor host adapters.',
            },
          ],
        },
      ],
      'import-x/no-restricted-paths': [
        'error',
        {
          zones: [
            {
              target: './packages/mask-editor/src',
              from: './src',
              message:
                'Keep application integration in the mask-editor host adapters.',
            },
          ],
        },
      ],
    },
  },
])
