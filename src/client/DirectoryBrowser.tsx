import { useEffect, useState } from 'react'
import { FolderIcon } from './icons.tsx'
import type { Translate } from './locale.ts'
import { type DirectoryListing, type ListDirectory, requestDirectory } from './picker.ts'
import { Pill } from './ui.tsx'

export function DirectoryBrowser({ initialPath, listDirectory, onSelect, onType, t }: {
  initialPath: string | undefined
  listDirectory: ListDirectory
  onSelect: (folder: string) => void
  onType: () => void
  t: Translate
}) {
  const [navigation, navigate] = useState({ path: initialPath })
  const [listing, setListing] = useState<DirectoryListing>()
  const [settled, setSettled] = useState<{ navigation: typeof navigation; error?: string }>()
  const loading = settled?.navigation !== navigation
  const error = loading ? undefined : settled?.error
  useEffect(() => requestDirectory(listDirectory, navigation.path, (next) => {
    setListing(next)
    setSettled({ navigation })
  }, (failure) => {
    setSettled({ navigation, error: failure instanceof Error ? failure.message : String(failure) })
  }), [listDirectory, navigation])

  const entries = listing?.entries.filter((entry) => !entry.hidden)
  return (
    <div className="dsht-folder-browser">
      <nav className="dsht-folder-crumbs" aria-label={t('browse.path')}>
        <Pill onClick={() => navigate({ path: listing?.home })}>{t('browse.home')}</Pill>
        {listing?.crumbs.map((entry) => (
          <Pill key={entry.path} onClick={() => navigate({ path: entry.path })}>{entry.name}</Pill>
        ))}
      </nav>
      {listing === undefined ? null : <div className="dsht-mono dsht-folder-location">{listing.path}</div>}
      <div className="dsht-folder-entries" aria-busy={loading}>
        {loading ? <div className="dsht-hint" role="status">{t('browse.loading')}</div> : null}
        {error === undefined ? null : <div className="dsht-error" role="alert">{t('browse.error', { error })}</div>}
        {entries?.map((entry) => (
          <button type="button" key={entry.path} className="dsht-folder-entry" onClick={() => navigate({ path: entry.path })}>
            <FolderIcon size={15} /><span>{entry.name}</span>
          </button>
        ))}
        {!loading && error === undefined && entries?.length === 0 ? <div className="dsht-hint">{t('browse.empty')}</div> : null}
        {!loading && error === undefined && listing?.truncated ? <div className="dsht-hint">{t('browse.truncated')}</div> : null}
      </div>
      <div className="dsht-folder-actions">
        <Pill onClick={onType}>{t('browse.type')}</Pill>
        <Pill primary disabled={loading || error !== undefined || listing === undefined}
          onClick={() => { if (listing !== undefined && !loading && error === undefined) onSelect(listing.path) }}>{t('browse.select')}</Pill>
      </div>
    </div>
  )
}
