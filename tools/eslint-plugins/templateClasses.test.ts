import path from 'node:path'

import { RuleTester } from 'eslint'
import { describe, it } from 'vitest'
import vueParser from 'vue-eslint-parser'

import templateClasses from './templateClasses'

RuleTester.describe = describe
RuleTester.it = it

const ruleTester = new RuleTester({
  languageOptions: {
    parser: vueParser,
    parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
  },
})

const filename = path.join(
  import.meta.dirname,
  '../../src/components/LintFixture.vue',
)
const buttonImport =
  "<script setup>\nimport Button from '@comfyorg/design-system/button/Button'\n</script>\n"
const inputImport =
  "<script setup>\nimport Input from '@comfyorg/design-system/input/Input'\n</script>\n"
const badgeImport =
  "<script setup>\nimport Badge from '@comfyorg/design-system/badge/Badge'\n</script>\n"

function vue(template: string, script = '') {
  return { filename, code: `${script}<template>${template}</template>\n` }
}

function redundant(template: string, output: string, script = '') {
  return { ...vue(template, script), output: vue(output, script).code }
}

ruleTester.run('icon-element', templateClasses.rules['icon-element'], {
  valid: [
    vue('<i class="icon-[lucide--check]" />'),
    vue('<i class="icon-[lucide--check] size-5 shrink" />'),
    vue('<i class="size-4 shrink-0" />'),
    vue('<i class="icon-[lucide--check]" :title="\'size-4 shrink-0\'" />'),
    vue('<i class="icon-[lucide--check]" :class="size === \'size-4\'" />'),
    vue("<i :class=\"active ? 'icon-[lucide--check]' : 'size-4 shrink-0'\" />"),
    vue('<i :class="cn(loading && \'icon-[lucide--loader]\')" />'),
    vue('<span class="text-sm" />'),
    vue('<Button icon="icon-[lucide--check]" />'),
    vue('<div @click="track(\'icon-[lucide--check]\')" />'),
    vue('<i v-bind="{ class: \'icon-[lucide--check]\' }" />'),
    vue('<span v-bind="{ title: \'icon-[lucide--check]\' }" />'),
    vue(
      "<span v-bind=\"{ class: 'text-sm', title: 'icon-[lucide--check]' }\" />",
    ),
    vue(
      "<span :class=\"iconName === 'icon-[lucide--check]' ? 'active' : ''\" />",
    ),
    vue('<span :class="iconName === \'icon-[lucide--check]\'" />'),
    vue('<div class="[&_i]:size-4"><i class="icon-[comfy--logo]" /></div>'),
  ],
  invalid: [
    ...[
      '<span class="size-4 icon-[lucide--check]" />',
      '<div class="icon-[comfy--logo]" />',
      '<button class="hover:icon-[lucide--check]" />',
      '<Button class="icon-[lucide--check]" />',
      '<span :class="\'icon-[lucide--check]\'" />',
      '<span :class="cn(loading && \'icon-[lucide--loader]\')" />',
      "<span :class=\"active ? 'icon-[lucide--check]' : 'text-sm'\" />",
      '<span :class="{ \'icon-[lucide--check]\': active }" />',
      '<span v-bind="{ class: \'icon-[lucide--check]\' }" />',
      "<span v-bind=\"{ 'class': cn(active && 'icon-[lucide--check]') }\" />",
      "<span :class=\"iconName === 'check' ? 'icon-[lucide--check]' : ''\" />",
      "<span :class=\"'icon-[lucide--' + name + ']'\" />",
      '<span :class="`icon-[${family}--${name}]`" />',
    ].map((template) => ({
      ...vue(template),
      errors: [{ messageId: 'wrongElement' }],
    })),
    ...[
      '<i class="icon-[lucide--check] size-4" />',
      '<i class="shrink-0" :class="\'icon-[lucide--check]\'" />',
      '<i class="icon-[lucide--check]" :class="cn(active && \'size-4\')" />',
      "<i :class=\"{ 'icon-[lucide--check]': active, 'shrink-0': true }\" />",
      '<i v-bind="{ class: \'icon-[lucide--check] size-4\' }" />',
      '<i class="icon-mask-[comfy--logo] shrink-0" />',
      '<i class="icon-img-[comfy--logo] size-4" />',
      '<i class="icon-s1.5-[lucide--check] size-4" />',
    ].map((template) => ({
      ...vue(template),
      errors: [{ messageId: 'redundantIconUtility' }],
    })),
    {
      ...vue('<i class="icon-[lucide--check] size-4 shrink-0" />'),
      errors: [
        { messageId: 'redundantIconUtility', data: { token: 'size-4' } },
        { messageId: 'redundantIconUtility', data: { token: 'shrink-0' } },
      ],
    },
  ],
})

ruleTester.run(
  'no-default-utilities',
  templateClasses.rules['no-default-utilities'],
  {
    valid: [
      vue('<div class="flex flex-col md:flex-row" />'),
      vue('<button class="p-0" />'),
      vue('<div class="items-stretch" :class="{ \'items-center\': true }" />'),
      vue('<div class="grid justify-start items-stretch" />'),
      vue('<p class="m-0" />'),
      vue('<div class="place-items-center items-stretch" />'),
      vue('<div class="place-content-center justify-start" />'),
      vue('<div class="space-y-2"><div class="m-0" /><div /></div>'),
      vue('<ul class="divide-y"><li class="border-0 px-2" /></ul>'),
      vue(
        '<section><TransitionGroup tag="div" class="space-y-2"><div key="a" class="m-0" /></TransitionGroup></section>',
      ),
      vue('<div class="border-0" />'),
      vue('<div class="border-none border-[3px]" />'),
      vue('<div class="border-0 border-dashed" />'),
      vue('<div class="border-none" style="border-width: 3px" />'),
      vue('<div class="border-none" :[attributeName]="\'border-solid\'" />'),
      {
        filename,
        code: '<template><div><div class="m-0" /></div></template>\n<style>@layer components { div { margin: 1rem } }</style>\n',
      },
    ],
    invalid: [
      {
        ...redundant(
          '<div class="flex flex-row gap-2" />',
          '<div class="flex gap-2" />',
        ),
        errors: [
          {
            messageId: 'redundant',
            data: { token: 'flex-row', element: 'div' },
          },
        ],
      },
      {
        ...redundant(
          '<span class="p-0 text-sm" />',
          '<span class="text-sm" />',
        ),
        errors: [
          { messageId: 'redundant', data: { token: 'p-0', element: 'span' } },
        ],
      },
      {
        ...redundant('<p><span class="border-0" /></p>', '<p><span /></p>'),
        errors: [
          {
            messageId: 'redundant',
            data: { token: 'border-0', element: 'span' },
          },
        ],
      },
      {
        ...redundant(
          '<div class="p-0 content-[&quot;x&quot;]" />',
          '<div class="content-[&quot;x&quot;]" />',
        ),
        errors: [
          { messageId: 'redundant', data: { token: 'p-0', element: 'div' } },
        ],
      },
    ],
  },
)

ruleTester.run(
  'no-redundant-component-classes',
  templateClasses.rules['no-redundant-component-classes'],
  {
    valid: [
      vue('<Button size="lg" class="h-8 rounded-md">Go</Button>', buttonImport),
      ...[
        '<Button :size="size" class="p-2" />',
        '<Button size="unset" class="p-2" />',
        '<Button class="p-3 p-2" />',
        '<Button :class="\'p-3 p-2\'" />',
        '<Button class="p-3" :class="\'p-2\'" />',
        '<Button class="p-2" :class="classes" />',
        "<Button :class=\"cn('p-3', cn('p-2'))\" />",
        '<Button :class="active ? \'p-2\' : classes" />',
        '<Button :class="forwardedClass" />',
        '<Button :[attribute]="value" class="p-2" />',
      ].map((template) => vue(template, buttonImport)),
      ...[
        '<Badge severity="muted" class="text-foreground" />',
        '<Badge variant="outline" severity="muted" class="text-muted-foreground" />',
        '<Badge :variant="variant" class="rounded-md" />',
        '<Badge :severity="severity" class="rounded-md" />',
        '<Badge variant="unknown" class="rounded-md" />',
        '<Badge severity="unknown" class="rounded-md" />',
        '<Badge v-bind="badgeProps" class="rounded-md" />',
      ].map((template) => vue(template, badgeImport)),
      vue(
        '<Button class="p-2" />',
        "<script setup>import Button from '@/components/ui/unrelated/Button.vue'</script>",
      ),
      vue(
        '<Message :severity="severity" class="rounded-lg" />',
        "<script setup>import Message from '@comfyorg/design-system/message/Message'</script>",
      ),
      vue(
        '<Message severity="unknown" class="rounded-lg" />',
        "<script setup>import Message from '@comfyorg/design-system/message/Message'</script>",
      ),
      vue(
        '<Button :variant="kind" class="rounded-lg">Go</Button>',
        buttonImport,
      ),
      vue(
        '<Button v-bind="buttonProps" class="rounded-lg">Go</Button>',
        buttonImport,
      ),
    ],
    invalid: [
      ...[
        [
          '<Badge class="rounded-md max-w-80" />',
          '<Badge class="max-w-80" />',
          'rounded-md',
        ],
        [
          '<Badge variant="outline" severity="muted" class="bg-transparent max-w-80" />',
          '<Badge variant="outline" severity="muted" class="max-w-80" />',
          'bg-transparent',
        ],
        [
          '<Badge variant="outline" severity="muted" class="text-foreground max-w-80" />',
          '<Badge variant="outline" severity="muted" class="max-w-80" />',
          'text-foreground',
        ],
      ].map(([template, output, token]) => ({
        ...redundant(template, output, badgeImport),
        errors: [
          { messageId: 'redundant', data: { token, component: 'Badge' } },
        ],
      })),
      ...[
        [
          '<Button size="unset" class="font-medium p-3" />',
          '<Button size="unset" class="p-3" />',
          'font-medium',
        ],
        [
          '<Button :class="\'p-2 font-bold\'" />',
          '<Button :class="\'font-bold\'" />',
          'p-2',
        ],
        [
          "<Button :class=\"active ? 'p-2 font-bold' : 'p-3'\" />",
          "<Button :class=\"active ? 'font-bold' : 'p-3'\" />",
          'p-2',
        ],
        ['<Button :class="\'p-2\'" />', '<Button :class="\'\'" />', 'p-2'],
      ].map(([template, output, token]) => ({
        ...redundant(template, output, buttonImport),
        errors: [
          { messageId: 'redundant', data: { token, component: 'Button' } },
        ],
      })),
      ...[
        'apps/billing-web/src/LintFixture.vue',
        'packages/account-ui/src/LintFixture.vue',
      ].map((importer) => ({
        ...redundant('<Button class="p-2" />', '<Button />', buttonImport),
        name: `removes default button padding in ${importer}`,
        filename: path.join(import.meta.dirname, '../..', importer),
        errors: [
          {
            messageId: 'redundant',
            data: { token: 'p-2', component: 'Button' },
          },
        ],
      })),
      {
        ...redundant(
          '<Message severity="success" class="bg-success/15 font-bold" />',
          '<Message severity="success" class="font-bold" />',
          "<script setup>import Message from '@comfyorg/design-system/message/Message'</script>",
        ),
        errors: [
          {
            messageId: 'redundant',
            data: { token: 'bg-success/15', component: 'Message' },
          },
        ],
      },
      {
        ...redundant(
          '<Button size="lg" class="h-10 px-4 font-bold">Go</Button>',
          '<Button size="lg" class="font-bold">Go</Button>',
          buttonImport,
        ),
        errors: [
          {
            messageId: 'redundant',
            data: { token: 'h-10', component: 'Button' },
          },
          {
            messageId: 'redundant',
            data: { token: 'px-4', component: 'Button' },
          },
        ],
      },
      {
        ...redundant(
          '<Button @size="onSize" size="lg" class="h-10">Go</Button>',
          '<Button @size="onSize" size="lg">Go</Button>',
          buttonImport,
        ),
        errors: [
          {
            messageId: 'redundant',
            data: { token: 'h-10', component: 'Button' },
          },
        ],
      },
      {
        ...redundant(
          '<Input class="w-full text-sm max-w-80" />',
          '<Input class="max-w-80" />',
          inputImport,
        ),
        errors: [
          {
            messageId: 'redundant',
            data: { token: 'w-full', component: 'Input' },
          },
          {
            messageId: 'redundant',
            data: { token: 'text-sm', component: 'Input' },
          },
        ],
      },
    ],
  },
)

ruleTester.run(
  'no-inherited-utilities',
  templateClasses.rules['no-inherited-utilities'],
  {
    valid: [
      vue(
        '<div class="text-xs"><Button><span class="text-xs">x</span></Button></div>',
        buttonImport,
      ),
      vue('<div class="text-sm"><i class="pi pi-check text-sm" /></div>'),
      vue(
        '<div class="text-muted-foreground"><a class="text-muted-foreground" href="/">x</a></div>',
      ),
      vue('<div class="text-sm"><h2 class="text-sm font-normal">x</h2></div>'),
      vue('<div class="text-sm"><button class="text-sm">x</button></div>'),
      vue(
        '<p class="text-sm"><TransitionGroup tag="div" class="text-lg"><span key="a" class="text-sm" /></TransitionGroup></p>',
      ),
      vue('<div class="text-sm"><h3><span class="text-sm">x</span></h3></div>'),
      vue(
        '<div class="text-sm md:text-base"><span class="text-sm">x</span></div>',
      ),
      vue(
        '<div class="text-sm"><div class="text-[13px]"><span class="text-sm">x</span></div></div>',
      ),
      vue(
        '<div class="text-sm leading-none"><span class="text-sm">x</span></div>',
      ),
      vue(
        '<div class="text-[0.9em]"><span class="text-[0.9em]">x</span></div>',
      ),
    ],
    invalid: [
      {
        ...redundant(
          '<div class="text-xs"><span class="flex text-xs">x</span></div>',
          '<div class="text-xs"><span class="flex">x</span></div>',
        ),
        errors: [
          {
            messageId: 'redundant',
            data: { token: 'text-xs', element: 'span' },
          },
        ],
      },
      {
        ...redundant(
          '<p class="text-sm leading-5"><span class="leading-5 text-sm md:text-base">x</span></p>',
          '<p class="text-sm leading-5"><span class="md:text-base">x</span></p>',
        ),
        errors: [
          {
            messageId: 'redundant',
            data: { token: 'leading-5', element: 'span' },
          },
          {
            messageId: 'redundant',
            data: { token: 'text-sm', element: 'span' },
          },
        ],
      },
    ],
  },
)

ruleTester.run(
  'prefer-design-system-button',
  templateClasses.rules['prefer-design-system-button'],
  {
    valid: [
      vue('<button class="flex cursor-pointer bg-transparent p-0" />'),
      vue("<button :class=\"cn('size-full', active && 'bg-none')\" />"),
      vue('<button class="flex"><span class="bg-secondary" /></button>'),
      vue('<div class="bg-secondary hover:bg-secondary/80" />'),
      vue('<Button class="bg-secondary" />', buttonImport),
      vue('<button :title="\'bg-secondary\'" />'),
      vue('<button class="bg-transparent! p-0" />'),
      vue("<button :class=\"`bg-${quiet ? 'transparent' : 'none'}`\" />"),
    ],
    invalid: [
      [
        '<button class="flex hover:bg-secondary/80" />',
        'hover:bg-secondary/80',
      ],
      ['<button class="rounded-md bg-secondary" />', 'bg-secondary'],
      ['<button class="hover:!bg-secondary" />', 'hover:!bg-secondary'],
      [
        "<button :class=\"cn('flex', primary ? 'bg-foreground' : 'bg-transparent')\" />",
        'bg-foreground',
      ],
      ['<button :class="{ \'bg-muted\': selected }" />', 'bg-muted'],
      ['<button v-bind:class="`px-2 ${size} bg-base`" />', 'bg-base'],
    ].map(([template, token]) => ({
      ...vue(template),
      errors: [{ messageId: 'styled', data: { token } }],
    })),
  },
)
