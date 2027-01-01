// @vitest-environment jsdom
/**
 * Q-140 / Q-094 — NewsFeed says when the feed failed, and drops malformed
 * items rather than rendering empty cards.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import NewsFeed from '@/components/NewsFeed'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('NewsFeed — degraded and malformed answers', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('an empty list from a FAILED feed is not "no recent news"', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({
      news: [], sector: 'technology', fetchedAt: new Date().toISOString(),
      degraded: true, error: { code: 'news_unavailable', message: 'The news feed failed for 5 of 5 lookups; this list may be incomplete.' },
    }))))
    render(<NewsFeed sector="technology" color="#3b82f6" />)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('The news feed failed for 5 of 5 lookups'))
    expect(screen.queryByText(/No recent news found/)).not.toBeInTheDocument()
  })

  it('a feed that is read once per visit does not call itself live', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({
      news: [{ title: 'Chipmakers rally', publisher: 'Reuters', link: 'https://example.test/a' }], sector: 'technology', fetchedAt: '2026-12-24T18:00:00Z',
    }))))
    const { container } = render(<NewsFeed sector="technology" color="#3b82f6" />)
    await waitFor(() => expect(screen.getByText(/Yahoo Finance · Fetched/)).toBeInTheDocument())
    expect(container.textContent).not.toMatch(/live|partial/i)
    expect(container.querySelector('.animate-pulse')).toBeNull()
  })

  it('a partial feed shows its items under a "Partial" label', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({
      news: [{ title: 'Chipmakers rally', publisher: 'Reuters', link: 'https://example.test/a' }, { title: '' }],
      sector: 'technology', fetchedAt: new Date().toISOString(),
      degraded: true, error: { code: 'news_unavailable', message: 'The news feed failed for 3 of 5 lookups; this list may be incomplete.' },
    }))))
    render(<NewsFeed sector="technology" color="#3b82f6" />)
    await waitFor(() => expect(screen.getByText('Chipmakers rally')).toBeInTheDocument())
    expect(screen.getByText(/Partial · Yahoo Finance/)).toBeInTheDocument()
    // The malformed item (empty title) is dropped, not rendered as an empty card.
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })

  it('M2: every item malformed is a failure, not "no recent news"', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({
      news: [{ title: '' }, { title: '' }, { title: '' }], sector: 'technology', fetchedAt: new Date().toISOString(),
    }))))
    render(<NewsFeed sector="technology" color="#3b82f6" />)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('3 unreadable items'))
    expect(screen.queryByText(/No recent news found/)).not.toBeInTheDocument()
  })

  it('Q-090: every item says it came via Yahoo, and a press release says so', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({
      news: [
        { title: 'Wire story', publisher: 'Reuters', link: 'https://finance.yahoo.com/news/a.html' },
        { title: 'Issuer announcement', publisher: 'GlobeNewswire', link: 'https://finance.yahoo.com/news/b.html' },
      ],
      sector: 'technology', fetchedAt: new Date().toISOString(),
    }))))
    render(<NewsFeed sector="technology" color="#3b82f6" />)
    await waitFor(() => expect(screen.getByText('Wire story')).toBeInTheDocument())
    expect(screen.getAllByText('via Yahoo Finance')).toHaveLength(2)
    expect(screen.getByText('Press release')).toBeInTheDocument()
  })
})

