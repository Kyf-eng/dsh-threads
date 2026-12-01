import { useRef, useState, useSyncExternalStore } from 'react'
import { callHost, type CreatedProject } from './api.ts'
import type { Translate } from './locale.ts'
import { BranchIcon, CardHead, CloseIcon, Pill } from './ui.tsx'

let offer: Pick<CreatedProject, 'id' | 'folder'> | null = null
const listeners = new Set<() => void>()
const shown = new Set<string>()

function publish(next: typeof offer): void {
  offer = next
  for (const listener of listeners) listener()
}

export function offerGitInit(project: CreatedProject): void {
  if (project.gitState !== 'non-git' || shown.has(project.id)) return
  shown.add(project.id)
  publish(project)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function GitInitPrompt({ t }: { t: Translate }) {
  const project = useSyncExternalStore(subscribe, () => offer)
  if (project === null) return null
  return <GitInitCard key={project.id} project={project} t={t} />
}

function GitInitCard({ project, t }: { project: NonNullable<typeof offer>; t: Translate }) {
  const [state, setState] = useState<'offer' | 'repository' | 'no-commit'>('offer')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const dismiss = () => { if (offer?.id === project.id) publish(null) }
  const initialize = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      setState(await callHost<'repository' | 'no-commit'>('projects.initializeGit', { id: project.id }))
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  return (
    <section className="dsht-card dsht-git-init" aria-label={t('git.title')} aria-busy={busy}>
      <CardHead icon={<BranchIcon />} trailing={<Pill icon={<CloseIcon />} label={t('common.close')} onClick={dismiss} />}>
        {t('git.title')}
      </CardHead>
      <div className="dsht-git-body">
        <div className="dsht-mono">{project.folder}</div>
        <div aria-live="polite">
          {t(state === 'offer' ? 'git.hint' : state === 'repository' ? 'git.ready' : 'git.firstCommit')}
        </div>
        {error === null ? null : <div className="dsht-error" role="alert">{error}</div>}
      </div>
      {state === 'offer' ? (
        <div className="dsht-card-foot">
          <Pill onClick={dismiss}>{t('git.later')}</Pill>
          <Pill primary disabled={busy} onClick={() => { void initialize() }}>{t('git.initialize')}</Pill>
        </div>
      ) : null}
    </section>
  )
}
