'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { yahooSymbolFromParam } from '@/lib/quant/yahooSymbol'
import { displayTicker } from '@/lib/tickerNormalize'

const SEARCH_LIMIT = 40
const RECENT_SEARCHES_KEY = 'quantan_recent_searches'
const MAX_RECENT = 5

interface Quote {
  symbol: string
  shortname: string
  exchange: string
  typeDisp: string
}

function looksLikeDirectTicker(s: string): string | null {
  const t = s.trim().toUpperCase()
  if (t.length < 1 || t.length > 24) return null
  if (!/^[A-Z0-9^.\-=*]+$/.test(t)) return null
  return yahooSymbolFromParam(t)
}

/** The spelling the page behind the row is headed with. */
const inOurSpelling = (quotes: Quote[]) => quotes.map((q) => ({ ...q, symbol: displayTicker(q.symbol) }))

function getRecentSearches(): Quote[] {
  if (typeof window === 'undefined') return []
  // R5-M-3: localStorage may throw in private/incognito mode or when storage quota is exceeded.
  try {
    const stored = localStorage.getItem(RECENT_SEARCHES_KEY)
    const recent = inOurSpelling(stored ? JSON.parse(stored) : [])
    // A list saved before Q-186 can hold one security under two spellings.
    return recent.filter((r, i) => recent.findIndex((o) => o.symbol === r.symbol) === i)
  } catch {
    return []
  }
}

function addRecentSearch(quote: Quote): void {
  if (typeof window === 'undefined') return
  // R5-M-3 + Phase 14 wave 21: localStorage may throw QuotaExceededError in
  // private/incognito mode or when the 5–10 MB storage quota is exceeded.
  // Log the warn instead of silent suppression so chronic quota issues are
  // visible during development.
  try {
    const recent = getRecentSearches().filter(r => r.symbol !== quote.symbol)
    const updated = [quote, ...recent].slice(0, MAX_RECENT)
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated))
  } catch (err) {
    console.warn('[GlobalSearch] addRecentSearch failed', err)
  }
}

function removeRecentSearch(symbol: string): void {
  if (typeof window === 'undefined') return
  try {
    const recent = getRecentSearches().filter(r => r.symbol !== symbol)
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(recent))
  } catch (err) {
    console.warn('[GlobalSearch] removeRecentSearch failed', err)
  }
}

export default function GlobalSearch() {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Quote[]>([])
  const [loading, setLoading] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [recentSearches, setRecentSearches] = useState<Quote[]>([])
  const wrapperRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const router = useRouter()

  useEffect(() => {
    setRecentSearches(getRecentSearches())
  }, [])

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        inputRef.current?.focus()
        setIsOpen(true)
      }
    }
    document.addEventListener('keydown', handleGlobalKeyDown)
    return () => document.removeEventListener('keydown', handleGlobalKeyDown)
  }, [])

  useEffect(() => {
    const abortController = new AbortController()
    const fetchResults = async () => {
      if (query.trim().length === 0) {
        setResults([])
        return
      }
      setLoading(true)
      setFetchError(null)
      try {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(query)}&limit=${SEARCH_LIMIT}`,
          { signal: abortController.signal }
        )
        const data = await res.json()
        if (abortController.signal.aborted) return
        if (!res.ok) {
          // Q-118: this rendered the raw code ("rate_limited") as the message.
          setFetchError(res.status === 429 ? 'Too many searches — try again in a moment.' : 'Search request failed — try again.')
          setResults([])
          return
        }
        setResults(inOurSpelling(Array.isArray(data.quotes) ? data.quotes : []))
        // I2: a degraded answer is said, not shown as "no results". The route
        // sets `degraded: true` with `error.message` when Yahoo's search fails.
        if (data.degraded) {
          setFetchError(typeof data.error?.message === 'string' ? data.error.message : 'Search is temporarily unavailable — try again shortly.')
        }
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        if (abortController.signal.aborted) return
        setFetchError('Network error — try again')
        setResults([])
      } finally {
        if (!abortController.signal.aborted) setLoading(false)
      }
    }

    const timeoutId = setTimeout(fetchResults, 280)
    return () => {
      clearTimeout(timeoutId)
      abortController.abort()
    }
  }, [query])

  const goToStock = useCallback(
    (symbol: string) => {
      setIsOpen(false)
      setQuery('')
      router.push(`/stock/${encodeURIComponent(symbol)}`)
    },
    [router]
  )

  const handleSelectResult = useCallback((quote: Quote) => {
    addRecentSearch(quote)
    setRecentSearches(getRecentSearches())
    goToStock(quote.symbol)
  }, [goToStock])

  const handleRemoveRecent = useCallback((e: React.MouseEvent, symbol: string) => {
    e.stopPropagation()
    removeRecentSearch(symbol)
    setRecentSearches(getRecentSearches())
  }, [])

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      const direct = looksLikeDirectTicker(query)
      if (direct) {
        goToStock(direct)
        return
      }
      if (results.length > 0) {
        handleSelectResult(results[0])
      }
    }
  }

  const showRecent = isOpen && query.trim().length === 0 && recentSearches.length > 0
  const showResults = isOpen && query.trim().length > 0
  // Keep the dropdown clear of the absolutely-positioned error banner (F-UI-1).
  const dropdownOffset = fetchError ? 'mt-7' : 'mt-1'

  return (
    <div ref={wrapperRef} className="relative w-full max-w-md">
      <div className="relative flex items-center">
        <div className="absolute left-3 text-slate-400 pointer-events-none">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
        </div>
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setIsOpen(true)
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Search name or symbol…"
          className="w-full bg-slate-900 border border-slate-800 rounded-md py-1.5 pl-9 pr-16 text-sm text-white focus:outline-none focus:border-blue-500 transition-colors"
          aria-label="Search stocks and ETFs"
          autoComplete="off"
        />
        <div className="absolute right-2 flex items-center gap-1">
          {loading ? (
            <div className="w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
          ) : (
            <kbd className="hidden sm:flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-mono text-slate-400 bg-slate-800 border border-slate-700 rounded">
              <span className="text-xs">⌘</span>K
            </kbd>
          )}
        </div>
      </div>

      {/* 2026-08-14 (F-UI-1): the hint used to be a permanent in-flow <p>. In the
          global header that added ~26 px to EVERY page at EVERY breakpoint — a
          quarter of the mobile header budget spent on text nobody reads twice.
          It is now contextual (shown while the field is focused and there is
          nothing better to show) and absolutely positioned, so it can never
          change the header's height. */}
      {isOpen && !showRecent && !showResults && (
        <p className="absolute top-full left-0 right-0 mt-1 z-[100] rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-[10px] text-slate-400 shadow-xl">
          Up to {SEARCH_LIMIT} Yahoo results · symbol + Enter opens the stock page even if the list is empty
        </p>
      )}
      {fetchError && (
        <p
          role="status"
          className="absolute top-full left-0 right-0 mt-1 z-[101] truncate rounded-md border border-amber-500/30 bg-slate-900 px-3 py-1 text-[10px] text-amber-400 shadow-xl"
        >
          {fetchError}
        </p>
      )}

      {showRecent && (
        <div
          className={`absolute top-full left-0 right-0 ${dropdownOffset} bg-slate-900 border border-slate-800 rounded-md shadow-xl overflow-hidden z-[100]`}
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="px-3 py-2 text-[10px] text-slate-400 uppercase tracking-wider font-medium border-b border-slate-800">
            Recent Searches
          </div>
          <ul role="listbox" aria-label="Recent searches">
            {recentSearches.map((quote) => (
              // Phase 14 wave 26 Pattern D: split nested <button> into a
              // flex row with the select-button + remove-button as SIBLINGS.
              // Nested <button> inside <button> is invalid HTML; browsers
              // render it but click ordering is undefined and assistive tech
              // treats it inconsistently. Now the row uses two adjacent
              // sibling buttons sharing a hover state via `group` on the li.
              <li key={quote.symbol} className="group flex items-center hover:bg-slate-800 transition-colors">
                <button
                  type="button"
                  onClick={() => handleSelectResult(quote)}
                  className="flex-1 text-left px-4 py-2.5 flex items-center min-w-0 focus:outline-none focus:bg-slate-800"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <svg
                      className="w-3.5 h-3.5 text-slate-400 shrink-0"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      aria-hidden="true"
                      focusable="false"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white font-mono">{quote.symbol}</div>
                      <div className="text-xs text-slate-400 truncate max-w-[180px]">{quote.shortname}</div>
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(e) => handleRemoveRecent(e, quote.symbol)}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 mr-2 text-slate-400 hover:text-white focus:outline-none focus:ring-1 focus:ring-blue-400 rounded transition-all"
                  aria-label={`Remove ${quote.symbol} from recent searches`}
                >
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {showResults && (
        <div
          className={`absolute top-full left-0 right-0 ${dropdownOffset} bg-slate-900 border border-slate-800 rounded-md shadow-xl overflow-hidden z-[100] max-h-96 overflow-y-auto`}
          onMouseDown={(e) => e.preventDefault()}
          role="listbox"
          aria-label="Search results"
        >
          {results.length > 0 ? (
            <ul>
              {results.map((quote) => (
                <li key={quote.symbol}>
                  <button
                    type="button"
                    onClick={() => handleSelectResult(quote)}
                    className="w-full text-left px-4 py-3 hover:bg-slate-800 transition-colors flex items-center justify-between border-b border-slate-800/50 last:border-0"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="text-sm font-bold text-white mb-0.5 font-mono">{quote.symbol}</div>
                      <div className="text-xs text-slate-400 truncate max-w-[200px] sm:max-w-xs">{quote.shortname}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-mono text-slate-400">{quote.typeDisp}</div>
                      <div className="text-[10px] text-slate-400 uppercase truncate max-w-[100px]">{quote.exchange}</div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : !loading && (
            <div className="px-4 py-3 text-sm text-slate-400 text-center space-y-1">
              <p>No Yahoo matches. Try a symbol (e.g. MSFT) and press Enter.</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
