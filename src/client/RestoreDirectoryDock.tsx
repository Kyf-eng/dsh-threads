import { useState } from 'react'
import { callHost } from './api.ts'
import type { Translate } from './locale.ts'
import { threadsRevision, useHostValue, type UseStatus, useThreadsRevision } from './threads.ts'
import { CardHead, Pill } from './ui.tsx'

export function RestoreDirectoryDock({ sessionId, useSessionStatus, t }: {
  sessionId: string | undefined
  useSessionStatus: UseStatus
  t: Translate
}) {
  return sessionId === undefined ? null : <DirectoryRecovery key={sessionId} sessionId={sessionId} useSessionStatus={useSessionStatus} t={t} />
}

function DirectoryRecovery({ sessionId, useSessionStatus, t }: { sessionId: string; useSessionStatus: UseStatus; t: Translate }) {
  const running = useSessionStatus((statuses) => statuses.get(sessionId)?.running === true)
  const revision = useThreadsRevision()
  const recovery = useHostValue<{ folder: string } | null>(
    'threads.directory', { id: sessionId }, [sessionId, running, revision],
  )
  if (recovery == null) return null
  return <RestoreDirectoryCard sessionId={sessionId} folder={recovery.folder} running={running} t={t} />
}

function RestoreDirectoryCard({ sessionId, folder, running, t }: { sessionId: string; folder: string; running: boolean; t: Translate }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const restore = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await callHost('threads.restoreDirectory', { id: sessionId })
      threadsRevision.bump()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="dsht-card dsht-proposals">
      <CardHead>{t('directory.unavailable')}</CardHead>
      <div className="dsht-proposal-list">
        <div>{t('directory.hint')}</div>
        <div className="dsht-mono" style={{ overflowWrap: 'anywhere' }}>{folder}</div>
        {error === null ? null : <div className="dsht-error" role="alert">{error}</div>}
      </div>
      <div className="dsht-card-foot">
        <Pill primary disabled={busy || running} onClick={() => { void restore() }}>{t('directory.switch')}</Pill>
      </div>
    </div>
  )
}
