import type { ProjectMemberInput } from '@comfyorg/ingest-types'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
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

  it.for([
    { others: [], loaded: true, shown: true },
    { others: [], loaded: false, shown: false },
    { others: [candidate], loaded: true, shown: false }
  ])(
    'shows the empty workspace note only when no one else is in the workspace (%#)',
    ({ others, loaded, shown }) => {
      render(ProjectMembersField, {
        props: {
          modelValue: [],
          candidates: others,
          candidatesLoaded: loaded,
          ownerName: 'Alice C',
          ownerEmail: 'alice@example.com'
        },
        global: { plugins: [i18n], stubs: { SearchAutocomplete, SingleSelect } }
      })

      expect(
        screen.queryByText('projects.members.noOtherMembers') !== null
      ).toBe(shown)
    }
  )
})

const people = [
  { id: 'u-ben', name: 'Ben Ortiz', email: 'ben@example.com' },
  { id: 'u-cara', name: 'Cara Singh', email: 'cara@example.com' },
  { id: 'u-dan', name: 'Dan Wu', email: 'dan@example.com' }
]

const Picker = defineComponent({
  emits: ['select'],
  setup(_, { emit, expose, slots }) {
    const input = ref<HTMLInputElement>()
    expose({ focus: () => input.value?.focus() })
    return () =>
      h('div', [
        slots.leading?.(),
        h('input', { ref: input, 'aria-label': 'picker' }),
        ...people.map((person) =>
          h(
            'button',
            { onClick: () => emit('select', person) },
            `pick ${person.name}`
          )
        )
      ])
  }
})

function renderStatefulField(initial: ProjectMemberInput[]) {
  const Harness = defineComponent({
    setup() {
      const members = ref(initial)
      return () =>
        h(ProjectMembersField, {
          modelValue: members.value,
          'onUpdate:modelValue': (next: ProjectMemberInput[]) => {
            members.value = next
          },
          candidates: people,
          ownerName: 'Alice C',
          ownerEmail: 'alice@example.com'
        })
    }
  })
  render(Harness, {
    global: {
      plugins: [i18n],
      stubs: { SearchAutocomplete: Picker, SingleSelect }
    }
  })
  return userEvent.setup()
}

const removeButtons = () =>
  screen.getAllByRole('button', { name: 'projects.members.remove' })

describe('ProjectMembersField focus', () => {
  it('scrolls the invited row into view and returns to the picker while people remain', async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView')
    const user = renderStatefulField([])

    await user.click(screen.getByRole('button', { name: 'pick Ben Ortiz' }))
    await user.click(
      screen.getByRole('button', { name: 'projects.members.invite' })
    )

    const benRow = screen
      .getAllByRole('listitem')
      .find((row) => within(row).queryByText('Ben Ortiz'))
    expect(screen.getByLabelText('picker')).toHaveFocus()
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' })
    expect(scrollIntoView.mock.contexts).toEqual([benRow])
  })

  it('focuses the new row role select when no one is left to invite', async () => {
    const user = renderStatefulField([
      { user_id: 'u-ben', role: projectRoles.viewer },
      { user_id: 'u-cara', role: projectRoles.viewer }
    ])

    await user.click(screen.getByRole('button', { name: 'pick Dan Wu' }))
    await user.click(
      screen.getByRole('button', { name: 'projects.members.invite' })
    )

    expect(
      screen
        .getAllByRole('button', { name: 'late role projects.members.roleFor' })
        .at(-1)
    ).toHaveFocus()
  })

  it('moves keyboard focus to the next remove button, then to the picker', async () => {
    const user = renderStatefulField([
      { user_id: 'u-ben', role: projectRoles.viewer },
      { user_id: 'u-cara', role: projectRoles.viewer }
    ])

    removeButtons()[0].focus()
    await user.keyboard('{Enter}')
    expect(removeButtons()).toHaveLength(1)
    expect(removeButtons()[0]).toHaveFocus()

    await user.keyboard('{Enter}')
    expect(screen.getByLabelText('picker')).toHaveFocus()
  })

  it('leaves focus alone after a pointer remove', async () => {
    const user = renderStatefulField([
      { user_id: 'u-ben', role: projectRoles.viewer },
      { user_id: 'u-cara', role: projectRoles.viewer }
    ])

    await user.click(removeButtons()[0])

    expect(screen.getByLabelText('picker')).not.toHaveFocus()
    expect(removeButtons()[0]).not.toHaveFocus()
  })

  it('moves keyboard focus across staged chips, then to the picker', async () => {
    const user = renderStatefulField([])
    await user.click(screen.getByRole('button', { name: 'pick Ben Ortiz' }))
    await user.click(screen.getByRole('button', { name: 'pick Cara Singh' }))

    removeButtons()[0].focus()
    await user.keyboard('{Enter}')
    expect(removeButtons()).toHaveLength(1)
    expect(removeButtons()[0]).toHaveFocus()

    await user.keyboard('{Enter}')
    expect(screen.getByLabelText('picker')).toHaveFocus()
  })
})
