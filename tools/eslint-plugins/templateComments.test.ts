import { RuleTester } from 'eslint'
import { describe, it } from 'vitest'
import vueParser from 'vue-eslint-parser'

import templateComments from './templateComments'

RuleTester.describe = describe
RuleTester.it = it

const ruleTester = new RuleTester({
  languageOptions: {
    parser: vueParser,
    parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
  },
})

const filename = 'Fixture.vue'

ruleTester.run(
  'no-template-comments',
  templateComments.rules['no-template-comments'],
  {
    valid: [
      {
        name: 'machine instructions and script comments',
        filename,
        code: `<template>
  <!-- eslint-disable-next-line vue/no-v-html -->
  <div v-html="html" />
  <!-- @vue-expect-error -->
  <Child :value="1" />
  <!-- @vue-generic {string} -->
  <Generic :items="[]" />
  <!-- prettier-ignore -->
  <pre> x </pre>
  <!-- fallow-ignore-next-line css-token-drift -->
  <i class="icon-[lucide--x]" />
  <div
    :class="[
      // fallow-ignore-next-line css-token-drift
      'max-h-[min(64rem,calc(100dvh-3rem))]',
    ]"
  />
</template>
<script setup lang="ts">
// script comments belong to comfy/no-comments
</script>
`,
      },
    ],
    invalid: [
      {
        name: 'HTML comments inside and outside the template, and JavaScript comments in bindings',
        filename,
        code: `<!-- SFC banner -->
<template>
  <!-- Header -->
  <div :class="/* a note */ cls" />
  <div :class="/* @vue-ignore */ cls" />
  <!-- eslint-disable-next-line vue/no-v-html -- trusted markup -->
  <div v-html="html" />
</template>
`,
        errors: Array.from({ length: 5 }, () => ({ messageId: 'template' })),
      },
    ],
  },
)
