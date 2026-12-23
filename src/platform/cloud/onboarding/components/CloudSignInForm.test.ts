import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useAuthStore } from '@/platform/auth/stores/authStore'
import CloudSignInForm from '@/platform/cloud/onboarding/components/CloudSignInForm.vue'

const LOGIN_COPY = enMessages.auth.login

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/cloud/login', component: { template: '<div />' } },
      {
        path: '/cloud/forgot-password',
        name: 'cloud-forgot-password',
        component: { template: '<div />' },
      },
    ],
  })
}

function renderForm(
  authError?: string,
  messages: Record<string, object | string> = {},
  router = makeRouter(),
) {
  return render(CloudSignInForm, {
    props: { authError },
    global: {
      plugins: [
        router,
        createI18n({ legacy: false, locale: 'en', messages: { en: messages } }),
      ],
    },
  })
}

const renderRealForm = () => renderForm(undefined, enMessages)

const emailField = () =>
  screen.getByPlaceholderText(LOGIN_COPY.emailPlaceholder)
const passwordField = () =>
  screen.getByPlaceholderText(LOGIN_COPY.passwordPlaceholder)
const submitButton = () =>
  screen.getByRole('button', { name: LOGIN_COPY.loginButton })

beforeEach(() => {
  vi.useRealTimers()
  Object.assign(useAuthStore(), { loading: false })
})

describe('CloudSignInForm', () => {
  it('renders the auth error inline', () => {
    renderForm('The password you entered is incorrect.')

    expect(
      screen.getByText('The password you entered is incorrect.'),
    ).toBeInTheDocument()
  })

  it('renders nothing when there is no auth error', () => {
    renderForm()

    expect(
      screen.queryByText('The password you entered is incorrect.'),
    ).not.toBeInTheDocument()
  })

  it('keeps the account switch and return path when opening password recovery', async () => {
    const router = makeRouter()
    const query = { switchAccount: 'true', previousFullPath: '%2Fworkspace' }
    await router.push({ path: '/cloud/login', query })
    renderForm(undefined, enMessages, router)

    await userEvent.click(
      screen.getByRole('link', { name: LOGIN_COPY.forgotPassword }),
    )

    expect(router.currentRoute.value).toMatchObject({
      name: 'cloud-forgot-password',
      query,
    })
  })
})

describe('CloudSignInForm password manager support', () => {
  it('marks the email field for autofill with a stable id', () => {
    renderRealForm()

    expect(emailField()).toHaveAttribute('id', 'cloud-sign-in-email')
    expect(emailField()).toHaveAttribute('name', 'email')
    expect(emailField()).toHaveAttribute('autocomplete', 'email')
  })

  it('marks the password field as current-password, not new-password', () => {
    renderRealForm()

    expect(passwordField()).toHaveAttribute('id', 'cloud-sign-in-password')
    expect(passwordField()).toHaveAttribute('autocomplete', 'current-password')
  })

  it('toggles password visibility', async () => {
    const user = userEvent.setup()
    renderRealForm()

    await user.click(
      screen.getByRole('button', { name: enMessages.auth.showPassword }),
    )

    expect(passwordField()).toHaveAttribute('type', 'text')
  })

  it('binds both labels to their inputs', () => {
    renderRealForm()

    expect(screen.getByLabelText(LOGIN_COPY.emailLabel)).toBe(emailField())
    expect(screen.getByLabelText(LOGIN_COPY.passwordLabel)).toBe(
      passwordField(),
    )
  })
})

describe('CloudSignInForm submit gating', () => {
  it('disables submit while pristine', async () => {
    renderRealForm()

    await waitFor(() => {
      expect(submitButton()).toBeDisabled()
    })
  })

  it('disables submit once a field is touched and invalid', async () => {
    const user = userEvent.setup()
    renderRealForm()

    await user.type(emailField(), 'not-an-email')

    await waitFor(() => {
      expect(submitButton()).toBeDisabled()
    })
  })

  it('enables submit once both fields are filled', async () => {
    const user = userEvent.setup()
    renderRealForm()

    await user.type(emailField(), 'user@example.com')
    await user.type(passwordField(), 'Password1!')

    await waitFor(() => {
      expect(submitButton()).toBeEnabled()
    })
  })

  it('surfaces a field error for a malformed email', async () => {
    const user = userEvent.setup()
    renderRealForm()

    await user.type(emailField(), 'not-an-email')
    await user.type(passwordField(), 'Password1!')
    await user.click(submitButton())

    await waitFor(() => {
      expect(
        screen.getByText(enMessages.validation.invalidEmail),
      ).toBeInTheDocument()
    })
  })

  it('does not emit submit for a malformed email, by button or by Enter', async () => {
    const user = userEvent.setup()
    const { emitted } = renderRealForm()

    await user.type(emailField(), 'not-an-email')
    await user.type(passwordField(), 'Password1!')
    await user.click(submitButton())
    await user.type(passwordField(), '{Enter}')

    expect(emitted().submit).toBeUndefined()
  })

  it('submits on Enter from the password field', async () => {
    const user = userEvent.setup()
    const { emitted } = renderRealForm()

    await user.type(emailField(), 'user@example.com')
    await user.type(passwordField(), 'Password1!')
    await waitFor(() => expect(submitButton()).toBeEnabled())
    await user.keyboard('{Enter}')

    await waitFor(() => {
      expect(
        emitted().submit,
        'a handler wired only to the button click would never fire for the Enter key most people submit with',
      ).toBeTruthy()
    })
    expect(emitted().submit[0]).toEqual([
      { email: 'user@example.com', password: 'Password1!' },
    ])
  })
})

describe('CloudSignInForm in-flight state', () => {
  it('disables submit and marks it busy while an auth action runs', () => {
    Object.assign(useAuthStore(), { loading: true })
    renderRealForm()

    expect(submitButton()).toBeDisabled()
    expect(submitButton()).toHaveAttribute('aria-busy', 'true')
  })

  it('does not emit submit while loading', async () => {
    const user = userEvent.setup()
    Object.assign(useAuthStore(), { loading: true })
    const { emitted } = renderRealForm()

    await user.click(submitButton())

    expect(emitted().submit).toBeUndefined()
  })
})
vi.mock(import('firebase/auth'))
