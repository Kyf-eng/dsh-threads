// Telling "there is no folder chooser here" apart from "the chooser failed".

/**
 * Whether a failed `uiWorkspace.pickDirectory()` means this deployment has no native folder
 * chooser (Web, where folders are browsed in-page), so the dialog should offer the path field
 * instead of an error.
 *
 * DSH's typed error is `directory-picker/unavailable`. DSH Web 0.2.1-rc.5 answers with a plain
 * Error instead: `directoryPicker.pick needs the native capability; the composed picker serves
 * "browse"`. Only these two shapes count: any other failure (a 503 "Service Unavailable", say)
 * is a real error and must reach the user.
 */
export function pickerUnavailable(failure: unknown): boolean {
  const code = String((failure as { code?: unknown } | null | undefined)?.code ?? '')
  if (code.includes('unavailable')) return true
  const message = failure instanceof Error ? failure.message : String(failure)
  return /directory-picker\/unavailable|needs the native capability/i.test(message)
}

// The browse response from DSH's client workspace service.
export interface DirectoryListing {
  path: string
  home: string
  crumbs: readonly { path: string; name: string }[]
  entries: readonly { path: string; name: string; hidden: boolean }[]
  truncated: boolean
}

export type ListDirectory = (path?: string, signal?: AbortSignal) => Promise<DirectoryListing>

/** Retire a request even when the remote service resolves after cancellation. */
export function requestDirectory(
  list: ListDirectory, path: string | undefined,
  onListing: (listing: DirectoryListing) => void, onError: (error: unknown) => void,
): () => void {
  const request = new AbortController()
  Promise.resolve().then(() => list(path, request.signal)).then(
    (listing) => { if (!request.signal.aborted) onListing(listing) },
    (error: unknown) => { if (!request.signal.aborted) onError(error) },
  )
  return () => request.abort()
}
