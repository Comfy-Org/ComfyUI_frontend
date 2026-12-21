import { shuffle } from 'es-toolkit'
import { z } from 'zod'

import type {
  OnboardingSurvey,
  OnboardingSurveyField,
  OnboardingSurveyFieldCondition,
} from '@/platform/remoteConfig/types'

export type SurveyValues = Record<string, string | string[] | undefined>

export const OTHER_TEXT_MAX_LENGTH = 200

export const hasNonEmptyValue = (
  current: string | string[] | undefined,
): boolean => {
  if (current === undefined || current === '') return false
  if (Array.isArray(current)) return current.length > 0
  return true
}

export const isOtherValue = (current: string | string[] | undefined): boolean =>
  Array.isArray(current) ? current.includes('other') : current === 'other'

const conditionMatches = (
  condition: OnboardingSurveyFieldCondition | undefined,
  values: SurveyValues,
): boolean => {
  if (!condition) return true
  const current = values[condition.field]
  if (!hasNonEmptyValue(current)) return false
  const expected = condition.equals
  if (expected === undefined) return true
  const expectedSet = Array.isArray(expected) ? expected : [expected]
  if (Array.isArray(current)) {
    return current.some((v) => expectedSet.includes(v))
  }
  return typeof current === 'string' && expectedSet.includes(current)
}

export const visibleFields = (
  survey: OnboardingSurvey,
  values: SurveyValues,
): OnboardingSurveyField[] =>
  survey.fields.filter((field) => conditionMatches(field.showWhen, values))

const PIN_LAST_VALUES = new Set(['other', 'not_sure'])

const randomizeOptions = (field: OnboardingSurveyField) => {
  if (!field.randomize || !field.options) return field
  const pinned = field.options.filter((opt) => PIN_LAST_VALUES.has(opt.value))
  const rest = field.options.filter((opt) => !PIN_LAST_VALUES.has(opt.value))
  return {
    ...field,
    options: [...shuffle(rest), ...pinned],
  }
}

export const prepareSurvey = (survey: OnboardingSurvey): OnboardingSurvey => ({
  ...survey,
  fields: survey.fields.map(randomizeOptions),
})

type Translator = (key: string, named?: Record<string, unknown>) => string

const identityTranslator: Translator = (key) => key

const fieldSchema = (field: OnboardingSurveyField, t: Translator) => {
  if (field.type === 'multi') {
    const arr = z.array(z.string())
    return field.required
      ? arr.min(1, {
          message: t('cloudOnboarding.survey.errors.selectAtLeastOne'),
        })
      : arr.optional()
  }
  if (field.required) {
    return z.string().min(1, {
      message: t('cloudOnboarding.survey.errors.chooseAnOption'),
    })
  }
  return z.string().optional()
}

export const buildZodSchema = (
  survey: OnboardingSurvey,
  values: SurveyValues,
  t: Translator = identityTranslator,
) => {
  const shape: Record<string, z.ZodTypeAny> = {}
  for (const field of survey.fields) {
    if (!conditionMatches(field.showWhen, values)) continue
    shape[field.id] = fieldSchema(field, t)
    if (
      field.allowOther &&
      field.otherFieldId &&
      isOtherValue(values[field.id])
    ) {
      shape[field.otherFieldId] = z
        .string()
        .trim()
        .min(1, {
          message: t('cloudOnboarding.survey.errors.describeAnswer'),
        })
        .max(OTHER_TEXT_MAX_LENGTH, {
          message: t('cloudOnboarding.survey.errors.answerTooLong', {
            max: OTHER_TEXT_MAX_LENGTH,
          }),
        })
    } else if (field.otherFieldId) {
      shape[field.otherFieldId] = z.string().optional()
    }
  }
  return z.object(shape)
}

export const buildInitialValues = (survey: OnboardingSurvey): SurveyValues => {
  const initial: SurveyValues = {}
  for (const field of survey.fields) {
    initial[field.id] = field.type === 'multi' ? [] : ''
    if (field.otherFieldId) initial[field.otherFieldId] = ''
  }
  return initial
}

export const buildSubmissionPayload = (
  survey: OnboardingSurvey,
  values: SurveyValues,
): Record<string, unknown> => {
  const payload: Record<string, unknown> = {}
  for (const field of survey.fields) {
    const visible = conditionMatches(field.showWhen, values)
    if (!visible) {
      payload[field.id] = field.type === 'multi' ? [] : ''
      continue
    }
    const value = values[field.id]
    const otherFieldId = field.otherFieldId
    const otherRaw = otherFieldId ? values[otherFieldId] : undefined
    const otherText =
      field.allowOther &&
      otherFieldId &&
      isOtherValue(value) &&
      typeof otherRaw === 'string'
        ? otherRaw.trim()
        : undefined

    if (otherText !== undefined && field.type !== 'multi') {
      payload[field.id] = otherText || 'other'
    } else {
      payload[field.id] = field.type === 'multi' ? (value ?? []) : (value ?? '')
      if (otherText !== undefined && otherFieldId) {
        payload[otherFieldId] = otherText
      }
    }
  }
  return payload
}
