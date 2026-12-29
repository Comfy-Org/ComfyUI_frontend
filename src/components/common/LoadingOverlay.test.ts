import ButtonGroup from '@comfyorg/design-system/button-group/ButtonGroup'
import Button from '@comfyorg/design-system/button/Button'
import Card from '@comfyorg/design-system/card/Card'
import CardFooter from '@comfyorg/design-system/card/CardFooter'
import CardHeader from '@comfyorg/design-system/card/CardHeader'
import ContentDivider from '@comfyorg/design-system/common/ContentDivider'
import LoadingOverlay from '@comfyorg/design-system/common/LoadingOverlay'
import NoResultsPlaceholder from '@comfyorg/design-system/common/NoResultsPlaceholder'
import CardBottom from '@comfyorg/design-system/content-card/CardBottom'
import CardContainer from '@comfyorg/design-system/content-card/CardContainer'
import CardTop from '@comfyorg/design-system/content-card/CardTop'
import ComfyLogo from '@comfyorg/design-system/icon/ComfyLogo'
import PuzzleIcon from '@comfyorg/design-system/icon/PuzzleIcon'
import VerifiedIcon from '@comfyorg/design-system/icon/VerifiedIcon'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { expect, it } from 'vitest'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'

import Loader from '@/components/loader/Loader.vue'

it('shows loading feedback during a card action and restores its empty-state action when complete', async () => {
  const loading = ref(false)
  render(
    {
      components: {
        Card,
        CardHeader,
        CardFooter,
        CardContainer,
        CardTop,
        CardBottom,
        ButtonGroup,
        Button,
        ComfyLogo,
        PuzzleIcon,
        VerifiedIcon,
        Loader,
        ContentDivider,
        LoadingOverlay,
        NoResultsPlaceholder,
      },
      setup: () => ({ loading }),
      template: `
      <Card>
        <CardHeader><ComfyLogo aria-hidden="true" /><h2>Library</h2></CardHeader>
        <CardContainer>
          <template #top><CardTop>
            <LoadingOverlay :loading="loading" loading-message="Fetching items">
              <Loader />
            </LoadingOverlay>
            <template #top-right><VerifiedIcon aria-hidden="true" /></template>
          </CardTop></template>
          <template #bottom><CardBottom>
            <NoResultsPlaceholder v-if="!loading" message="No items" button-label="Refresh" @action="loading = true" />
          </CardBottom></template>
        </CardContainer>
        <ContentDivider />
        <CardFooter><ButtonGroup aria-label="Library actions">
          <Button :disabled="!loading" @click="loading = false"><PuzzleIcon aria-hidden="true" />Cancel</Button>
        </ButtonGroup></CardFooter>
      </Card>
    `,
    },
    {
      global: {
        plugins: [
          createI18n({
            legacy: false,
            locale: 'en',
            messages: { en: { g: { loading: 'Loading' } } },
          }),
        ],
      },
    },
  )
  expect(screen.getByRole('heading', { name: 'Library' })).toBeVisible()
  expect(screen.queryByTestId('loading-overlay')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(screen.getByTestId('loading-overlay')).toHaveTextContent(
    'Fetching items',
  )
  expect(screen.getByRole('status')).toHaveTextContent('Loading')
  expect(
    screen.queryByRole('button', { name: 'Refresh' }),
  ).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await waitFor(() =>
    expect(screen.queryByTestId('loading-overlay')).not.toBeInTheDocument(),
  )
  expect(screen.getByRole('button', { name: 'Refresh' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
})
