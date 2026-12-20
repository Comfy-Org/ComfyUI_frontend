<script setup lang="ts">
import { escape } from 'es-toolkit'
import { Renderer } from 'marked'
import type { Token, Tokens } from 'marked'
import { computed, onBeforeUpdate, onUpdated, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import SanitizedHtml from '@comfyorg/design-system/common/SanitizedHtml'
import MediaLightbox from '@/components/sidebar/tabs/queue/MediaLightbox.vue'
import { useCanvasActionShortcutKeys } from '@/platform/keybindings/canvasActionShortcuts'
import { api } from '@/scripts/api'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { resolveMarkdownUrl } from '@/utils/markdownRendererUtil'

import type { ReplyAsset } from '@/workbench/extensions/agent/utils/replyAssets'
import {
  lexAgentMarkdown,
  renderAgentMarkdownToHtml,
} from '@/workbench/extensions/agent/utils/renderAgentMarkdownToHtml'
import {
  classifyAssetUrl,
  replyAssetResultItem,
  replyAssetViewLocation,
  rewriteAgentAssetHtml,
  splitReplyParagraph,
  tokenReplyAssets,
} from '@/workbench/extensions/agent/utils/replyAssets'
import { renderShortcutKeycaps } from '@/workbench/extensions/agent/utils/shortcutKeycaps'
import CodeBlock from './CodeBlock.vue'
import MarkdownTableBlock from './MarkdownTableBlock.vue'
import ReplyAssetGroup from './ReplyAssetGroup.vue'

const { text } = defineProps<{
  text: string
}>()
const apiBaseUrl = new URL(api.apiURL(''), window.location.origin).href
const normalizedBase = apiBaseUrl.replace(/\/+$/, '')

const { t } = useI18n()
const resolveShortcutKeys = useCanvasActionShortcutKeys()

interface ProseBlock {
  html: string
  table: boolean
}
interface ProseSegment {
  type: 'prose'
  blocks: ProseBlock[]
}
interface CodeSegment {
  type: 'code'
  code: string
  lang: string
}
interface AssetsSegment {
  type: 'assets'
  assets: ReplyAsset[]
}
type Segment = ProseSegment | CodeSegment | AssetsSegment

function isFencedCode(token: Token): token is Tokens.Code {
  return token.type === 'code' && token.codeBlockStyle !== 'indented'
}

function pushAssets(out: Segment[], assets: ReplyAsset[]): void {
  const prev = out.at(-1)
  if (prev?.type === 'assets') prev.assets.push(...assets)
  else out.push({ type: 'assets', assets })
}

function splitTableBlocks(html: string): ProseBlock[] {
  if (!html.includes('agent-markdown-table-scroll')) {
    return [{ html, table: false }]
  }

  const source = document.createElement('template')
  source.innerHTML = html
  const prose = document.createElement('template')
  const blocks: ProseBlock[] = []
  const flush = () => {
    if (prose.innerHTML.trim()) {
      blocks.push({ html: prose.innerHTML, table: false })
    }
    prose.innerHTML = ''
  }
  for (const node of Array.from(source.content.childNodes)) {
    const containsTable =
      node instanceof Element &&
      (node.matches('.agent-markdown-table-scroll') ||
        node.querySelector('.agent-markdown-table-scroll'))
    if (containsTable) {
      flush()
      blocks.push({ html: node.outerHTML, table: true })
    } else {
      prose.content.append(node)
    }
  }
  flush()
  return blocks
}

const segments = computed<Segment[]>(() => {
  const out: Segment[] = []
  let prose = ''
  const flushProse = () => {
    // A run of only blank-line ("space") tokens between two asset blocks
    // (e.g. two bare images joined by AgentMessageGroup.vue's `\n\n`) has no
    // visible content: dropping it here, instead of emitting an empty prose
    // segment, keeps the surrounding assets adjacent so pushAssets can still
    // merge them into one grid.
    if (!prose.trim()) {
      prose = ''
      return
    }
    const label = escape(t('agent.scrollableTable'))
    const html = renderShortcutKeycaps(
      rewriteAgentAssetHtml(
        renderAgentMarkdownToHtml(
          prose,
          apiBaseUrl,
          function (this: Renderer, table) {
            return `<div class="agent-markdown-table-scroll" role="region" aria-label="${label}" tabindex="0">${Renderer.prototype.table.call(this, table)}</div>\n`
          },
        ),
      ),
      resolveShortcutKeys,
    )
    out.push({ type: 'prose', blocks: splitTableBlocks(html) })
    prose = ''
  }
  const pushResolvedAssets = (assets: ReplyAsset[]) => {
    flushProse()
    pushAssets(
      out,
      assets.map(({ subfolder, type, ...asset }) => {
        const url = resolveMarkdownUrl(asset.url, normalizedBase)
        return { ...asset, url, ...replyAssetViewLocation(url) }
      }),
    )
  }
  for (const token of lexAgentMarkdown(text)) {
    if (isFencedCode(token)) {
      flushProse()
      out.push({
        type: 'code',
        code: token.text,
        lang: token.lang?.split(/\s+/)[0] || 'text',
      })
      continue
    }
    const assets = tokenReplyAssets(token)
    if (assets) {
      pushResolvedAssets(assets)
      continue
    }
    const parts = splitReplyParagraph(token)
    if (!parts) {
      prose += token.raw
      continue
    }
    for (const part of parts) {
      if (part.type === 'prose') prose += part.raw
      else pushResolvedAssets(part.assets)
    }
  }
  flushProse()
  return out
})

const streamRoot = useTemplateRef('streamRoot')

function tableRegions() {
  return streamRoot.value?.querySelectorAll<HTMLElement>(
    '.agent-markdown-table-scroll',
  )
}

let tableState: Array<{ region: HTMLElement; left: number; focused: boolean }> =
  []

onBeforeUpdate(() => {
  tableState = Array.from(tableRegions() ?? [], (region) => ({
    region,
    left: region.scrollLeft,
    focused: region === document.activeElement,
  }))
})

onUpdated(() => {
  const regions = tableRegions()
  tableState.forEach(({ region, left, focused }, index) => {
    const replacement = regions?.[index]
    if (region.isConnected || !replacement) return

    if (focused && document.activeElement === document.body) {
      replacement.focus({ preventScroll: true })
    }
    replacement.scrollLeft = left
  })
  tableState = []
})

const proseItems = ref<AugmentedResultItem[]>([])
const proseIndex = ref(-1)

function onProseClick(event: MouseEvent): void {
  const image = event.target
  if (!(image instanceof HTMLImageElement)) return
  const asset = classifyAssetUrl(image.src) ?? {
    url: image.src,
    filename: image.alt || 'image',
    kind: 'image' as const,
  }
  proseItems.value = [replyAssetResultItem({ ...asset, kind: 'image' })]
  proseIndex.value = 0
}

const proseClass = cn(
  'text-sm wrap-break-word text-foreground',
  '[&_img]:mt-2 [&_img]:block [&_img]:h-auto [&_img]:max-w-full [&_img]:cursor-pointer [&_img]:object-contain',
  '[&_a]:cursor-pointer [&_a]:text-primary [&_a]:underline',
  '[&_p]:my-0 [&_p]:pt-4 [&_p:first-child]:pt-0 [&_strong]:font-semibold',
  '[&_h1]:mt-0 [&_h1]:pt-4 [&_h1]:pb-2 [&_h1]:text-2xl [&_h1]:font-semibold',
  '[&_h2]:pt-3.5 [&_h2]:pb-1.5 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:pt-2 [&_h3]:font-semibold',
  '[&_ol]:my-0 [&_ol]:list-decimal [&_ol]:pt-1 [&_ol]:pb-2 [&_ol]:pl-5',
  '[&_ul]:my-0 [&_ul]:list-disc [&_ul]:pt-1 [&_ul]:pb-2 [&_ul]:pl-5',
  '[&_:not(pre)>code]:rounded-sm [&_:not(pre)>code]:border [&_:not(pre)>code]:border-border [&_:not(pre)>code]:bg-accent [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:text-[0.875em]',
  '[&_kbd]:rounded-sm [&_kbd]:border [&_kbd]:border-border [&_kbd]:bg-accent [&_kbd]:px-1.5 [&_kbd]:py-0.5 [&_kbd]:font-mono [&_kbd]:text-[0.875em] [&_kbd]:font-medium [&_kbd]:whitespace-nowrap',
  '[&_blockquote]:my-2 [&_blockquote]:border-l-[3px] [&_blockquote]:border-border [&_blockquote]:py-1.5 [&_blockquote]:pl-3.5 [&_blockquote]:text-muted-foreground',
  '[&_.agent-markdown-table-scroll]:my-2 [&_.agent-markdown-table-scroll]:overflow-x-auto',
  '[&_table:not(.agent-markdown-table-scroll>table)]:my-2',
  '[&>div:not(:first-child)>p:first-child]:pt-4',
  '[&_table]:w-full [&_table]:border-collapse [&_table]:overflow-hidden [&_table]:rounded-lg [&_table]:bg-secondary',
  '[&_th]:border-b [&_th]:border-border [&_th]:bg-accent [&_th]:px-4 [&_th]:py-2.5 [&_th]:text-left [&_th]:font-semibold',
  '[&_td]:border-b [&_td]:border-border [&_td]:px-4 [&_td]:py-2.5',
)
</script>

<template>
  <div
    ref="streamRoot"
    data-testid="markdown-stream"
    class="max-w-full min-w-0"
  >
    <template v-for="(segment, index) in segments" :key="index">
      <CodeBlock
        v-if="segment.type === 'code'"
        :code="segment.code"
        :lang="segment.lang"
      />
      <ReplyAssetGroup
        v-else-if="segment.type === 'assets'"
        :assets="segment.assets"
      />
      <div v-else :class="proseClass" @click="onProseClick">
        <template
          v-for="(block, blockIndex) in segment.blocks"
          :key="blockIndex"
        >
          <MarkdownTableBlock
            v-if="block.table"
            :html="block.html"
            :prose-class="proseClass"
          />
          <SanitizedHtml v-else class="contents" :html="block.html" />
        </template>
      </div>
    </template>
    <MediaLightbox
      v-if="proseIndex !== -1"
      :all-gallery-items="proseItems"
      :active-index="proseIndex"
      @update:active-index="proseIndex = $event"
    />
  </div>
</template>
