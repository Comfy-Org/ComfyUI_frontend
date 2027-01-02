import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import ProjectCustomBuildField from '@/platform/workspace/projects/ProjectCustomBuildField.vue'

const Host = defineComponent({
  components: { ProjectCustomBuildField },
  props: { disabled: Boolean },
  setup() {
    return { added: ref(false) }
  },
  template: `<div>
    <ProjectCustomBuildField v-model="added" :own-builds-only="false" :disabled="disabled" />
    <output data-testid="added">{{ added }}</output>
  </div>`,
})

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false,
})

function renderField(props: { disabled?: boolean } = {}) {
  const user = userEvent.setup()
  render(Host, {
    props,
    global: { plugins: [i18n] },
  })
  return user
}

beforeEach(() => {
  vi.mocked(usePlatformFrameStore().isAvailable).mockReturnValue(true)
})

describe('ProjectCustomBuildField', () => {
  it('is a labelled group whose button is described by the hint', () => {
    renderField()

    const group = screen.getByRole('group', {
      name: 'projects.form.customBuild',
    })
    const add = screen.getByRole('button', {
      name: 'projects.form.customBuildAdd',
    })
    expect(group).toContainElement(add)
    expect(add).toHaveAccessibleDescription(
      'projects.form.customBuildCloudHint',
    )
  })

  it('sets and clears the model, moving focus to the replacing button', async () => {
    const user = renderField()

    await user.click(
      screen.getByRole('button', { name: 'projects.form.customBuildAdd' }),
    )
    expect(screen.getByTestId('added')).toHaveTextContent('true')
    expect(
      screen.getByRole('button', {
        name: 'projects.form.customBuildRemoveLabel',
      }),
    ).toHaveFocus()

    await user.click(
      screen.getByRole('button', {
        name: 'projects.form.customBuildRemoveLabel',
      }),
    )
    expect(screen.getByTestId('added')).toHaveTextContent('false')
    expect(
      screen.getByRole('button', { name: 'projects.form.customBuildAdd' }),
    ).toHaveFocus()
  })

  it('is disabled while saving', () => {
    renderField({ disabled: true })

    expect(
      screen.getByRole('button', { name: 'projects.form.customBuildAdd' }),
    ).toBeDisabled()
  })

  it('renders nothing when the frame is unavailable', () => {
    vi.mocked(usePlatformFrameStore().isAvailable).mockReturnValue(false)
    renderField()

    expect(screen.queryByTestId('project-build-field')).not.toBeInTheDocument()
  })
})
