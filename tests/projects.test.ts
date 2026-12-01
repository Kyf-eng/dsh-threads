import { beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apiHandlers } from '../src/api.ts'
import type { ThreadManager } from '../src/manager.ts'
import { roleOf } from '../src/roles.ts'
import { ProjectError, type ProjectHost, Projects } from '../src/projects.ts'
import { memoryStore, type ThreadStore } from '../src/store.ts'
import { type Git, systemGit } from '../src/worktree.ts'

function setup(git?: Git) {
  const store: ThreadStore = memoryStore()
  const created: string[] = []
  const renamed: string[] = []
  const threads = new Set<string>()
  const archived = new Set<string>()
  const restoreFailures = new Set<string>()
  const busy = new Set<string>()
  const applied: string[] = []
  const usage = new Map<string, { uncachedInputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }>()
  const workspaces = new Map([['ws-1', { id: 'ws-1', path: '/code/app', sessions: ['existing'] }]])
  const host: ProjectHost = {
    async createMainSession(workspaceId, title) {
      const id = `session-main-${created.length + 1}`
      created.push(`${workspaceId}:${title}`)
      workspaces.get(workspaceId)?.sessions.push(id)
      return id
    },
    workspace: (id) => {
      const ws = workspaces.get(id)
      return ws === undefined ? undefined : { id: ws.id, path: ws.path }
    },
    workspaceOf: (sessionId) => {
      const ws = [...workspaces.values()].find((candidate) => candidate.sessions.includes(sessionId))
      return ws === undefined ? undefined : { id: ws.id, path: ws.path }
    },
    rename: (sessionId, title) => { renamed.push(`${sessionId}:${title}`) },
    async archiveSession(sessionId) {
      if (busy.has(sessionId)) throw new Error('workspace/session-active')
      archived.add(sessionId)
    },
    isSessionArchived: (id) => archived.has(id),
    async unarchiveSession(sessionId) {
      if (restoreFailures.has(sessionId)) throw new Error('storage unavailable')
      archived.delete(sessionId)
    },
    async applyModel(sessionId, choice) {
      if (choice?.model === 'missing') throw new Error('session/model-unavailable')
      applied.push(`${sessionId}:${choice === null ? 'default' : choice.model}`)
    },
    async sessionUsage(sessionId) { return usage.get(sessionId) ?? null },
    async ensureWorkspace(folder) {
      if (folder === '/missing') throw new Error('not a directory')
      const existing = [...workspaces.values()].find((ws) => ws.path === folder)
      if (existing !== undefined) return { id: existing.id, path: existing.path }
      const id = `ws-${workspaces.size + 1}`
      workspaces.set(id, { id, path: folder, sessions: [] })
      return { id, path: folder }
    },
  }
  let clock = 0
  let ids = 0
  const projects = new Projects({
    store,
    host,
    isThread: (id) => threads.has(id),
    now: () => new Date(Date.UTC(2026, 9, 23, 0, 0, clock++)).toISOString(),
    newProjectId: () => `project-${++ids}`,
    git,
  })
  let changes = 0
  projects.onChange(() => { changes += 1 })
  return { store, projects, created, renamed, threads, archived, busy, applied, usage, restoreFailures, workspaces, changes: () => changes }
}

describe('project Git initialization', () => {
  it('checks new projects, initializes only on confirmation and deduplicates overlapping requests', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'dsh-threads-git-'))
    let calls = 0
    const t = setup(async (cwd, args) => {
      if (args[0] === 'init') calls += 1
      return systemGit(cwd, args)
    })
    try {
      await writeFile(join(folder, 'example.txt'), 'unchanged')
      const project = await t.projects.create({ title: 'A', folder })
      expect(project.gitState).toBe('non-git')
      expect(await readdir(folder)).toEqual(['example.txt'])
      const sameFolder = await t.projects.create({ title: 'B', folder })
      await expect(Promise.all([
        t.projects.initializeGit(project.id),
        t.projects.initializeGit(project.id),
        t.projects.initializeGit(sameFolder.id),
      ])).resolves.toEqual(['no-commit', 'no-commit', 'no-commit'])
      expect(calls).toBe(1)
      expect(await systemGit(folder, ['status', '--porcelain'])).toBe('?? example.txt\n')
      expect(await systemGit(folder, ['remote'])).toBe('')
      expect((await t.projects.create({ title: 'Empty repository', folder })).gitState).toBe('no-commit')
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })

  it('treats a parent repository as managed, including when Git changed before confirmation', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'dsh-threads-parent-'))
    const folder = join(parent, 'nested')
    const t = setup()
    try {
      await mkdir(folder)
      const project = await t.projects.create({ title: 'A', folder })
      expect(project.gitState).toBe('non-git')
      await systemGit(parent, ['init', '--template='])
      await expect(t.projects.initializeGit(project.id)).resolves.toBe('no-commit')
      expect(await readdir(folder)).toEqual([])
      await systemGit(parent, ['-c', 'user.email=thread@example.org', '-c', 'user.name=Thread Test', '-c', 'commit.gpgsign=false',
        'commit', '--allow-empty', '-m', 'baseline'])
      t.workspaces.set('converted', { id: 'converted', path: folder, sessions: ['converted-session'] })
      expect((await t.projects.create({ title: 'Converted', fromSessionId: 'converted-session' })).gitState).toBe('repository')
      expect((await t.projects.create({ title: 'Already a project', fromSessionId: 'converted-session' })).gitState).toBeUndefined()
    } finally {
      await rm(parent, { recursive: true, force: true })
    }
  })

  it('keeps the project on an init failure and allows a retry', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'dsh-threads-retry-'))
    let fail = true
    const t = setup(async (cwd, args) => {
      if (fail && args[0] === 'init') await writeFile(join(cwd, '.git'), 'invalid gitfile\n')
      return systemGit(cwd, args)
    })
    try {
      const project = await t.projects.create({ title: 'A', folder })
      await expect(t.projects.initializeGit(project.id)).rejects.toThrow('invalid gitfile')
      expect(t.store.project(project.id)?.folder).toBe(folder)
      await rm(join(folder, '.git'))
      fail = false
      await expect(t.projects.initializeGit(project.id)).resolves.toBe('no-commit')
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })

  it('distinguishes missing Git from a missing folder and ambiguous Git metadata', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'dsh-threads-unknown-'))
    try {
      const noGit = setup(async () => { throw Object.assign(new Error('git missing'), { code: 'ENOENT' }) })
      expect((await noGit.projects.create({ title: 'No Git', folder })).gitState).toBe('unavailable')
      expect((await noGit.projects.create({ title: 'No folder', folder: join(folder, 'nonexistent') })).gitState).toBe('unknown')
      await mkdir(join(folder, '.git'))
      const t = setup()
      const project = await t.projects.create({ title: 'Broken', folder })
      expect(project.gitState).toBe('unknown')
      await expect(t.projects.initializeGit(project.id)).rejects.toBeInstanceOf(ProjectError)
      expect(await readdir(join(folder, '.git'))).toEqual([])
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  })
})

function threadOf(mainSessionId: string, id: string, status: 'idle' | 'running') {
  return {
    id, mainSessionId, n: 1, title: 't', task: 'x', initiation: 'user_asked' as const, status, resolved: false, archived: false,
    round: status === 'running' ? 'dispatch' as const : null, userMessages: [], roundStartSeq: 0, roundStartedAt: null,
    lastReport: null, error: null, worktree: null, reminder: null, stopped: false, lastRound: null, late: false, createdAt: '', updatedAt: '',
  }
}

describe('Projects', () => {
  let t: ReturnType<typeof setup>
  beforeEach(() => { t = setup() })

  it('creates a project with a new main conversation in the chosen folder', async () => {
    const project = await t.projects.create({ title: '  Vetoarc  ', workspaceId: 'ws-1', instructions: '用中文回复' })
    expect(t.created).toEqual(['ws-1:Vetoarc'])
    expect(project).toMatchObject({ title: 'Vetoarc', folder: '/code/app', mainSessionId: 'session-main-1', pinned: false, instructions: '用中文回复' })
    expect(t.projects.ofMain('session-main-1')?.id).toBe(project.id)
    expect(t.changes()).toBe(1)
  })

  it('creates a project from a folder path, adding the workspace when needed', async () => {
    const project = await t.projects.create({ title: 'New', folder: '/code/new' })
    expect(project).toMatchObject({ workspaceId: 'ws-2', folder: '/code/new' })
    expect((await t.projects.create({ title: 'Same', folder: '/code/app' })).workspaceId).toBe('ws-1')
    await expect(t.projects.create({ title: 'x', folder: 'relative/dir' })).rejects.toBeInstanceOf(ProjectError)
    await expect(t.projects.create({ title: 'x', folder: '/missing' })).rejects.toBeInstanceOf(ProjectError)
  })

  it('turns an existing conversation into a project, once', async () => {
    const first = await t.projects.create({ title: 'A', fromSessionId: 'existing' })
    const again = await t.projects.create({ title: 'B', fromSessionId: 'existing' })
    expect(again.id).toBe(first.id)
    expect(t.created).toEqual([])
    expect(t.store.projects()).toHaveLength(1)
  })

  it('refuses threads, sessions outside a workspace, empty titles and missing folders', async () => {
    t.threads.add('thread-1')
    await expect(t.projects.create({ title: 'A', fromSessionId: 'thread-1' })).rejects.toBeInstanceOf(ProjectError)
    await expect(t.projects.create({ title: 'A', fromSessionId: 'nowhere' })).rejects.toBeInstanceOf(ProjectError)
    await expect(t.projects.create({ title: '   ', workspaceId: 'ws-1' })).rejects.toBeInstanceOf(ProjectError)
    await expect(t.projects.create({ title: 'A' })).rejects.toBeInstanceOf(ProjectError)
  })

  it('renames the main conversation with the project, pins, and forgets on remove', async () => {
    const project = await t.projects.create({ title: 'A', workspaceId: 'ws-1' })
    await t.projects.update(project.id, { title: 'B' })
    expect(t.renamed).toEqual(['session-main-1:B'])
    expect((await t.projects.setPinned(project.id, true)).pinned).toBe(true)
    await t.projects.remove(project.id)
    expect(t.store.projects()).toEqual([])
    expect(t.changes()).toBe(4)
  })

  it('refuses to delete while a thread runs', async () => {
    const project = await t.projects.create({ title: 'A', workspaceId: 'ws-1' })
    await t.store.putThread(threadOf('session-main-1', 'session-t1', 'running'))
    await expect(t.projects.remove(project.id)).rejects.toBeInstanceOf(ProjectError)
    await t.store.putThread(threadOf('session-main-1', 'session-t1', 'idle'))
    await t.projects.remove(project.id)
    expect(t.store.projects()).toEqual([])
  })

  it('restores project-hidden sessions on delete and keeps separately archived sessions hidden', async () => {
    const project = await t.projects.create({ title: 'A', workspaceId: 'ws-1' })
    const main = project.mainSessionId
    await t.store.putThread(threadOf(main, 'project-hidden', 'idle'))
    await t.store.putThread({ ...threadOf(main, 'plugin-archived', 'idle'), n: 2, archived: true })
    await t.store.putThread({ ...threadOf(main, 'host-archived', 'idle'), n: 3 })
    t.archived.add('plugin-archived')
    t.archived.add('host-archived')
    await t.projects.archive(project.id)
    await t.projects.remove(project.id)
    expect([...t.archived]).toEqual(['plugin-archived', 'host-archived'])
    expect(t.store.project(project.id)).toBeUndefined()
  })

  it('keeps a legacy archived project when restoration fails and retries despite a missing session', async () => {
    const project = await t.projects.create({ title: 'A', fromSessionId: 'existing' })
    await t.store.putThread(threadOf('existing', 'missing-session', 'idle'))
    await t.store.putThread({ ...threadOf('existing', 'restore-fails', 'idle'), n: 2 })
    await t.store.putProject({ ...project, archived: true, archivedSessionIds: null })
    t.archived.add('existing')
    t.archived.add('restore-fails')
    t.restoreFailures.add('restore-fails')

    await expect(t.projects.remove(project.id)).rejects.toThrow('storage unavailable')
    expect(t.store.project(project.id)?.archived).toBe(true)
    t.restoreFailures.clear()
    await t.projects.remove(project.id)
    expect(t.archived.size).toBe(0)
    t.threads.add('restore-fails')
    await expect(t.projects.create({ title: 'Thread', fromSessionId: 'restore-fails' })).rejects.toBeInstanceOf(ProjectError)
    const recreated = await t.projects.create({ title: 'Again', fromSessionId: 'existing' })
    expect(t.projects.ofSession('restore-fails')?.id).toBe(recreated.id)
  })

  it('stops hiding and locking a deleted project\'s threads', async () => {
    const project = await t.projects.create({ title: 'A', workspaceId: 'ws-1' })
    await t.store.putThread({ ...threadOf('session-main-1', 'session-t1', 'idle'), resolved: true })
    const api = apiHandlers({
      projects: t.projects,
      manager: { isThread: (id: string) => t.store.thread(id) !== undefined } as unknown as ThreadManager,
      threadsOf: (main) => t.store.threadsOf(main),
      thread: (id) => t.store.thread(id),
      threads: () => t.store.threads(),
      plugin: { name: 'p', version: '0' },
      modelCatalog: async () => null,
      lastReply: () => undefined,
    })
    const kinds = () => api['sessions.kinds']!(undefined) as { threads: string[]; mains: { id: string }[] }
    expect(kinds().threads).toEqual(['session-t1'])
    expect(api['threads.resolved']!(undefined)).toEqual(['session-t1'])
    await t.projects.remove(project.id)
    expect(kinds()).toEqual({ threads: [], mains: [] })
    expect(api['threads.resolved']!(undefined)).toEqual([])
  })

  it('gives new projects defaults and updates icon, goal and notifications', async () => {
    const project = await t.projects.create({ title: 'A', workspaceId: 'ws-1' })
    expect(project).toMatchObject({ icon: 'folder', goal: '', archived: false, notify: 'attention', mainModel: null, threadModel: null })
    const next = await t.projects.update(project.id, { icon: 'scale', goal: '  把 p95 降到 200ms  ', notify: 'waiting' })
    expect(next).toMatchObject({ icon: 'scale', goal: '把 p95 降到 200ms', notify: 'waiting' })
    expect((await t.projects.update(project.id, { icon: ' ' })).icon).toBe('folder')
  })

  it('archives the main conversation and its threads, and unarchives them back', async () => {
    const project = await t.projects.create({ title: 'A', workspaceId: 'ws-1' })
    await t.projects.setPinned(project.id, true)
    await t.store.putThread(threadOf('session-main-1', 'session-t1', 'idle'))
    const archived = await t.projects.archive(project.id)
    expect(archived).toMatchObject({ archived: true, pinned: false })
    expect([...t.archived].sort()).toEqual(['session-main-1', 'session-t1'])

    expect((await t.projects.unarchive(project.id)).archived).toBe(false)
    expect(t.archived.size).toBe(0)
  })

  it('leaves a thread the user archived on its own archived, and out of the counts', async () => {
    const project = await t.projects.create({ title: 'A', workspaceId: 'ws-1' })
    await t.store.putThread(threadOf('session-main-1', 'session-t1', 'idle'))
    await t.store.putThread({ ...threadOf('session-main-1', 'session-t2', 'idle'), n: 2, archived: true })
    t.archived.add('session-t2')
    expect(t.projects.list()[0]?.threads).toBe(1)
    await t.projects.archive(project.id)
    await t.projects.unarchive(project.id)
    expect([...t.archived]).toEqual(['session-t2'])
  })

  it('refuses to archive while a thread runs or the main conversation is busy', async () => {
    const project = await t.projects.create({ title: 'A', workspaceId: 'ws-1' })
    await t.store.putThread(threadOf('session-main-1', 'session-t1', 'running'))
    await expect(t.projects.archive(project.id)).rejects.toBeInstanceOf(ProjectError)
    await t.store.putThread(threadOf('session-main-1', 'session-t1', 'idle'))
    t.busy.add('session-main-1')
    await expect(t.projects.archive(project.id)).rejects.toBeInstanceOf(ProjectError)
    expect(t.archived.size).toBe(0)
    expect(t.store.project(project.id)?.archived).toBe(false)
  })

  it('applies the coordinator model to the main conversation, and keeps the record when DSH refuses it', async () => {
    const project = await t.projects.create({ title: 'A', workspaceId: 'ws-1' })
    const flash = { provider: 'deepseek', model: 'deepseek-flash', reasoningEffort: 'high' }
    expect((await t.projects.update(project.id, { mainModel: flash })).mainModel).toEqual(flash)
    await t.projects.update(project.id, { mainModel: flash })
    await t.projects.update(project.id, { mainModel: null })
    expect(t.applied).toEqual(['session-main-1:deepseek-flash', 'session-main-1:default'])
    await expect(t.projects.update(project.id, { mainModel: { provider: 'deepseek', model: 'missing' } })).rejects.toBeInstanceOf(ProjectError)
    expect(t.store.project(project.id)?.mainModel).toBeNull()
    // The thread model is only stored; threads pick it up when they open.
    expect((await t.projects.update(project.id, { threadModel: flash })).threadModel).toEqual(flash)
    expect(t.applied).toHaveLength(2)
  })

  it('sums usage: main conversation first, then threads by size', async () => {
    const project = await t.projects.create({ title: 'A', workspaceId: 'ws-1' })
    await t.store.putThread({ ...threadOf('session-main-1', 'session-t1', 'idle'), n: 1, title: 'small' })
    await t.store.putThread({ ...threadOf('session-main-1', 'session-t2', 'idle'), n: 2, title: 'big' })
    t.usage.set('session-main-1', { uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 50, cacheWriteTokens: 0 })
    t.usage.set('session-t1', { uncachedInputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 })
    t.usage.set('session-t2', { uncachedInputTokens: 900, outputTokens: 90, cacheReadTokens: 0, cacheWriteTokens: 9 })
    const usage = await t.projects.usage(project.id)
    expect(usage.rows.map((row) => [row.kind, row.title, row.input, row.output])).toEqual([
      ['main', 'A', 150, 10],
      ['thread', 'big', 909, 90],
      ['thread', 'small', 10, 1],
    ])
    expect(usage.total).toEqual({ input: 1069, output: 101 })
  })

  it('summarizes thread counts and the latest activity', async () => {
    const project = await t.projects.create({ title: 'A', workspaceId: 'ws-1' })
    await t.store.putThread({
      id: 'session-t1', mainSessionId: project.mainSessionId, n: 1, title: 't', task: 'x', initiation: 'user_asked',
      status: 'running', resolved: false, archived: false, round: 'dispatch', userMessages: [], roundStartSeq: 0, roundStartedAt: null,
      lastReport: null, error: null, worktree: null, reminder: null, stopped: false, lastRound: null, late: false, createdAt: '', updatedAt: '2030-01-01T00:00:00.000Z',
    })
    expect(t.projects.list()[0]).toMatchObject({ threads: 1, running: 1, lastActivity: '2030-01-01T00:00:00.000Z' })
    expect(t.projects.ofSession('session-t1')?.id).toBe(project.id)
  })
})

describe('roleOf', () => {
  const manager = {
    // 'orphan' is a thread whose project was deleted.
    isProjectThread: (id: string) => id === 'thread',
    isDispatcher: (id: string) => id === 'main',
  }

  it('gives dispatcher tools only to project main conversations', () => {
    expect(roleOf({ id: 'main' }, manager)).toBe('dispatcher')
    expect(roleOf({ id: 'thread' }, manager)).toBe('thread')
    expect(roleOf({ id: 'orphan' }, manager)).toBe('none')
    expect(roleOf({ id: 'plain' }, manager)).toBe('none')
    expect(roleOf({ id: 'main', origin: 'subagent' }, manager)).toBe('none')
  })
})
