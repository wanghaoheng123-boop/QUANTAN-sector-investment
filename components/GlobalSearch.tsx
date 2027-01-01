'use client'

import { useState, useEffect, useId, useRef, useCallback } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { yahooSymbolFromParam } from '@/lib/quant/yahooSymbol'
import { displayTicker } from '@/lib/tickerNormalize'

const SEARCH_LIMIT = 40
const RECENT_SEARCHES_KEY = 'quantan_recent_searches'
const MAX_RECENT = 5
/** As long as Enter waits for the answer; then a text in the form of a symbol opens as one. */
const ENTER_WAIT_MS = 2_500
/** A row that Enter marked opens with an Enter after this time, so that a double Enter opens nothing unseen. */
const SEE_MARK_MS = 500

interface Quote {
  symbol: string
  shortname: string
  exchange: string
  typeDisp: string
}

/** What the search said, kept with the text it was asked for. */
interface Answer {
  query: string
  quotes: Quote[]
  error: string | null
}

async function searchFor(query: string, signal: AbortSignal): Promise<Answer> {
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query)}&limit=${SEARCH_LIMIT}`, { signal })
    const data = await res.json()
    if (!res.ok) {
      // Q-118: this rendered the raw code ("rate_limited") as the message.
      return { query, quotes: [], error: res.status === 429 ? 'Too many searches — try again in a moment.' : 'Search request failed — try again.' }
    }
    // I2: a degraded answer is said, not shown as "no results". The route
    // sets `degraded: true` with `error.message` when Yahoo's search fails.
    const error = !data.degraded ? null
      : typeof data.error?.message === 'string' ? data.error.message : 'Search is temporarily unavailable — try again shortly.'
    return { query, quotes: inOurSpelling(Array.isArray(data.quotes) ? data.quotes : []), error }
  } catch {
    return { query, quotes: [], error: 'Network error — try again' }
  }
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

export default function GlobalSearch({ onNavigate }: {
  /** Given by the box in the mobile menu, which closes then and leaves Cmd/Ctrl-K to the header's box. */
  onNavigate?: () => void
}) {
  const [query, setQuery] = useState('')
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [recentSearches, setRecentSearches] = useState<Quote[]>([])
  const [active, setActive] = useState(-1)
  /** When Enter marked a row; 0: an arrow key did. */
  const [markedAt, setMarkedAt] = useState(0)
  /** The page this box opened last, until it appears. */
  const ownPage = useRef('')
  /** The time limit of an Enter that came before the answer for this text; undefined: none waits. */
  const enterWaits = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const askNow = useRef(() => {})
  const inputRef = useRef<HTMLInputElement>(null)
  const router = useRouter()
  const pathname = usePathname()
  const id = useId()
  const listId = `${id}-list`
  const inMenu = onNavigate !== undefined

  const text = query.trim()
  const current = answer?.query === text ? answer : null
  const loading = text !== '' && !current
  const rows = !isOpen ? [] : text ? current?.quotes ?? [] : recentSearches
  const error = isOpen ? current?.error : null
  const hint = markedAt && rows[active] ? `Enter opens ${rows[active].symbol} · ${rows[active].shortname}` : null
  const noMatches = isOpen && current !== null && !current.error && current.quotes.length === 0
  const showRecent = !text && rows.length > 0
  const activeId = rows[active] ? `${id}-${active}` : undefined

  const openList = useCallback(() => {
    // Read on each opening: the other box may have saved one since.
    setRecentSearches(getRecentSearches())
    setIsOpen(true)
  }, [])

  const stopWaiting = () => {
    clearTimeout(enterWaits.current)
    enterWaits.current = undefined
  }
  useEffect(() => stopWaiting, [])

  const closeList = () => {
    stopWaiting()
    setIsOpen(false)
    setActive(-1)
  }

  const changeText = (value: string) => {
    if (value.trim() !== text) {
      stopWaiting()
      setActive(-1)
    }
    setQuery(value)
  }

  const goToStock = (symbol: string) => {
    closeList()
    setQuery('')
    ownPage.current = `/stock/${encodeURIComponent(symbol)}`
    router.push(ownPage.current)
    onNavigate?.()
  }

  const select = (quote: Quote) => {
    addRecentSearch(quote)
    goToStock(quote.symbol)
  }

  /**
   * The row with the typed symbol opens. Any other first row is only marked, and the next Enter opens it:
   * "SQ" is no longer listed, and its first row is a fund that bets against an index.
   * With no rows, the text opens as a symbol.
   */
  const openAnswer = ({ query: asked, quotes }: Answer) => {
    const symbol = yahooSymbolFromParam(asked)
    const wanted = displayTicker(symbol ?? asked)
    const row = quotes.find((q) => q.symbol === wanted)
    if (row) select(row)
    else if (quotes.length > 0) {
      openList()
      setActive(0)
      setMarkedAt(Date.now())
    } else if (symbol) goToStock(symbol)
  }

  useEffect(() => {
    // An answer is for one asking: the same text typed again is asked again.
    setAnswer(null)
    if (!text) return
    const abort = new AbortController()
    const ask = async () => {
      clearTimeout(timer)
      askNow.current = () => {}
      const next = await searchFor(text, abort.signal)
      if (!abort.signal.aborted) setAnswer(next)
    }
    const timer = setTimeout(ask, 280)
    askNow.current = ask
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [text])

  useEffect(() => {
    // The next search may have begun before the page of the last one appeared.
    if (pathname !== ownPage.current) stopWaiting()
    ownPage.current = ''
    // Somebody still in the box is typing the next search.
    if (document.activeElement !== inputRef.current) setQuery('')
  }, [pathname])

  useEffect(() => {
    if (!current || !enterWaits.current) return
    stopWaiting()
    openAnswer(current)
  })

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeId])

  useEffect(() => {
    if (inMenu) return
    const onChord = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key !== 'k') return
      inputRef.current?.focus()
      // A hidden box takes no focus: the browser keeps its own shortcut.
      if (document.activeElement !== inputRef.current) return
      e.preventDefault()
      openList()
    }
    document.addEventListener('keydown', onChord)
    return () => document.removeEventListener('keydown', onChord)
  }, [inMenu, openList])

  const handleRemoveRecent = (symbol: string) => {
    removeRecentSearch(symbol)
    setRecentSearches(getRecentSearches())
    setActive(-1)
    // The button is gone with its row.
    inputRef.current?.focus()
  }

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // These keys only pick a character in an input method.
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!isOpen) openList()
      else if (rows.length > 0) {
        const last = rows.length - 1
        setMarkedAt(0)
        if (e.key === 'ArrowDown') setActive(active >= last ? 0 : active + 1)
        else setActive(active <= 0 ? last : active - 1)
      }
    } else if (e.key === 'Enter') {
      e.preventDefault()
      // A key held down is one Enter.
      if (e.repeat) return
      if (rows[active]) {
        if (Date.now() - markedAt >= SEE_MARK_MS) select(rows[active])
        return
      }
      if (!text) return
      if (current) return openAnswer(current)
      // Only symbols carry these marks. Any other text can be a name ("3M", "COCA-COLA"): ask first.
      const symbol = yahooSymbolFromParam(text)
      if (symbol && /[=^]/.test(text)) return goToStock(symbol)
      enterWaits.current ??= setTimeout(() => { if (symbol) goToStock(symbol) }, ENTER_WAIT_MS)
      askNow.current()
      openList()
    }
  }

  const onEscape = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape') return
    // Before closing: taking the focus opens the list.
    inputRef.current?.focus()
    if (isOpen) closeList()
    else if (query) changeText('')
    else return
    e.preventDefault()
    // The mobile menu closes on Escape too.
    e.stopPropagation()
  }

  const onBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    // Focus moved within the widget, or only the window lost it.
    if (e.currentTarget.contains(e.relatedTarget) || document.activeElement === e.target) return
    closeList()
  }

  // Keep the dropdown clear of the absolutely-positioned error banner (F-UI-1).
  const dropdownOffset = error || hint ? 'mt-7' : 'mt-1'

  return (
    <div className="relative w-full max-w-md" onKeyDown={onEscape} onBlur={onBlur}>
      <div className="relative flex items-center">
        <div className="absolute left-3 text-slate-400 pointer-events-none">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true" focusable="false">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
        </div>
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            changeText(e.target.value)
            openList()
          }}
          onFocus={openList}
          onClick={openList}
          onKeyDown={onInputKeyDown}
          placeholder="Search name or symbol…"
          className="w-full bg-slate-900 border border-slate-800 rounded-md py-1.5 pl-9 pr-16 text-sm text-white focus:outline-none focus:border-blue-500 transition-colors"
          aria-label="Search stocks and ETFs"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={rows.length > 0}
          aria-controls={rows.length > 0 ? listId : undefined}
          aria-activedescendant={activeId}
          autoComplete="off"
        />
        <div className="absolute right-2 flex items-center gap-1">
          {loading ? (
            <div aria-hidden="true" className="w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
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
      {isOpen && !text && !showRecent && (
        <p className="absolute top-full left-0 right-0 mt-1 z-[100] rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-[10px] text-slate-400 shadow-xl">
          Up to {SEARCH_LIMIT} Yahoo results · symbol + Enter opens the stock page even if the list is empty
        </p>
      )}
      {/* Always there: a screen reader only says what changes inside. */}
      <div role="status" onMouseDown={(e) => e.preventDefault()}>
        {(hint || error) && (
          <p className={`absolute top-full left-0 right-0 mt-1 z-[101] truncate rounded-md border bg-slate-900 px-3 py-1 text-[10px] shadow-xl ${
            hint ? 'border-blue-400/60 text-slate-200' : 'border-amber-500/30 text-amber-400'
          }`}>
            {hint || error}
          </p>
        )}
        {noMatches && (
          <p className="absolute top-full left-0 right-0 mt-1 z-[100] rounded-md border border-slate-800 bg-slate-900 px-4 py-3 text-sm text-slate-400 text-center shadow-xl">
            No Yahoo matches. Try a symbol (e.g. MSFT) and press Enter.
          </p>
        )}
      </div>

      {rows.length > 0 && (
        <div
          className={`absolute top-full left-0 right-0 ${dropdownOffset} bg-slate-900 border border-slate-800 rounded-md shadow-xl overflow-hidden z-[100]`}
          // A press on the list leaves the focus in the box.
          onMouseDown={(e) => e.preventDefault()}
        >
          {showRecent && (
            <div className="px-3 py-2 text-[10px] text-slate-400 uppercase tracking-wider font-medium border-b border-slate-800">
              Recent Searches
            </div>
          )}
          {rows.length > 0 && (
            <div className="flex">
              <ul
                id={listId}
                role="listbox"
                // Chrome puts a box that scrolls into the Tab order; here Tab must leave.
                tabIndex={-1}
                aria-label={showRecent ? 'Recent searches' : 'Search results'}
                className="flex-1 min-w-0 max-h-96 overflow-y-auto"
              >
                {rows.map((quote, i) => (
                  <li
                    key={quote.symbol}
                    id={`${id}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    onClick={() => select(quote)}
                    className={`cursor-pointer px-4 flex items-center justify-between transition-colors hover:bg-slate-800 ${
                      showRecent ? 'h-14' : 'py-3 border-b border-slate-800/50 last:border-0'
                    } ${i === active ? 'bg-slate-800 ring-2 ring-inset ring-blue-400' : ''}`}
                  >
                    <div className="flex items-center gap-3 min-w-0 pr-2">
                      {showRecent && (
                        <svg className="w-3.5 h-3.5 text-slate-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true" focusable="false">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white font-mono">{quote.symbol}</div>
                        <div className="text-xs text-slate-400 truncate max-w-[200px] sm:max-w-xs">{quote.shortname}</div>
                      </div>
                    </div>
                    {!showRecent && (
                      <div className="text-right shrink-0">
                        <div className="text-xs font-mono text-slate-400">{quote.typeDisp}</div>
                        <div className="text-[10px] text-slate-400 uppercase truncate max-w-[100px]">{quote.exchange}</div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {/* Beside the list, not in it: an option may not hold a button. */}
              {showRecent && (
                <div className="shrink-0">
                  {rows.map((quote) => (
                    <button
                      key={quote.symbol}
                      type="button"
                      onClick={() => handleRemoveRecent(quote.symbol)}
                      className="flex h-14 w-9 items-center justify-center text-slate-400 hover:text-white focus:outline-none focus:ring-1 focus:ring-inset focus:ring-blue-400"
                      aria-label={`Remove ${quote.symbol} from recent searches`}
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true" focusable="false">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
