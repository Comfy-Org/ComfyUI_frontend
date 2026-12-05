import { useSettingStore } from '@/platform/settings/settingStore'
import { api } from '@/scripts/api'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import { useNewUserService } from '@/services/useNewUserService'
import { reportError } from '@comfyorg/telemetry/reportError'

describe('useNewUserService', () => {
  let service: ReturnType<typeof useNewUserService>
  let scope: ReturnType<typeof effectScope>

  beforeEach(() => {
    vi.spyOn(api, 'storeSetting').mockResolvedValue(new Response())
    useSettingStore().settingValues = {}

    scope = effectScope()
    scope.run(() => {
      service = useNewUserService()
    })
    service.reset()
    localStorage.clear()
  })

  afterEach(() => scope.stop())

  describe('checkIsNewUser logic', () => {
    it('should identify new user when all conditions are met', async () => {
      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(true)
    })

    it('should identify new user when settings exist but TutorialCompleted is undefined', async () => {
      useSettingStore().settingValues = {
        'Comfy.ColorPalette': 'dark'
      }

      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(true)
    })

    it('should identify existing user when tutorial is completed', async () => {
      useSettingStore().settingValues = {
        'Comfy.TutorialCompleted': true
      }
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = true

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(false)
    })

    it('should identify existing user when workflow exists', async () => {
      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined
      localStorage.setItem('workflow', 'some-workflow')

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(false)
    })

    it('should identify existing user when previous workflow exists', async () => {
      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined
      localStorage.setItem('Comfy.PreviousWorkflow', 'some-previous-workflow')

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(false)
    })

    it('should identify existing user when V1 draft store keys exist', async () => {
      useSettingStore().settingValues = {}

      localStorage.setItem('Comfy.Workflow.Drafts', '{}')

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(false)
    })

    it('should identify existing user when V1 draft order key exists', async () => {
      useSettingStore().settingValues = {}

      localStorage.setItem('Comfy.Workflow.DraftOrder', '[]')

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(false)
    })

    it('should identify existing user when V2 draft index has entries', async () => {
      useSettingStore().settingValues = {}

      localStorage.setItem(
        'Comfy.Workflow.DraftIndex.v2:personal',
        '{"v":2,"updatedAt":1,"order":["abc"],"entries":{"abc":{"path":"workflows/Untitled.json","name":"Untitled","isTemporary":true,"updatedAt":1}}}'
      )

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(false)
    })

    it('should identify existing user when a Cloud team workspace has draft history', async () => {
      localStorage.setItem(
        'Comfy.Workflow.DraftIndex.v2:ws-team-123',
        '{"v":2,"updatedAt":1,"order":["abc"],"entries":{"abc":{"path":"workflows/Untitled.json","name":"Untitled","isTemporary":true,"updatedAt":1}}}'
      )

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(false)
    })

    it('should identify new user when every workspace draft index is empty', async () => {
      localStorage.setItem(
        'Comfy.Workflow.DraftIndex.v2:personal',
        '{"v":2,"updatedAt":1,"order":[],"entries":{}}'
      )
      localStorage.setItem(
        'Comfy.Workflow.DraftIndex.v2:ws-team-123',
        '{"v":2,"updatedAt":1,"order":[],"entries":{}}'
      )

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(true)
    })

    it('should identify new user when V2 draft index exists but is empty', async () => {
      useSettingStore().settingValues = {}

      localStorage.setItem(
        'Comfy.Workflow.DraftIndex.v2:personal',
        '{"v":2,"updatedAt":1,"order":[],"entries":{}}'
      )

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(true)
    })

    it('should identify new user when V2 draft index is malformed', async () => {
      useSettingStore().settingValues = {}
      const corrupt = '{"order":["workflows/client-brief.json", nope]}'

      localStorage.setItem('Comfy.Workflow.DraftIndex.v2:personal', corrupt)

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(true)
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        new Error('Workflow draft index is not valid JSON'),
        {
          surface: 'graph',
          errorType: 'error_parsing_workflow_draft_index',
          level: 'warning',
          context: { length: corrupt.length }
        }
      )
    })

    it('treats a draft index holding valid non-object JSON as empty, not corrupt', async () => {
      useSettingStore().settingValues = {}

      localStorage.setItem('Comfy.Workflow.DraftIndex.v2:personal', 'null')

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(true)
      expect(reportError).not.toHaveBeenCalled()
    })

    it('should identify new user when tutorial is explicitly false', async () => {
      useSettingStore().settingValues = {
        'Comfy.TutorialCompleted': false
      }
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = false

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(true)
    })

    it('should identify existing user when has both settings and tutorial completed', async () => {
      useSettingStore().settingValues = {
        'Comfy.ColorPalette': 'dark',
        'Comfy.TutorialCompleted': true
      }
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = true

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(false)
    })

    it('should identify existing user when only one condition fails', async () => {
      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined
      localStorage.setItem('workflow', 'some-workflow')

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(false)
    })
  })

  describe('registerInitCallback', () => {
    it('should execute callback immediately if new user is already determined', async () => {
      const mockCallback = vi.fn().mockResolvedValue(undefined)

      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined

      await service.initializeIfNewUser()
      expect(service.isNewUser()).toBe(true)

      await service.registerInitCallback(mockCallback)

      expect(mockCallback).toHaveBeenCalledTimes(1)
    })

    it('should queue callbacks when user status is not determined', async () => {
      const mockCallback = vi.fn().mockResolvedValue(undefined)

      await service.registerInitCallback(mockCallback)

      expect(mockCallback).not.toHaveBeenCalled()
      expect(service.isNewUser()).toBeNull()
    })

    it('should handle callback errors gracefully', async () => {
      const mockCallback = vi
        .fn()
        .mockRejectedValue(new Error('Callback error'))

      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined

      await service.initializeIfNewUser()

      await service.registerInitCallback(mockCallback)

      expect(console.error).toHaveBeenCalledWith(
        'New user initialization callback failed:',
        expect.any(Error)
      )
    })
  })

  describe('initializeIfNewUser', () => {
    it('should set installed version for new users', async () => {
      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined

      await service.initializeIfNewUser()

      expect(useSettingStore().set).toHaveBeenCalledWith(
        'Comfy.InstalledVersion',
        '1.24.0'
      )
    })

    it('should not set installed version for existing users', async () => {
      useSettingStore().settingValues = {
        'Comfy.ColorPalette': 'dark'
      }
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = true

      await service.initializeIfNewUser()

      expect(useSettingStore().set).not.toHaveBeenCalled()
    })

    it('records a returning user known only by local drafts as having opened the templates library', async () => {
      localStorage.setItem(
        'Comfy.Workflow.DraftIndex.v2:ws-team-123',
        '{"v":2,"updatedAt":1,"order":["abc"],"entries":{"abc":{"path":"workflows/Untitled.json","name":"Untitled","isTemporary":true,"updatedAt":1}}}'
      )

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(false)
      await vi.waitFor(() =>
        expect(api.storeSetting).toHaveBeenCalledWith(
          'Comfy.Templates.HasOpenedLibrary',
          true
        )
      )
      expect(
        useSettingStore().get('Comfy.TutorialCompleted'),
        'Comfy.TutorialCompleted must stay unset: a deferred new user can have drafts and still needs Getting Started'
      ).toBeFalsy()
      expect(api.storeSetting).not.toHaveBeenCalledWith(
        'Comfy.TutorialCompleted',
        expect.anything()
      )
    })

    it.for([
      ['the tutorial is completed', 'Comfy.TutorialCompleted'],
      ['the library was already opened', 'Comfy.Templates.HasOpenedLibrary']
    ] as const)(
      'writes nothing for a returning user when %s',
      async ([, serverFlag]) => {
        localStorage.setItem('workflow', 'some-workflow')
        useSettingStore().settingValues = { [serverFlag]: true }

        await service.initializeIfNewUser()

        expect(service.isNewUser()).toBe(false)
        expect(api.storeSetting).not.toHaveBeenCalled()
      }
    )

    it('leaves the templates flag unset for a new user', async () => {
      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(true)
      expect(api.storeSetting).not.toHaveBeenCalledWith(
        'Comfy.Templates.HasOpenedLibrary',
        expect.anything()
      )
    })

    it('reports an unconfirmed templates flag write and rolls the local flag back', async () => {
      const failure = new Error('offline')
      vi.mocked(api.storeSetting).mockRejectedValueOnce(failure)
      localStorage.setItem('workflow', 'some-workflow')

      await service.initializeIfNewUser()

      await vi.waitFor(() =>
        expect(reportError).toHaveBeenCalledWith(failure, {
          surface: 'platform',
          errorType: 'failure_writing_templates_opened_library_setting',
          level: 'warning'
        })
      )
      await vi.waitFor(() =>
        expect(
          useSettingStore().get('Comfy.Templates.HasOpenedLibrary'),
          'the server may not hold the flag, so the dialog must still write it on open'
        ).toBe(false)
      )
      expect(api.storeSetting).toHaveBeenCalledTimes(1)
    })

    it('reports a templates flag write the server answers with a 500', async () => {
      vi.mocked(api.storeSetting).mockResolvedValueOnce(
        new Response(null, { status: 500 })
      )
      localStorage.setItem('workflow', 'some-workflow')

      await service.initializeIfNewUser()

      await vi.waitFor(() =>
        expect(reportError).toHaveBeenCalledWith(
          expect.objectContaining({ message: expect.stringContaining('500') }),
          {
            surface: 'platform',
            errorType: 'failure_writing_templates_opened_library_setting',
            level: 'warning'
          }
        )
      )
    })

    it('should execute pending callbacks for new users', async () => {
      const mockCallback1 = vi.fn().mockResolvedValue(undefined)
      const mockCallback2 = vi.fn().mockResolvedValue(undefined)

      await service.registerInitCallback(mockCallback1)
      await service.registerInitCallback(mockCallback2)

      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined

      await service.initializeIfNewUser()

      expect(mockCallback1).toHaveBeenCalledTimes(1)
      expect(mockCallback2).toHaveBeenCalledTimes(1)
    })

    it('should not execute pending callbacks for existing users', async () => {
      const mockCallback = vi.fn().mockResolvedValue(undefined)

      await service.registerInitCallback(mockCallback)

      useSettingStore().settingValues = {
        'Comfy.ColorPalette': 'dark'
      }
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = true

      await service.initializeIfNewUser()

      expect(mockCallback).not.toHaveBeenCalled()
    })

    it('should handle callback errors during initialization', async () => {
      const mockCallback = vi.fn().mockRejectedValue(new Error('Init error'))

      await service.registerInitCallback(mockCallback)

      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined

      await service.initializeIfNewUser()

      expect(console.error).toHaveBeenCalledWith(
        'New user initialization callback failed:',
        expect.any(Error)
      )
    })

    it('should not reinitialize if already determined', async () => {
      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined

      await service.initializeIfNewUser()
      expect(useSettingStore().set).toHaveBeenCalledTimes(1)

      await service.initializeIfNewUser()
      expect(useSettingStore().set).toHaveBeenCalledTimes(1)
    })

    it('should correctly determine new user status', async () => {
      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined

      expect(service.isNewUser()).toBeNull()

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(true)

      expect(useSettingStore().set).toHaveBeenCalledWith(
        'Comfy.InstalledVersion',
        expect.any(String)
      )
    })
  })

  describe('isNewUser', () => {
    it('should return null before determination', () => {
      expect(service.isNewUser()).toBeNull()
    })

    it('should return cached result after determination', async () => {
      useSettingStore().settingValues = {}

      await service.initializeIfNewUser()

      expect(service.isNewUser()).toBe(true)
    })
  })

  describe('edge cases', () => {
    it('should handle multiple callback registrations after initialization', async () => {
      const mockCallback1 = vi.fn().mockResolvedValue(undefined)
      const mockCallback2 = vi.fn().mockResolvedValue(undefined)

      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined

      await service.initializeIfNewUser()

      await service.registerInitCallback(mockCallback1)
      await service.registerInitCallback(mockCallback2)

      expect(mockCallback1).toHaveBeenCalledTimes(1)
      expect(mockCallback2).toHaveBeenCalledTimes(1)
    })
  })

  describe('state sharing between instances', () => {
    it('should share state between multiple service calls', async () => {
      const service1 = useNewUserService()
      const service2 = useNewUserService()

      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined

      await service1.initializeIfNewUser()

      expect(service2.isNewUser()).toBe(true)
      expect(service1.isNewUser()).toBe(service2.isNewUser())
    })

    it('should execute callbacks registered on different service calls', async () => {
      const service1 = useNewUserService()
      const service2 = useNewUserService()

      const mockCallback1 = vi.fn().mockResolvedValue(undefined)
      const mockCallback2 = vi.fn().mockResolvedValue(undefined)

      await service1.registerInitCallback(mockCallback1)
      await service2.registerInitCallback(mockCallback2)

      useSettingStore().settingValues = {}
      useSettingStore().settingValues['Comfy.TutorialCompleted'] = undefined

      await service1.initializeIfNewUser()

      expect(mockCallback1).toHaveBeenCalledTimes(1)
      expect(mockCallback2).toHaveBeenCalledTimes(1)
    })
  })
})
