import { describe, expect, it } from 'vitest'
import { resolveModelCatalog, resolveWorkspaceDirectory } from '../src/compat.ts'

describe('host API compatibility across DSH 0.2.x and 0.4.x', () => {
  it('reads Workspace.path when the host has no environments (0.2.x)', () => {
    expect(resolveWorkspaceDirectory({ id: 'ws', path: '/project/old' }, undefined)).toBe('/project/old')
  })

  it('reads the default environment main directory when the host has environments (0.4.x)', () => {
    const environments = { mainDirectory: (id: string) => (id === 'env-new' ? '/project/new' : '/elsewhere') }
    expect(resolveWorkspaceDirectory({ id: 'ws', defaultEnvironmentId: 'env-new' }, environments)).toBe('/project/new')
  })

  it('prefers the environment when a workspace carries both shapes', () => {
    const environments = { mainDirectory: () => '/project/new' }
    expect(resolveWorkspaceDirectory({ id: 'ws', defaultEnvironmentId: 'env-new', path: '/project/old' }, environments)).toBe('/project/new')
  })

  it('refuses a workspace with neither an environment nor a path', () => {
    expect(() => resolveWorkspaceDirectory({ id: 'ws' }, undefined)).toThrow('neither an environment nor a path')
  })

  it('reads the model catalog from sessionController.modelCatalog on 0.2.x', async () => {
    let legacyCalls = 0
    let controllerCalls = 0
    const legacy = {
      modelCatalog: async () => {
        legacyCalls += 1
        return { default: { provider: 'legacy' }, groups: [] }
      },
    }
    const modelController = {
      catalog: async () => {
        controllerCalls += 1
        return { default: { provider: 'modelController' }, groups: [] }
      },
    }
    await expect(resolveModelCatalog(legacy, modelController)).resolves.toEqual({ default: { provider: 'legacy' }, groups: [] })
    expect(legacyCalls).toBe(1)
    expect(controllerCalls).toBe(0)
  })

  it('reads the model catalog from modelController.catalog on 0.4.x', async () => {
    const catalog = { default: { provider: 'modelController' }, groups: [] }
    const modelController = { catalog: async () => catalog }
    await expect(resolveModelCatalog({}, modelController)).resolves.toBe(catalog)
  })

  it('resolves to null when the host has neither catalog source', async () => {
    await expect(resolveModelCatalog({}, undefined)).resolves.toBeNull()
  })
})
