import { expect } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { NodeTemplatesManageDialog } from '@e2e/fixtures/components/NodeTemplatesManageDialog'
import { DefaultGraphNewMenuPositions } from '@e2e/fixtures/constants/defaultGraphPositions'
import type { UserDataHelper } from '@e2e/fixtures/helpers/UserDataHelper'

const TEMPLATES_FILE = 'comfy.templates.json'

export class NodeTemplatesHelper {
  public readonly manageDialog: NodeTemplatesManageDialog

  constructor(
    private readonly comfyPage: ComfyPage,
    private readonly userData: UserDataHelper
  ) {
    this.manageDialog = new NodeTemplatesManageDialog(comfyPage.page)
  }

  /**
   * Delete the per-user template store server-side.
   */
  async reset(): Promise<void> {
    await this.userData.delete(TEMPLATES_FILE)
  }

  async store(templates: { name: string; items: unknown }[]) {
    await this.userData.write(
      TEMPLATES_FILE,
      JSON.stringify(
        templates.map(({ name, items }) => ({
          name,
          data: JSON.stringify(items)
        }))
      )
    )
  }

  /**
   * Title of the node linked into each connected input of the node titled `title`.
   */
  linkedInputOrigins(title: string): Promise<Record<string, string>> {
    return this.comfyPage.page.evaluate((title) => {
      const graph = window.app!.graph
      const matches = graph.nodes.filter((n) => n.title === title)
      if (matches.length !== 1) throw new Error(`Need one node "${title}"`)
      const [node] = matches
      return Object.fromEntries(
        node.inputs.flatMap((input) => {
          const link = input.link == null ? null : graph.links.get(input.link)
          const origin = link && graph.getNodeById(link.origin_id)
          return origin ? [[input.name, origin.title]] : []
        })
      )
    }, title)
  }

  private async openCanvasMenu(): Promise<void> {
    await this.comfyPage.canvasOps.mouseClickAt(
      DefaultGraphNewMenuPositions.emptyCanvasClick,
      { button: 'right' }
    )
  }

  private async openTemplateSubmenu(): Promise<void> {
    await this.openCanvasMenu()
    await this.comfyPage.contextMenu.clickLitegraphMenuItem('Node Templates')
  }

  async saveKSamplerAsTemplate(name: string): Promise<void> {
    const ksampler = (
      await this.comfyPage.nodeOps.getNodeRefsByType('KSampler')
    )[0]
    await ksampler.click('title')
    await this.saveSelectionAsTemplate(name)
  }

  async saveSelectionAsTemplate(name: string): Promise<void> {
    await this.openCanvasMenu()
    await this.comfyPage.contextMenu.clickLitegraphMenuItem(
      'Save Selected as Template'
    )
    const storeResponse = this.comfyPage.page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().includes(`/api/userdata/${TEMPLATES_FILE}`)
    )
    await this.comfyPage.nodeOps.fillPromptDialog(name)
    const response = await storeResponse
    expect(response.ok()).toBe(true)
  }

  async insertTemplate(name: string): Promise<void> {
    await this.openTemplateSubmenu()
    await this.comfyPage.contextMenu.clickLitegraphMenuItem(name)
    await this.comfyPage.contextMenu.waitForHidden()
  }

  async openManageDialog(): Promise<void> {
    await this.openTemplateSubmenu()
    await this.comfyPage.contextMenu.clickLitegraphMenuItem('Manage')
    await this.manageDialog.waitForVisible()
  }
}
