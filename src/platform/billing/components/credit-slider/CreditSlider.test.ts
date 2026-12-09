import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import CreditSlider from './CreditSlider.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      subscription: {
        usdPerMonth: 'USD / mo',
        billedYearly: '{total} Billed yearly',
        billedMonthly: 'Billed monthly',
        creditSliderSave: 'Save {percent}% ({amount})'
      }
    }
  }
})

function renderSlider(props: Record<string, unknown> = {}) {
  return render(CreditSlider, { props, global: { plugins: [i18n] } })
}

async function flush() {
  await nextTick()
  await nextTick()
}

describe('CreditSlider', () => {
  it('defaults to the $700 stop (index 2) when no value is bound', async () => {
    renderSlider()
    await flush()

    const thumb = screen.getByRole('slider')
    expect(thumb).toHaveAttribute('aria-valuemin', '0')
    expect(thumb).toHaveAttribute('aria-valuemax', '4')
    expect(thumb).toHaveAttribute('aria-valuenow', '2')
  })

  it('snaps to the next fixed stop on ArrowRight (never a value in between)', async () => {
    const user = userEvent.setup()
    const onUpdate = vi.fn<(usd: number) => void>()

    renderSlider({ modelValue: 700, 'onUpdate:modelValue': onUpdate })
    await flush()

    screen.getByRole('slider').focus()
    await user.keyboard('{ArrowRight}')

    expect(onUpdate).toHaveBeenCalledWith(1400)
  })

  it('snaps to the previous fixed stop on ArrowLeft', async () => {
    const user = userEvent.setup()
    const onUpdate = vi.fn<(usd: number) => void>()

    renderSlider({ modelValue: 700, 'onUpdate:modelValue': onUpdate })
    await flush()

    screen.getByRole('slider').focus()
    await user.keyboard('{ArrowLeft}')

    expect(onUpdate).toHaveBeenCalledWith(400)
  })

  it('emits change with the full {index, usd, credits} payload', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    renderSlider({ modelValue: 700, onChange })
    await flush()

    screen.getByRole('slider').focus()
    await user.keyboard('{ArrowRight}')

    expect(onChange).toHaveBeenCalledWith({
      index: 3,
      usd: 1400,
      credits: 347_095
    })
  })

  it('emits nothing when disabled (keyboard interaction suppressed)', async () => {
    const user = userEvent.setup()
    const onUpdate = vi.fn<(usd: number) => void>()
    const onChange = vi.fn()

    renderSlider({
      modelValue: 700,
      disabled: true,
      'onUpdate:modelValue': onUpdate,
      onChange
    })
    await flush()

    screen.getByRole('slider').focus()
    await user.keyboard('{ArrowRight}')

    expect(onUpdate).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('shows the discounted price, struck original, save badge and yearly total (DES-197)', async () => {
    renderSlider() // default $700 stop → 10% yearly discount
    await flush()

    expect(screen.getByTestId('credit-slider-price')).toHaveTextContent('$630')
    expect(
      screen.getByTestId('credit-slider-original-price')
    ).toHaveTextContent('$700')
    expect(screen.getByTestId('credit-slider-save')).toHaveTextContent(
      'Save 10% ($70)'
    )
    expect(screen.getByTestId('credit-slider-billed-yearly')).toHaveTextContent(
      '$7,560'
    )
  })

  it('shows the new stop price as soon as the stop changes', async () => {
    const { rerender } = renderSlider({ modelValue: 700 })
    await flush()

    await rerender({ modelValue: 1400 })
    await flush()

    expect(screen.getByTestId('credit-slider-price')).toHaveTextContent(
      '$1,190'
    )
    expect(
      screen.getByTestId('credit-slider-original-price')
    ).toHaveTextContent('$1,400')
  })

  it('bills the yearly total the server charges, not 12x the monthly price', async () => {
    renderSlider({
      modelValue: 700,
      stops: [
        {
          id: 'team_700',
          usd: 700,
          credits: 147_700,
          discountPercentYearly: 10,
          periodChargeUsd: { monthly: 665, yearly: 7560.01 }
        }
      ]
    })
    await flush()

    expect(screen.getByTestId('credit-slider-price')).toHaveTextContent('$630')
    expect(screen.getByTestId('credit-slider-billed-yearly')).toHaveTextContent(
      /^\$7,560\.01 Billed yearly$/
    )
  })

  it('halves the discount and reads "billed monthly" when cycle=monthly (PRD)', async () => {
    renderSlider({ cycle: 'monthly' }) // default $700 stop → 10% yearly → 5% monthly
    await flush()

    expect(screen.getByTestId('credit-slider-price')).toHaveTextContent('$665')
    expect(
      screen.getByTestId('credit-slider-original-price')
    ).toHaveTextContent('$700')
    expect(screen.getByTestId('credit-slider-save')).toHaveTextContent(
      'Save 5% ($35)'
    )
    expect(screen.getByTestId('credit-slider-billed-yearly')).toHaveTextContent(
      'Billed monthly'
    )
  })

  it.for([
    ['monthly', '$390'],
    ['yearly', '$378']
  ] as const)(
    'shows the served %s price, not the rounded discount applied to the list price',
    async ([cycle, price]) => {
      renderSlider({
        modelValue: 400,
        cycle,
        stops: [
          {
            id: 'team_400',
            usd: 400,
            credits: 84_400,
            discountPercentYearly: 6,
            priceUsd: { monthly: 390, yearly: 378 },
            periodChargeUsd: { monthly: 390, yearly: 4536 }
          }
        ]
      })
      await flush()

      expect(screen.getByTestId('credit-slider-price')).toHaveTextContent(price)
    }
  )

  it('applies the fractional monthly discount at $400 (2.5%)', async () => {
    renderSlider({ modelValue: 400, cycle: 'monthly' })
    await flush()

    expect(screen.getByTestId('credit-slider-price')).toHaveTextContent('$390')
    expect(screen.getByTestId('credit-slider-save')).toHaveTextContent(
      'Save 2.5% ($10)'
    )
  })

  it('hides the discount UI at the 0% stop ($200)', async () => {
    renderSlider({ modelValue: 200 })
    await flush()

    expect(screen.getByTestId('credit-slider-price')).toHaveTextContent('$200')
    expect(
      screen.queryByTestId('credit-slider-original-price')
    ).not.toBeInTheDocument()
    expect(screen.queryByTestId('credit-slider-save')).not.toBeInTheDocument()
  })

  it('labels each fixed credit stop with its dollar value', async () => {
    renderSlider({ modelValue: 700 })
    await flush()

    const stops = within(screen.getByTestId('credit-slider-stops'))
    for (const label of ['$220', '$450', '$805', '$1.65K', '$3K']) {
      expect(stops.getByText(label)).toBeInTheDocument()
    }
  })

  it('renders stops + default index supplied via props (BE-sourced override)', async () => {
    const stops = [
      { usd: 50, credits: 10_550, discountPercentYearly: 0 },
      { usd: 100, credits: 21_100, discountPercentYearly: 25 }
    ]
    // No modelValue → the model default ($700) matches no stop, so selectedIndex
    // falls back to defaultStopIndex (here index 1 → $100).
    renderSlider({ stops, defaultStopIndex: 1 })
    await flush()

    const thumb = screen.getByRole('slider')
    expect(thumb).toHaveAttribute('aria-valuemax', '1') // 2 stops → max index 1
    expect(thumb).toHaveAttribute('aria-valuenow', '1') // default index honored

    // index 1 → $100 at 25% yearly → $75 discounted, struck $100, save $25
    expect(screen.getByTestId('credit-slider-price')).toHaveTextContent('$75')
    expect(
      screen.getByTestId('credit-slider-original-price')
    ).toHaveTextContent('$100')
    expect(screen.getByTestId('credit-slider-save')).toHaveTextContent(
      'Save 25% ($25)'
    )

    // Only the prop's labels render — none of the DES-197 defaults.
    const labels = within(screen.getByTestId('credit-slider-stops'))
    expect(labels.getByText('$50')).toBeInTheDocument()
    expect(labels.getByText('$100')).toBeInTheDocument()
    expect(labels.queryByText('$805')).not.toBeInTheDocument()
  })
})
