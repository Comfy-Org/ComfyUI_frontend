import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

export class AgentComposerAddMenu {
  public readonly trigger: Locator
  public readonly addFromAssets: Locator
  public readonly nodes: Locator
  public readonly workflows: Locator
  public readonly skills: Locator
  public readonly attachFiles: Locator
  public readonly back: Locator

  constructor(
    private readonly page: Page,
    agentPanelRoot: Locator,
  ) {
    this.trigger = agentPanelRoot.getByRole('button', {
      name: enMessages.agent.addToPrompt,
    })
    this.addFromAssets = page.getByRole('menuitem', {
      name: enMessages.agent.addFromAssets,
      exact: true,
    })
    this.nodes = page.getByRole('menuitem', {
      name: enMessages.agent.nodes,
      exact: true,
    })
    this.workflows = page.getByRole('menuitem', {
      name: enMessages.agent.workflows,
      exact: true,
    })
    this.skills = page.getByRole('menuitem', {
      name: enMessages.agent.skills,
      exact: true,
    })
    this.attachFiles = page.getByRole('menuitem', {
      name: enMessages.agent.attachFiles,
      exact: true,
    })
    this.back = page.getByRole('menuitem', {
      name: enMessages.g.back,
      exact: true,
    })
  }

  workflowItem(name: string): Locator {
    return this.page.getByRole('menuitem', { name, exact: true })
  }

  unsavedWorkflowItem(name: string): Locator {
    return this.workflowItem(`${name} ${enMessages.agent.unsavedWorkflow}`)
  }

  async open(): Promise<void> {
    await this.trigger.click()
  }

  async openWorkflowsSubmenu(): Promise<void> {
    await this.workflows.click()
  }

  async expectTopLevelPointerCursors(): Promise<void> {
    await expect(this.addFromAssets).toHaveCSS('cursor', 'pointer')
    await expect(this.workflows).toHaveCSS('cursor', 'pointer')
    await expect(this.skills).toHaveCSS('cursor', 'pointer')
    await expect(this.attachFiles).toHaveCSS('cursor', 'pointer')
  }

  async expectEnabledNodesCursor(): Promise<void> {
    await expect(this.nodes).not.toHaveAttribute('aria-disabled', 'true')
    await expect(this.nodes).toHaveCSS('cursor', 'pointer')
  }

  async expectDisabledNodesCursor(): Promise<void> {
    await expect(this.nodes).toHaveAttribute('aria-disabled', 'true')
    await expect(this.nodes).toHaveCSS('cursor', 'default')
  }

  async expectEnabledWorkflowCursors(
    savedName: string,
    unsavedName: string,
  ): Promise<void> {
    await expect(this.back).toHaveCSS('cursor', 'pointer')
    await expect(this.workflowItem(savedName)).toHaveCSS('cursor', 'pointer')
    await expect(this.unsavedWorkflowItem(unsavedName)).toHaveCSS(
      'cursor',
      'pointer',
    )
  }

  async expectSelectingWorkflowCursors(
    savedName: string,
    unsavedName: string,
  ): Promise<void> {
    const saved = this.workflowItem(savedName)
    const unsaved = this.unsavedWorkflowItem(unsavedName)
    await expect(this.back).toHaveCSS('cursor', 'pointer')
    await expect(saved).toHaveAttribute('aria-disabled', 'true')
    await expect(saved).toHaveCSS('cursor', 'default')
    await expect(unsaved).toHaveAttribute('aria-disabled', 'true')
    await expect(unsaved).toHaveCSS('cursor', 'default')
  }
}
