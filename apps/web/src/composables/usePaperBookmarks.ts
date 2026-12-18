import { inject, provide, reactive, watch, type InjectionKey } from 'vue'
import { listBookmarks } from '@/api/bookmarks'
import { useAuth } from './useAuth'

interface PaperBookmarks {
  saved: Map<string, boolean>
  request: (id: string) => void
}
const key: InjectionKey<PaperBookmarks> = Symbol('paper-bookmarks')

// One page shares a cache. Batch newly mounted rows, not every bookmark in the account.
export const providePaperBookmarks = (): void => {
  const { isLoggedIn, token } = useAuth()
  const saved = reactive(new Map<string, boolean>())
  const pending = new Set<string>()
  let controller: AbortController
  watch(token, (_, __, onCleanup) => {
    saved.clear()
    pending.clear()
    controller = new AbortController()
    onCleanup(() => controller.abort())
  }, { immediate: true, flush: 'sync' })

  const flush = async (): Promise<void> => {
    const { signal } = controller
    const ids = Array.from(pending)
    pending.clear()
    const size = 50
    for (let i = 0; i < ids.length && !signal.aborted; i += size) {
      const batch = ids.slice(i, i + size)
      try {
        const { items } = await listBookmarks(size, 0, false, batch, signal)
        if (signal.aborted) return
        const matches = new Set(items.map(item => item.paperId))
        // A completed click takes precedence over an earlier list request.
        for (const id of batch) if (!saved.has(id)) saved.set(id, matches.has(id))
      } catch {
        // Bookmark availability must not block reading publications.
      }
    }
  }
  const request = (id: string): void => {
    if (!isLoggedIn.value || saved.has(id) || pending.has(id)) return
    pending.add(id)
    if (pending.size === 1) queueMicrotask(() => void flush())
  }
  provide(key, { saved, request })
}

// PaperRecord is keyed by the paper UUID in every list.
export const usePaperBookmarks = (id: string): Map<string, boolean> => {
  const scope = inject(key)
  if (!scope) throw new Error('Missing paper bookmark scope')
  scope.request(id)
  return scope.saved
}
