import type { ProjectMemberInput } from '@comfyorg/ingest-types'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'

import { projectRoles } from '@/platform/workspace/api/__fixtures__/projects'
import ProjectMembersField from '@/platform/workspace/projects/ProjectMembersField.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false
})

const candidate = {
  id: 'u-cara',
  name: 'Cara Singh',
  email: 'cara@example.com'
}

const SearchAutocomplete = defineComponent({
  props: { disabled: Boolean },
  emits: ['select'],
  setup(_, { emit, expose }) {
    expose({ focus: () => {} })
    return () =>
      h('button', { onClick: () => emit('select', candidate) }, 'late pick')
  }
})

const SingleSelect = defineComponent({
  props: {
    accessibleLabel: { type: String, default: '' },
    disabled: Boolean
  },
  emits: ['update:model-value'],
  setup(props, { emit }) {
    return () =>
      h(
        'button',
        { onClick: () => emit('update:model-value', projectRoles.admin) },
        `late role ${props.accessibleLabel}`
      )
  }
})

function renderField(disabled: boolean) {
  const members: ProjectMemberInput[] = [
    { user_id: 'u-ben', role: projectRoles.viewer }
  ]
  const result = render(ProjectMembersField, {
    props: {
      modelValue: members,
      candidates: [
        { id: 'u-ben', name: 'Ben Ortiz', email: 'ben@example.com' },
        candidate
      ],
      ownerName: 'Alice C',
      ownerEmail: 'alice@example.com',
      disabled
    },
    global: { plugins: [i18n], stubs: { SearchAutocomplete, SingleSelect } }
  })
  return { ...result, user: userEvent.setup() }
}

describe('ProjectMembersField', () => {
  it('ignores a late pick, role change, and remove while disabled', async () => {
    const { emitted, user } = renderField(true)

    const removeButton = screen.getByRole('button', {
      name: 'projects.members.remove'
    })
    expect(removeButton).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'late pick' }))
    await user.click(
      screen.getByRole('button', { name: 'late role projects.members.roleFor' })
    )
    removeButton.removeAttribute('disabled')
    await user.click(removeButton)

    expect(emitted()['update:modelValue']).toBeUndefined()
  })

  it('applies an invite and a role change when enabled', async () => {
    const { emitted, user } = renderField(false)

    await user.click(screen.getByRole('button', { name: 'late pick' }))
    await user.click(
      screen.getByRole('button', { name: 'projects.members.invite' })
    )
    await user.click(
      screen.getAllByRole('button', {
        name: 'late role projects.members.roleFor'
      })[0]
    )

    expect(emitted()['update:modelValue']).toHaveLength(2)
    expect(emitted()['update:modelValue']?.[0]).toEqual([
      [
        { user_id: 'u-ben', role: projectRoles.viewer },
        { user_id: 'u-cara', role: projectRoles.editor }
      ]
    ])
  })
})
