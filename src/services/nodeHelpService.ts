import { reportError } from '@comfyorg/telemetry/reportError'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { extractCustomNodeName } from '@/platform/customNodes/manager/utils/packUtils'
import { api } from '@/scripts/api'
import { NodeSourceType } from '@/types/nodeSource'

class NodeHelpService {
  async fetchNodeHelp(
    node: ComfyNodeDefImpl,
    locale: string,
  ): Promise<string | undefined> {
    if (node.python_module.split('.')[0] === 'blueprint') {
      return node.description || undefined
    }

    const nodeSource = node.nodeSource

    if (nodeSource.type === NodeSourceType.CustomNodes) {
      return this.fetchCustomNodeHelp(node, locale)
    } else {
      return this.fetchCoreNodeHelp(node, locale)
    }
  }

  private async fetchCustomNodeHelp(
    node: ComfyNodeDefImpl,
    locale: string,
  ): Promise<string | undefined> {
    const customNodeName = extractCustomNodeName(node.python_module)
    if (!customNodeName) {
      console.warn('Invalid custom node module:', node.python_module)
      return undefined
    }

    const localeDoc = await this.tryFetchMarkdown(
      `/extensions/${customNodeName}/docs/${node.name}/${locale}.md`,
    )
    if (localeDoc.status === 'found') return localeDoc.text

    const fallbackDoc = await this.tryFetchMarkdown(
      `/extensions/${customNodeName}/docs/${node.name}.md`,
    )
    return helpText(fallbackDoc.status === 'absent' ? localeDoc : fallbackDoc)
  }

  private async fetchCoreNodeHelp(
    node: ComfyNodeDefImpl,
    locale: string,
  ): Promise<string | undefined> {
    return helpText(
      await this.tryFetchMarkdown(`/docs/${node.name}/${locale}.md`),
    )
  }

  /**
   * Fetch a markdown file, treating empty files and HTML/SPA fallbacks as absent.
   */
  private async tryFetchMarkdown(path: string): Promise<MarkdownFetch> {
    try {
      const res = await fetch(api.fileURL(path))
      if (res.status === 404) return { status: 'absent' }
      if (!res.ok) {
        return markdownFailure(
          path,
          new Error(
            `Failed to fetch node help (${res.status} ${res.statusText}) at ${path}`,
          ),
        )
      }
      const contentType = res.headers.get('content-type') ?? ''
      const text = await res.text()
      if (!text || contentType.includes('text/html'))
        return { status: 'absent' }
      return { status: 'found', text }
    } catch (error) {
      return markdownFailure(path, error)
    }
  }
}

type MarkdownFetch =
  | { status: 'found'; text: string }
  | { status: 'absent' }
  | { status: 'failed'; error: unknown }

function markdownFailure(path: string, error: unknown): MarkdownFetch {
  reportError(error, {
    errorType: 'node_help_fetch_failure',
    surface: 'graph',
    context: { path },
  })
  return { status: 'failed', error }
}

function helpText(doc: MarkdownFetch): string | undefined {
  if (doc.status === 'failed') throw doc.error
  return doc.status === 'found' ? doc.text : undefined
}

// Export singleton instance
export const nodeHelpService = new NodeHelpService()
