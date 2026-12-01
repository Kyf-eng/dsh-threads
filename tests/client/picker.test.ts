import { describe, expect, it, vi } from 'vitest'
import { type DirectoryListing, pickerUnavailable, requestDirectory } from '../../src/client/picker.ts'

describe('pickerUnavailable', () => {
  it('recognises DSH\'s typed error by its code', () => {
    expect(pickerUnavailable(Object.assign(new Error('no picker'), { code: 'directory-picker/unavailable' }))).toBe(true)
    expect(pickerUnavailable({ code: 'directory-picker/unavailable', capability: 'native' })).toBe(true)
  })

  it('recognises what DSH Web answers: a plain Error naming the missing native capability', () => {
    expect(pickerUnavailable(new Error('directoryPicker.pick needs the native capability; the composed picker serves "browse"'))).toBe(true)
    expect(pickerUnavailable('directory-picker/unavailable')).toBe(true)
  })

  it('leaves real failures alone, also ones that merely mention "unavailable" or "not supported"', () => {
    expect(pickerUnavailable(new Error('HTTP 503 Service Unavailable'))).toBe(false)
    expect(pickerUnavailable(new Error('operation not supported'))).toBe(false)
    expect(pickerUnavailable(Object.assign(new Error('cannot read /root'), { code: 'directory-picker/unreadable' }))).toBe(false)
    expect(pickerUnavailable(null)).toBe(false)
    expect(pickerUnavailable(undefined)).toBe(false)
  })
})

describe('directory browsing', () => {
  it('ignores a response from an older path and reports a permission error on the latest path', async () => {
    const pending = new Map<string | undefined, { signal?: AbortSignal; resolve: (value: DirectoryListing) => void; reject: (reason: unknown) => void }>()
    const list = (path?: string, signal?: AbortSignal) => new Promise<DirectoryListing>((resolve, reject) => {
      pending.set(path, { signal, resolve, reject })
    })
    const received = vi.fn()
    const error = vi.fn()
    const retire = requestDirectory(list, '/slow', received, error)
    await Promise.resolve()
    retire()
    requestDirectory(list, '/restricted', received, error)
    await Promise.resolve()
    expect(pending.get('/slow')?.signal?.aborted).toBe(true)
    const denial = new Error('permission denied')
    pending.get('/restricted')?.reject(denial)
    pending.get('/slow')?.resolve({ path: '/slow', home: '/', entries: [], crumbs: [], truncated: false })
    await vi.waitFor(() => expect(error).toHaveBeenCalledExactlyOnceWith(denial))
    expect(received).not.toHaveBeenCalled()
  })
})
