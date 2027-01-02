import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import type { ComponentProps } from 'vue-component-type-helpers'

import { i18n } from '@/i18n'

import ComposerAddMenu from './ComposerAddMenu.vue'

function mountAddMenu(
  props: Partial<ComponentProps<typeof ComposerAddMenu>> = {},
) {
  return render(ComposerAddMenu, {
    props: {
      canAttach: true,
      canOpenAssets: true,
      workflows: [{ id: 'wf-1', name: 'Portrait workflow' }],
      workflowSelecting: false,
      selectWorkflow: async () => true,
      skillsEnabled: true,
      skills: [],
      ...props,
    },
    global: { plugins: [i18n] },
  })
}

describe('ComposerAddMenu', () => {
  it('uses a pointer cursor on enabled add-to-prompt menu items and submenu triggers', async () => {
    mountAddMenu()
    await userEvent.click(screen.getByRole('button', { name: 'Add to prompt' }))

    const addFromAssets = await screen.findByRole('menuitem', {
      name: 'Drag in asset from asset panel',
    })
    const nodes = screen.getByRole('menuitem', { name: 'Nodes' })
    const workflows = screen.getByRole('menuitem', { name: 'Workflows' })
    const skills = screen.getByRole('menuitem', { name: 'Skills' })
    const attachFiles = screen.getByRole('menuitem', {
      name: 'Upload images or files',
    })

    expect(addFromAssets).toHaveClass('cursor-pointer')
    expect(addFromAssets).not.toHaveClass('cursor-default')
    expect(nodes).toHaveClass('cursor-pointer')
    expect(nodes).not.toHaveClass('cursor-default')
    expect(workflows).toHaveClass('cursor-pointer')
    expect(workflows).not.toHaveClass('cursor-default')
    expect(skills).toHaveClass('cursor-pointer')
    expect(skills).not.toHaveClass('cursor-default')
    expect(attachFiles).toHaveClass('cursor-pointer')
    expect(attachFiles).not.toHaveClass('cursor-default')
  })

  it('uses a pointer cursor on enabled Workflows submenu items', async () => {
    mountAddMenu()
    await userEvent.click(screen.getByRole('button', { name: 'Add to prompt' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Workflows' }),
    )

    const back = await screen.findByRole('menuitem', { name: 'Back' })
    const workflow = screen.getByRole('menuitem', { name: 'Portrait workflow' })

    expect(back).toHaveClass('cursor-pointer')
    expect(back).not.toHaveClass('cursor-default')
    expect(workflow).toHaveClass('cursor-pointer')
    expect(workflow).not.toHaveClass('cursor-default')
  })

  it('keeps the default cursor on the Nodes item when node references are disabled', async () => {
    mountAddMenu({ nodeReferenceDisabledReason: 'Select a workflow first' })
    await userEvent.click(screen.getByRole('button', { name: 'Add to prompt' }))

    const nodes = await screen.findByRole('menuitem', { name: 'Nodes' })

    expect(nodes).toHaveAttribute('aria-disabled', 'true')
    expect(nodes).toHaveClass('cursor-default')
    expect(nodes).not.toHaveClass('cursor-pointer')
  })

  it('keeps the default cursor on workflow items while a workflow is being selected', async () => {
    mountAddMenu({ workflowSelecting: true })
    await userEvent.click(screen.getByRole('button', { name: 'Add to prompt' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Workflows' }),
    )

    const back = await screen.findByRole('menuitem', { name: 'Back' })
    const workflow = screen.getByRole('menuitem', { name: 'Portrait workflow' })

    expect(back).toHaveClass('cursor-pointer')
    expect(back).not.toHaveClass('cursor-default')
    expect(workflow).toHaveAttribute('aria-disabled', 'true')
    expect(workflow).toHaveClass('cursor-default')
    expect(workflow).not.toHaveClass('cursor-pointer')
  })
})
