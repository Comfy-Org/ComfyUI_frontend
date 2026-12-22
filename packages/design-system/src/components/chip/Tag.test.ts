import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import type { ComponentProps } from 'vue-component-type-helpers'

import Tag from './Tag.vue'

function renderTag(
  props: ComponentProps<typeof Tag>,
  options?: { slots?: Record<string, string> },
) {
  return render(Tag, {
    props,
    ...options,
  })
}

describe('Tag', () => {
  it('renders label text', () => {
    renderTag({ label: 'JavaScript' })
    expect(screen.getByText('JavaScript')).toBeInTheDocument()
  })

  it('requires a remove label only when removable', () => {
    type Props = InstanceType<typeof Tag>['$props']

    expectTypeOf<{ label: string }>().toExtend<Props>()
    expectTypeOf<{ label: string; removeLabel: string }>().toExtend<Props>()
    expectTypeOf<{
      label: string
      removable: true
      removeLabel: string
    }>().toExtend<Props>()
    expectTypeOf<{ label: string; removable: true }>().not.toExtend<Props>()
  })

  it.for([
    { name: 'by default', props: { label: 'Test' } },
    {
      name: 'when only removeLabel is set',
      props: { label: 'Test', removeLabel: 'Remove' },
    },
  ])('does not show a remove button $name', ({ props }) => {
    renderTag(props)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows a remove button named by removeLabel when removable', () => {
    renderTag({ label: 'Test', removable: true, removeLabel: 'Remove' })
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
  })

  it('gives interactive tags button semantics and keyboard focus', () => {
    renderTag({ label: 'Open workflow', interactive: true })

    expect(
      screen.getByRole('button', { name: 'Open workflow' }),
    ).toHaveAttribute('tabindex', '0')
  })

  it('emits remove event when remove button is clicked', async () => {
    const user = userEvent.setup()
    const onRemove = vi.fn()
    renderTag({
      label: 'Test',
      removable: true,
      removeLabel: 'Remove',
      onRemove,
    })

    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onRemove).toHaveBeenCalledOnce()
  })

  it.for(['{Enter}', ' '])(
    'removes an interactive tag with the remove button using %s',
    async (key) => {
      const user = userEvent.setup()
      const onClick = vi.fn()
      const onRemove = vi.fn()
      render(Tag, {
        props: {
          label: 'Test',
          interactive: true,
          removable: true,
          removeLabel: 'Remove',
          onRemove,
        },
        attrs: { role: 'button', tabindex: 0, onClick },
      })
      const removeButton = screen.getByRole('button', { name: 'Remove' })

      removeButton.focus()
      await user.keyboard(key)

      expect(onRemove).toHaveBeenCalledOnce()
      expect(onClick).not.toHaveBeenCalled()
    },
  )

  it('renders icon slot content', () => {
    renderTag(
      { label: 'LoRA' },
      {
        slots: {
          icon: '<i data-testid="tag-icon" class="icon-[lucide--folder]" />',
        },
      },
    )
    expect(screen.getByTestId('tag-icon')).toBeInTheDocument()
  })

  describe('icon only', () => {
    const icon = '<i data-testid="tag-icon" class="icon-[lucide--plug]" />'

    it('cannot be removable', () => {
      type Props = InstanceType<typeof Tag>['$props']

      expectTypeOf<{ label: string; iconOnly: true }>().toExtend<Props>()
      expectTypeOf<{
        label: string
        iconOnly: true
        removable: true
        removeLabel: string
      }>().not.toExtend<Props>()
    })

    it('shows only the icon, named by its label', () => {
      renderTag({ label: 'Claude Code', iconOnly: true }, { slots: { icon } })

      const tag = screen.getByRole('img', { name: 'Claude Code' })
      expect(tag).toContainElement(screen.getByTestId('tag-icon'))
      expect(tag).not.toHaveTextContent('Claude Code')
    })

    it('shows its name in a tooltip on hover', async () => {
      const user = userEvent.setup()
      renderTag({ label: 'Claude Code', iconOnly: true }, { slots: { icon } })

      await user.hover(screen.getByRole('img', { name: 'Claude Code' }))

      expect(await screen.findByTestId('tooltip-text')).toHaveTextContent(
        'Claude Code',
      )
    })

    it('keeps button semantics when interactive', () => {
      renderTag(
        { label: 'Claude Code', iconOnly: true, interactive: true },
        { slots: { icon } },
      )

      expect(
        screen.getByRole('button', { name: 'Claude Code' }),
      ).toHaveAttribute('tabindex', '0')
    })
  })

  it('keeps attributes on the tag itself', () => {
    render(Tag, {
      props: { label: 'LoRA' },
      attrs: { 'data-testid': 'lora-tag', role: 'listitem' },
    })

    expect(screen.getByTestId('lora-tag')).toHaveTextContent('LoRA')
    expect(screen.getByRole('listitem')).toBe(screen.getByTestId('lora-tag'))
  })
})
