// @vitest-environment jsdom
/**
 * Q-161 (UX-9) — a sortable column header that a keyboard can operate.
 *
 * Measured 2026-11-19: LiveSignalsPanel's headers are `<th onClick>` — not
 * focusable, so not operable without a mouse (WCAG 2.1.1, 4.1.2).
 * InstrumentTable does it right: a real <button> inside the <th>, with
 * aria-sort on the <th>. This primitive is that pattern, once.
 *
 * Enter/Space: jsdom does not synthesise a click from a key press on a
 * <button>, and adding an onKeyDown for those keys would double-fire in a real
 * browser. So these tests assert the control IS a native <button> and that
 * activating it (a click, which is what Enter and Space dispatch) walks the
 * documented cycle. The key presses themselves have NOT been exercised
 * in a real browser (correction 2026-11-29: an earlier draft of this comment
 * said they had been; no such check was run). Q-168 owns that keyboard pass.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SortableTh, nextSortDirection, type SortDirection } from '@/components/ui/SortableTh'

afterEach(cleanup)

function inTable(children: ReactNode) {
  return <table><thead><tr>{children}</tr></thead></table>
}

function Harness({ first }: { first?: 'ascending' | 'descending' }) {
  const [sort, setSort] = useState<SortDirection>('none')
  return inTable(<SortableTh label="Return" sort={sort} onSortChange={setSort} firstDirection={first} />)
}

const header = () => screen.getByRole('columnheader')
const button = () => screen.getByRole('button', { name: /Return/ })

describe('the cycle (pure)', () => {
  it('unsorted -> first direction -> the other -> back, never back to none', () => {
    expect(nextSortDirection('none')).toBe('ascending')
    expect(nextSortDirection('ascending')).toBe('descending')
    expect(nextSortDirection('descending')).toBe('ascending')
  })

  it('a column can start descending (numeric tables: largest first)', () => {
    expect(nextSortDirection('none', 'descending')).toBe('descending')
    expect(nextSortDirection('descending', 'descending')).toBe('ascending')
    expect(nextSortDirection('ascending', 'descending')).toBe('descending')
  })
})

describe('the header', () => {
  it('aria-sort lives on the <th>, the control is a native <button> inside it', () => {
    render(<Harness />)
    expect(header().tagName).toBe('TH')
    expect(header()).toHaveAttribute('aria-sort', 'none')
    expect(header()).toHaveAttribute('scope', 'col')
    expect(button().tagName).toBe('BUTTON')
    expect(button()).toHaveAttribute('type', 'button')
    expect(header()).toContainElement(button())
    // Reachable by Tab: a native button with no negative tabindex.
    expect(button().tabIndex).toBe(0)
  })

  it('the accessible name includes the column label', () => {
    render(<Harness />)
    expect(button()).toHaveAccessibleName(/Return/)
  })

  it('(g) activation toggles aria-sort through its cycle', () => {
    render(<Harness />)
    fireEvent.click(button())
    expect(header()).toHaveAttribute('aria-sort', 'ascending')
    fireEvent.click(button())
    expect(header()).toHaveAttribute('aria-sort', 'descending')
    fireEvent.click(button())
    expect(header()).toHaveAttribute('aria-sort', 'ascending')
  })

  it('(g) and from a descending-first column', () => {
    render(<Harness first="descending" />)
    fireEvent.click(button())
    expect(header()).toHaveAttribute('aria-sort', 'descending')
    fireEvent.click(button())
    expect(header()).toHaveAttribute('aria-sort', 'ascending')
  })

  it('the direction glyph is decorative: hidden from assistive technology', () => {
    render(inTable(<SortableTh label="Return" sort="ascending" onSortChange={() => {}} />))
    const glyphs = header().querySelectorAll('[aria-hidden="true"]')
    expect(glyphs.length).toBeGreaterThan(0)
    expect(button()).toHaveAccessibleName('Return')
  })

  it('reports the next state; it does not own the sort', () => {
    const onSortChange = vi.fn()
    render(inTable(<SortableTh label="Return" sort="descending" onSortChange={onSortChange} />))
    fireEvent.click(button())
    expect(onSortChange).toHaveBeenCalledWith('ascending')
    expect(header()).toHaveAttribute('aria-sort', 'descending')
  })

  it('extra header content (a tooltip trigger) renders beside the button, not inside it', () => {
    render(inTable(
      <SortableTh label="Return" sort="none" onSortChange={() => {}}>
        <span data-testid="tip">?</span>
      </SortableTh>,
    ))
    expect(header()).toContainElement(screen.getByTestId('tip'))
    expect(button()).not.toContainElement(screen.getByTestId('tip'))
  })
})
