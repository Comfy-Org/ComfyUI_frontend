import { beforeEach, describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { PRESERVED_QUERY_DEFINITIONS } from '@/platform/navigation/preservedQueryDefinitions'
import {
  clearPreservedQuery,
  getPreservedQueryParam,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { installPreservedQueryTracker } from '@/platform/navigation/preservedQueryTracker'

const registered = new Map(
  PRESERVED_QUERY_DEFINITIONS.map((definition) => [
    definition.namespace,
    definition.keys,
  ]),
)

describe('PRESERVED_QUERY_DEFINITIONS', () => {
  // A namespace a loader hydrates but the router never captures restores an
  // empty stash, so the deep link dies at the sign-in redirect with nothing to
  // show for it.
  it.for([
    [PRESERVED_QUERY_NAMESPACES.ASSETS, 'assets'],
    [PRESERVED_QUERY_NAMESPACES.SETTINGS, 'settings'],
    [PRESERVED_QUERY_NAMESPACES.TOPUP, 'topup'],
    [PRESERVED_QUERY_NAMESPACES.INVITE, 'invite'],
    [PRESERVED_QUERY_NAMESPACES.CREATE_WORKSPACE, 'create_workspace'],
    [PRESERVED_QUERY_NAMESPACES.PRICING, 'pricing'],
    [PRESERVED_QUERY_NAMESPACES.WORKSPACE, 'workspace'],
    [PRESERVED_QUERY_NAMESPACES.PROJECT, 'project'],
    [PRESERVED_QUERY_NAMESPACES.DEPLOYMENT, 'deployment'],
    [PRESERVED_QUERY_NAMESPACES.WORKFLOWS, 'workflows'],
    [PRESERVED_QUERY_NAMESPACES.LOCAL_HANDOFF, 'from_local'],
    [PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID, 'workflowId'],
    [PRESERVED_QUERY_NAMESPACES.AGENT_PROMPT, 'agent_prompt'],
  ])('captures %s so a redirect cannot lose it', ([namespace, key]) => {
    expect(registered.get(namespace)).toContain(key)
  })

  beforeEach(() => {
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID)
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.PROJECT)
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.TEMPLATE)
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.AGENT_PROMPT)
  })

  it('preserves an agent prompt, spaces and punctuation included, through sign-in and onboarding redirects', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: {} }],
    })
    installPreservedQueryTracker(router, PRESERVED_QUERY_DEFINITIONS)

    await router.push({
      path: '/',
      query: { agent_prompt: 'make a cat video, 10s & loop?' },
    })
    await router.push('/login')
    await router.push('/onboarding')

    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.AGENT_PROMPT,
        'agent_prompt',
      ),
    ).toBe('make a cat video, 10s & loop?')
  })

  it('preserves a workflow-id link through sign-in and onboarding redirects', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: {} }],
    })
    installPreservedQueryTracker(router, PRESERVED_QUERY_DEFINITIONS)

    await router.push('/?workflowId=82b98188-0c8f-41d2-9b91-617b9152b809')
    await router.push('/login')
    await router.push('/onboarding')

    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBe('82b98188-0c8f-41d2-9b91-617b9152b809')
  })

  it('preserves an empty project param as invalid through sign-in and onboarding redirects', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: {} }],
    })
    installPreservedQueryTracker(router, PRESERVED_QUERY_DEFINITIONS)

    await router.push(
      '/?project=&workflowId=82b98188-0c8f-41d2-9b91-617b9152b809',
    )
    await router.push('/login')
    await router.push('/onboarding')

    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.PROJECT, 'project'),
    ).toBe(',')
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.PROJECT, 'workflowId'),
    ).toBe('82b98188-0c8f-41d2-9b91-617b9152b809')
  })

  it('preserves template search attribution params through sign-in and onboarding redirects only when template is present', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: {} }],
    })
    installPreservedQueryTracker(router, PRESERVED_QUERY_DEFINITIONS)

    await router.push(
      '/?template=flux_simple&source=default&mode=linear&search_id=search-redirect-1&search_session_id=session-redirect-1&open_source=launcher_search',
    )
    await router.push('/login')
    await router.push('/onboarding')

    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.TEMPLATE, 'template'),
    ).toBe('flux_simple')
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.TEMPLATE, 'source'),
    ).toBe('default')
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.TEMPLATE, 'mode'),
    ).toBe('linear')
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.TEMPLATE, 'search_id'),
    ).toBe('search-redirect-1')
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.TEMPLATE,
        'search_session_id',
      ),
    ).toBe('session-redirect-1')
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.TEMPLATE,
        'open_source',
      ),
    ).toBe('launcher_search')

    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.TEMPLATE)

    await router.push(
      '/?search_id=search-orphan-1&search_session_id=session-orphan-1&open_source=launcher_search',
    )
    await router.push('/login')

    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.TEMPLATE, 'search_id'),
    ).toBeUndefined()
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.TEMPLATE,
        'search_session_id',
      ),
    ).toBeUndefined()
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.TEMPLATE,
        'open_source',
      ),
    ).toBeUndefined()
  })

  it('registers each namespace once', () => {
    expect(registered.size).toBe(PRESERVED_QUERY_DEFINITIONS.length)
  })
})
