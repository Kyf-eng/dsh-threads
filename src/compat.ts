/**
 * Host APIs that differ between DSH 0.2.x and 0.4.x. The plugin declares both lines in
 * `engines.dsh`; these helpers read whichever form the running host provides. They are pure
 * so tests can cover both shapes without a DSH installation.
 */

/** A workspace as 0.2.x and 0.4.x both describe it: 0.4 has an environment, 0.2 a single path. */
export interface WorkspaceLike {
  id: string
  /** DSH 0.4: the environment whose main directory is the project folder. */
  defaultEnvironmentId?: string
  /** DSH 0.2.x: the workspace's one directory. */
  path?: string
}

export interface WorkspaceEnvironmentsLike {
  mainDirectory(id: string): string
}

/**
 * The folder a workspace belongs to. DSH 0.4 moved it from `Workspace.path` into the default
 * environment (`workspaceRegistry.environments.mainDirectory`); 0.2.x only has `path`.
 */
export function resolveWorkspaceDirectory(workspace: WorkspaceLike, environments: WorkspaceEnvironmentsLike | undefined): string {
  if (environments !== undefined && workspace.defaultEnvironmentId !== undefined) {
    return environments.mainDirectory(workspace.defaultEnvironmentId)
  }
  if (workspace.path !== undefined) return workspace.path
  throw new Error('dsh-threads: workspace has neither an environment nor a path')
}

/**
 * DSH's model catalog for the model menus. 0.2.x keeps it on `sessionController.modelCatalog()`;
 * 0.4 removed that method and serves the same `{ default, groups }` from the settings controller's
 * `modelController.catalog()`.
 */
export function resolveModelCatalog(
  sessionController: { modelCatalog?(): Promise<unknown> },
  modelController: { catalog(): Promise<unknown> } | undefined,
): Promise<unknown> {
  if (typeof sessionController.modelCatalog === 'function') return sessionController.modelCatalog()
  return modelController === undefined ? Promise.resolve(null) : modelController.catalog()
}
