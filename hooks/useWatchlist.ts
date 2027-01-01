'use client'

import { useSession } from 'next-auth/react'
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { canonicalizeTickerCase } from '@/lib/tickerNormalize'

const GUEST_KEY = 'ag-watchlist-guest'
const MAX_ITEMS = 64

/** Lists the browser refused to read or save, by key. They last until the page is left. */
const unsaved = new Map<string, string>()
const listeners = new Set<() => void>()

/** Calls back when a button on this page or another tab changes a list. */
function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  window.addEventListener('storage', onChange)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener('storage', onChange)
  }
}

/** The list as it is now, in the form it is saved in; '' without one. */
function readRaw(key: string): string {
  const kept = unsaved.get(key)
  if (kept !== undefined) return kept
  try {
    return localStorage.getItem(key) ?? ''
  } catch (err) {
    // Phase 14 wave 24: localStorage.getItem can throw in some sandbox /
    // disabled-storage environments. Falls back to empty list and logs.
    console.warn('[useWatchlist] read failed', err)
    unsaved.set(key, '') // asked once, not at every drawing
    return ''
  }
}

function save(key: string, list: string[]): void {
  const raw = JSON.stringify(list.slice(0, MAX_ITEMS))
  try {
    localStorage.setItem(key, raw)
    unsaved.delete(key)
  } catch (err) {
    // Phase 14 wave 24: QuotaExceededError (private/incognito mode or
    // exceeded 5–10 MB quota).
    console.warn('[useWatchlist] save failed', err)
    unsaved.set(key, raw)
  }
  listeners.forEach((onChange) => onChange())
}

function safeParse(raw: string | null): string[] {
  if (!raw) return []
  try {
    const v = JSON.parse(raw) as unknown
    if (!Array.isArray(v)) return []
    // A list saved before Q-186 can hold one security under two spellings.
    return Array.from(new Set(v.filter((x): x is string => typeof x === 'string').map((s) => canonicalizeTickerCase(s))))
  } catch (err) {
    // Phase 14 wave 24: corrupted localStorage entry. Logging makes the
    // condition diagnosable instead of silently resetting the watchlist.
    console.warn('[useWatchlist] safeParse: corrupted localStorage entry', err)
    return []
  }
}

export function useWatchlist() {
  const { data: session, status } = useSession()
  const storageKey =
    status === 'authenticated' && session?.user?.email
      ? `ag-watchlist-${session.user.email}`
      : GUEST_KEY

  // Q-295: one list for all buttons and tabs, read anew for each change. Each button had a copy
  // of its own and wrote it back whole, so the last star set removed the others. null: on the server.
  const raw = useSyncExternalStore(subscribe, () => readRaw(storageKey), () => null)
  const items = useMemo(() => safeParse(raw), [raw])

  const remove = useCallback(
    (ticker: string) => {
      const u = canonicalizeTickerCase(ticker)
      save(storageKey, safeParse(readRaw(storageKey)).filter((x) => x !== u))
    },
    [storageKey]
  )

  const toggle = useCallback(
    (ticker: string) => {
      const u = canonicalizeTickerCase(ticker)
      const now = safeParse(readRaw(storageKey))
      if (now.includes(u)) remove(u)
      else save(storageKey, [...now, u])
    },
    [storageKey, remove]
  )

  const has = useCallback((ticker: string) => items.includes(canonicalizeTickerCase(ticker)), [items])

  return { items, toggle, remove, has, hydrated: raw !== null, storageKey, isGuest: storageKey === GUEST_KEY }
}
