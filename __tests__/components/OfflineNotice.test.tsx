// @vitest-environment jsdom
/** Q-132 — without a connection the app showed stored pages and did not say so. */
import { readFileSync } from 'node:fs'
import { act, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import OfflineNotice from '@/components/OfflineNotice'

const TEXT = /No internet connection\. This page may be a stored copy/
let online = true
vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online)
afterEach(() => { online = true })

function turn(to: boolean) {
  online = to
  act(() => { window.dispatchEvent(new Event(to ? 'online' : 'offline')) })
}

it('says so while the connection is gone, and only then', () => {
  render(<OfflineNotice />)
  expect(screen.queryByText(TEXT)).toBeNull()
  turn(false)
  expect(screen.getByRole('status')).toHaveTextContent(TEXT)
  turn(true)
  expect(screen.queryByText(TEXT)).toBeNull()
})

it('says so on a page that was opened without a connection', () => {
  online = false
  render(<OfflineNotice />)
  expect(screen.getByText(TEXT)).toBeInTheDocument()
})

it('stays in view when the page is scrolled', () => {
  online = false
  render(<OfflineNotice />)
  expect(screen.getByRole('status')).toHaveClass('sticky', 'bottom-0')
})

it('is not in the page the server sends', () => {
  online = false
  expect(renderToString(<OfflineNotice />)).not.toMatch(TEXT)
})

it('is on every page, after the footer, so that it covers none of it', () => {
  expect(readFileSync('app/layout.tsx', 'utf8')).toMatch(/<\/footer>\s*<OfflineNotice \/>/)
})
