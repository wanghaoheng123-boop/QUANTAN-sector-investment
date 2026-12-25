'use client'

import { useSyncExternalStore } from 'react'

function subscribe(onChange: () => void) {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}

/** Without a connection the service worker answers with stored pages, however old (Q-132). */
export default function OfflineNotice() {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true)
  return (
    <div role="status" className="sticky bottom-0 z-40">
      {!online && (
        <p className="border-t border-amber-500/40 bg-amber-950 px-4 py-2 text-center text-sm text-amber-200">
          No internet connection. This page may be a stored copy, and nothing on it is being updated.
        </p>
      )}
    </div>
  )
}
