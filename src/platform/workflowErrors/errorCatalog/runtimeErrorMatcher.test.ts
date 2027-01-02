import { describe, expect, it } from 'vitest'

import {
  BUDGET_EXCEEDED_CATALOG_ID,
  BUDGET_EXCEEDED_API_KEY_CATALOG_ID,
  BUDGET_EXCEEDED_DEPLOYMENT_CATALOG_ID,
  BUDGET_EXCEEDED_USER_CATALOG_ID,
  BUDGET_EXCEEDED_WORKSPACE_CATALOG_ID,
  INSUFFICIENT_CREDITS_CATALOG_ID,
  PERSONAL_WALLET_INSUFFICIENT_CREDITS_CATALOG_ID,
  WORKSPACE_INSUFFICIENT_CREDITS_CATALOG_ID,
} from './catalogIds'
import { resolveRuntimeCatalogMatch } from './runtimeErrorMatcher'

describe('resolveRuntimeCatalogMatch partner-node 402', () => {
  it.for([
    {
      case: 'legacy sentence',
      message:
        'Payment Required: Please add credits to your account to use this node.',
      expected: { catalogId: INSUFFICIENT_CREDITS_CATALOG_ID },
    },
    {
      case: 'personal API key sentence',
      message:
        'Payment Required: This API key bills your personal account, which is out of credits.',
      expected: {
        catalogId: PERSONAL_WALLET_INSUFFICIENT_CREDITS_CATALOG_ID,
        params: { credential: 'api_key' },
      },
    },
    {
      case: 'personal session sentence',
      message:
        'Payment Required: This session is set to bill your personal account, which is out of credits.',
      expected: {
        catalogId: PERSONAL_WALLET_INSUFFICIENT_CREDITS_CATALOG_ID,
        params: { credential: 'session' },
      },
    },
    {
      case: 'workspace queue sentence',
      message:
        'Payment Required: Please add credits to your workspace to continue.',
      expected: { catalogId: WORKSPACE_INSUFFICIENT_CREDITS_CATALOG_ID },
    },
    {
      case: 'workspace submit sentence',
      message: 'Insufficient credits to queue workflows',
      expected: { catalogId: WORKSPACE_INSUFFICIENT_CREDITS_CATALOG_ID },
    },
    {
      case: 'workspace budget sentence',
      message: 'Payment Required: a workspace budget has been reached.',
      expected: { catalogId: BUDGET_EXCEEDED_WORKSPACE_CATALOG_ID },
    },
    {
      case: 'Router budget sentence, which names no scope',
      message: 'A workspace budget has been reached.',
      expected: { catalogId: BUDGET_EXCEEDED_CATALOG_ID },
    },
    {
      case: 'member budget sentence',
      message: 'Payment Required: your member budget has been reached.',
      expected: { catalogId: BUDGET_EXCEEDED_USER_CATALOG_ID },
    },
    {
      case: 'API key budget sentence',
      message: "Payment Required: this API key's budget has been reached.",
      expected: { catalogId: BUDGET_EXCEEDED_API_KEY_CATALOG_ID },
    },
    {
      case: 'deployment budget sentence',
      message: "Payment Required: this deployment's budget has been reached.",
      expected: { catalogId: BUDGET_EXCEEDED_DEPLOYMENT_CATALOG_ID },
    },
  ])('catalogs the $case', ({ message, expected }) => {
    expect(
      resolveRuntimeCatalogMatch({
        exceptionType: 'RuntimeError',
        exceptionMessage: message,
      }),
    ).toEqual(expected)
  })

  it.for([
    {
      case: 'personal-account phrase without the 402 prefix',
      message: 'This API key bills your personal account.',
    },
    {
      case: 'team-wallet sentence',
      message:
        'Payment Required: This API key bills the Acme Studio team, which is out of credits.',
    },
    {
      case: 'team-wallet sentence whose team name quotes the personal phrase',
      message:
        'Payment Required: This API key bills the This API key bills your personal account, team, which is out of credits.',
    },
    {
      case: 'reworded personal sentence',
      message:
        'Payment Required: This session bills your personal account, which is out of credits.',
    },
    {
      case: 'lengthened legacy sentence',
      message:
        'Payment Required: Please add credits to your account to use this node. (Node: FluxPro)',
    },
    {
      case: 'lengthened workspace sentence',
      message:
        'Payment Required: Please add credits to your workspace to continue. (Node: FluxPro)',
    },
    {
      case: 'lengthened budget sentence',
      message:
        'Payment Required: your member budget has been reached. (Node: IdeogramV4)',
    },
  ])('does not catalog the $case', ({ message }) => {
    expect(
      resolveRuntimeCatalogMatch({
        exceptionType: 'RuntimeError',
        exceptionMessage: message,
      }),
    ).toBeUndefined()
  })
})

describe('run error identities', () => {
  it.for([
    ['FREE_TIER_EXHAUSTED', '', 'free_tier_exhausted'],
    ['CLOUD_SUBSCRIPTION_REQUIRED', '', 'plan_required'],
    [
      'ValueError',
      'Unexpected numpy array shape `(64, 64, 4)`\n',
      'image_alpha_channel',
    ],
    [
      'ValueError',
      'Unexpected numpy array shape (864, 1536, 4)',
      'image_alpha_channel',
    ],
    [
      'ValueError',
      'Unexpected numpy array shape (864,1536,4)',
      'image_alpha_channel',
    ],
  ])('identifies %s %s', ([exceptionType, exceptionMessage, catalogId]) => {
    expect(
      resolveRuntimeCatalogMatch({ exceptionType, exceptionMessage })
        ?.catalogId,
    ).toBe(catalogId)
  })
  it('does not infer transparency from a three-channel image', () => {
    expect(
      resolveRuntimeCatalogMatch({
        exceptionType: 'ValueError',
        exceptionMessage: 'Unexpected numpy array shape (864, 1536, 3)',
      })?.catalogId,
    ).not.toBe('image_alpha_channel')
  })
})
