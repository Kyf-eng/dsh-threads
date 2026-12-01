import { constants } from 'node:fs'
import { access, lstat, readdir, realpath, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Git } from './worktree.ts'

export type GitInspection =
  | { state: 'non-git' | 'repository' | 'no-commit' }
  | { state: 'unavailable' | 'unknown'; reason: string }

const codeOf = (error: unknown) => (error as { code?: number | string } | null)?.code
const detailOf = (error: unknown) => {
  const stderr = (error as { stderr?: string } | null)?.stderr?.trim()
  return stderr || (error instanceof Error ? error.message : String(error))
}

async function inspectDirectory(path: string): Promise<string> {
  const folder = await realpath(path)
  if (!(await stat(folder)).isDirectory()) throw new Error(folder)
  await access(folder, constants.R_OK | constants.X_OK)
  return folder
}

/** A failed Git discovery can also mean a stale gitfile or a broken .git directory. */
async function hasGitMarker(folder: string): Promise<boolean> {
  for (let current = folder; ; current = dirname(current)) {
    await access(current, constants.X_OK)
    try {
      const marker = join(current, '.git')
      const info = await lstat(marker)
      // A completely empty ancestor marker cannot manage this directory. A marker
      // at the target still prevents init from writing into existing metadata.
      if (current === folder || !info.isDirectory() || (await readdir(marker)).length > 0) return true
    } catch (error) {
      if (codeOf(error) !== 'ENOENT') throw error
    }
    if (current === dirname(current)) return false
  }
}

export async function inspectProjectGit(git: Git, path: string): Promise<GitInspection> {
  try {
    const folder = await inspectDirectory(path)
    try {
      const inside = (await git(folder, ['rev-parse', '--is-inside-work-tree'])).trim()
      if (inside !== 'true' && inside !== 'false') return { state: 'unknown', reason: inside }
    } catch (error) {
      if (codeOf(error) === 'ENOENT') {
        await inspectDirectory(path) // execFile also reports ENOENT when cwd disappeared.
        return { state: 'unavailable', reason: detailOf(error) }
      }
      if (codeOf(error) === 128 && /^fatal: not a git repository\b/m.test(detailOf(error)) && !await hasGitMarker(folder)) {
        return { state: 'non-git' }
      }
      return { state: 'unknown', reason: detailOf(error) }
    }

    try {
      await git(folder, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
      return { state: 'repository' }
    } catch (error) {
      if (codeOf(error) !== 1) return { state: 'unknown', reason: detailOf(error) }
    }
    const ref = (await git(folder, ['symbolic-ref', '--quiet', 'HEAD'])).trim()
    try {
      await git(folder, ['show-ref', '--verify', '--quiet', ref])
    } catch (error) {
      if (codeOf(error) === 1) return { state: 'no-commit' }
      throw error
    }
    return { state: 'unknown', reason: ref }
  } catch (error) {
    return { state: 'unknown', reason: detailOf(error) }
  }
}
