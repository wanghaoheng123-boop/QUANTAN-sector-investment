'use client'

import { LocalTime } from '@/components/LocalTime'
import { useState, useEffect } from 'react'
import { safeHref } from '@/lib/security/urlValidation'
import { parseNewsPayload, type NewsItem } from '@/lib/news/newsPayload'
import { NewsSourceBadge } from '@/components/NewsSourceBadge'

/**
 * Live news only (Q-088, design invariant I3).
 *
 * This component previously accepted a `news` array prop and carried
 * mock-compatible aliases (`source`/`url`/`summary`) alongside the live
 * fields. The stock page used that path to render `getNewsForSector()` from
 * `lib/mockData` — fabricated headlines about real, named issuers, attributed
 * to real publishers and government agencies, with links to their genuine
 * domains, displayed with no indication they were synthetic.
 *
 * Both the static prop and the mock aliases are removed rather than labeled:
 * I3 requires that the path not exist, not that it be annotated. With no
 * `news` prop there is no way to hand this component fabricated content, and
 * every item it renders came from an API route on this deployment.
 */

interface NewsFeedProps {
  /** Sector slug — fetches live sector news. Mutually exclusive with `ticker`. */
  sector?: string
  /** Ticker symbol — fetches live per-issuer news. Takes precedence over `sector`. */
  ticker?: string
  color: string
}

/**
 * Returns the safe http(s) link for a news item, or '#' when the URL
 * is missing or uses a disallowed scheme. Defense-in-depth via the
 * SSOT primitive @/lib/security/urlValidation:safeHref — API boundary
 * already filters non-http schemes, but the render boundary enforces
 * the same contract so any future API-layer regression (or static-prop
 * misuse) can't inject `javascript:`/`data:` into the DOM via <a href>.
 */
function getLink(item: NewsItem): string {
  return safeHref(item.link)
}
function getSnippet(item: NewsItem): string | undefined {
  return item.snippet ?? undefined
}

export default function NewsFeed({ sector, ticker, color }: NewsFeedProps) {
  const [news, setNews] = useState<NewsItem[]>([])
  const [loading, setLoading] = useState(!!ticker || !!sector)
  const [fetchedAt, setFetchedAt] = useState<string | null>(null)
  const [apiError, setApiError] = useState(false)
  /** Q-140: the route said the feed failed or is incomplete. */
  const [degradedMessage, setDegradedMessage] = useState<string | null>(null)

  useEffect(() => {
    // `ticker` wins when both are supplied — per-issuer news is the more
    // specific request.
    const endpoint = ticker
      ? `/api/news/ticker/${encodeURIComponent(ticker)}`
      : sector
        ? `/api/news/${encodeURIComponent(sector)}`
        : null

    if (!endpoint) {
      setNews([])
      setLoading(false)
      return
    }

    let cancelled = false
    // Clear before fetching: without this the previous ticker's headlines stay
    // committed under the new ticker's header until the fetch resolves. Even if
    // React usually flushes before paint, showing AAPL news under MSFT for any
    // frame is an I1 provenance error, and the fix is one line (Q088-6).
    setNews([])
    setFetchedAt(null)
    setLoading(true)
    setApiError(false)
    setDegradedMessage(null)

    fetch(endpoint)
      .then(r => {
        if (!r.ok) throw new Error(String(r.status))
        return r.json()
      })
      .then((data: unknown) => {
        if (cancelled) return
        // Q-094: parsed, not spread — a malformed item is dropped, a body that
        // is not a news envelope at all takes the error path below.
        const parsed = parseNewsPayload(data)
        if (parsed.dropped > 0) console.warn('[NewsFeed] dropped malformed items', parsed.dropped)
        setNews(parsed.items)
        setFetchedAt(parsed.fetchedAt)
        // Q-140 red-team M2: every item malformed is a failure, not "no recent news".
        setDegradedMessage(parsed.degradedMessage ?? (parsed.items.length === 0 && parsed.dropped > 0
          ? `The news feed returned ${parsed.dropped} unreadable item${parsed.dropped === 1 ? '' : 's'}; none could be shown.`
          : null))
        setLoading(false)
      })
      .catch((err) => {
        if (cancelled) return
        // Phase 13 S2 fix (F5.4): preserve UI behavior, add operator-visible diagnostic.
        // I2 (fail closed): on failure this renders the error state below. It must
        // never fall back to a canned or cached article set — a fabricated story
        // shown as news is worse than an empty feed.
        console.warn('[NewsFeed] news fetch failed for', ticker ?? sector, err)
        setApiError(true)
        setLoading(false)
      })

    return () => { cancelled = true }
  }, [sector, ticker])

  if (loading) {
    return (
      <div className="space-y-3">
        {[1, 2, 3].map(i => (
          <div key={i} className="bg-slate-900/60 rounded-xl p-4 border border-slate-800 animate-pulse">
            <div className="flex items-start gap-3">
              <div className="flex-1 space-y-2">
                <div className="h-4 bg-slate-800 rounded w-3/4" />
                <div className="h-3 bg-slate-800 rounded w-full" />
                <div className="h-3 bg-slate-800 rounded w-2/3" />
              </div>
            </div>
          </div>
        ))}
        <div className="text-center text-xs text-slate-400 py-2">Loading Yahoo Finance news…</div>
      </div>
    )
  }

  if (apiError) {
    return (
      <div className="rounded-xl border border-red-800 bg-red-950/20 p-4 text-xs text-red-400">
        Failed to load live news from Yahoo Finance. Please try again.
      </div>
    )
  }

  const degradedNotice = degradedMessage && (
    <div role="status" className="rounded-xl border border-amber-800/40 bg-amber-950/20 p-3 text-xs text-amber-300">
      {degradedMessage}
    </div>
  )

  if (news.length === 0) {
    // Q-140: an empty list from a FAILED feed is not "no recent news".
    return degradedNotice || (
      <div className="rounded-xl border border-slate-800 p-6 text-center text-xs text-slate-400">
        No recent news found for this {ticker ? 'ticker' : sector ? 'sector' : 'topic'} on Yahoo Finance.
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {degradedNotice}
      {/* Source / timestamp bar */}
      {fetchedAt && (
        <div className="flex items-center gap-2 text-[10px] text-slate-400 pb-1">
          {/* Q-140: not "Live" with a green pulse when the route said the feed is degraded. */}
          {degradedMessage
            ? <span className="w-1.5 h-1.5 rounded-full bg-amber-400 inline-block" />
            : <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse inline-block" />}
          {degradedMessage ? 'Partial' : 'Live'} · Yahoo Finance
          <span>· Fetched <LocalTime value={fetchedAt} /></span>
        </div>
      )}

      {news.map((item, i) => (
        <a
          key={i}
          href={getLink(item)}
          target="_blank"
          rel="noopener noreferrer"
          className="block bg-slate-900/60 rounded-xl p-4 border border-slate-800 hover:border-slate-600 hover:bg-slate-800/40 transition-all group"
        >
          <div className="flex flex-col items-start gap-1.5 mb-2 sm:flex-row sm:gap-3">
            <h4 className="text-sm font-semibold text-white group-hover:text-slate-200 leading-snug sm:flex-1">
              {item.title}
            </h4>
            {/* Q-090: the publisher is Yahoo's free text and every link is Yahoo-hosted,
                so the badge says "via Yahoo Finance" and never presents a verified wire. */}
            <NewsSourceBadge publisher={item.publisher} link={item.link} color={color} />
          </div>

          {getSnippet(item) && (
            <p className="text-xs text-slate-400 leading-relaxed line-clamp-2">{getSnippet(item)}</p>
          )}

          <div className="flex items-center justify-between gap-2 mt-2 flex-wrap">
            <div className="flex items-center gap-1 text-xs text-slate-400 group-hover:text-slate-300 transition-colors">
              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
              </svg>
              Read full story →
            </div>

            <div className="flex items-center gap-2 text-[10px] text-slate-400">
              {item.publishedAt && (
                <span>
                  {new Date(item.publishedAt).toLocaleString('en-US', {
                    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
                  })}
                </span>
              )}
              {item.tickers && item.tickers.length > 0 && (
                <span className="text-blue-400/70">{item.tickers.slice(0, 3).join(', ')}</span>
              )}
            </div>
          </div>
        </a>
      ))}
    </div>
  )
}
