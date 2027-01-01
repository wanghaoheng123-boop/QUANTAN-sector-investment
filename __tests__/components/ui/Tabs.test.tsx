// @vitest-environment jsdom
/**
 * Q-161 (UX-9) — one tabs primitive implementing the WAI-ARIA Authoring
 * Practices "Tabs" pattern (https://www.w3.org/WAI/ARIA/apg/patterns/tabs/).
 *
 * Measured 2026-11-19: /backtest and BtcTabBar set role=tab and aria-selected
 * but had no aria-controls, no tabpanel, no roving tabindex and no arrow keys;
 * /sector and /stock each carried their own copy. These tests are the contract
 * the adopting packages (Q-168, Q-169) inherit.
 *
 * Enter/Space activation is NOT simulated here: jsdom does not synthesise a
 * click from a key press on a <button>, and adding an onKeyDown for those keys
 * would double-fire in a real browser. The tests assert the tab IS a native
 * <button> and that activation (a click, which is what Enter/Space dispatch)
 * selects; the key presses themselves have NOT been exercised
 * in a real browser (correction 2026-11-29: an earlier draft of this comment
 * said they had been; no such check was run). Q-168 owns that keyboard pass.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Tabs, type TabItem } from '@/components/ui/Tabs'

type Id = 'overview' | 'trades' | 'signals'

const ITEMS: TabItem<Id>[] = [
  { id: 'overview', label: 'Overview', content: <p>overview body</p> },
  { id: 'trades', label: 'Trades', content: <p>trades body</p> },
  { id: 'signals', label: 'Signals', content: <p>signals body</p> },
]

afterEach(cleanup)

const tabs = () => screen.getAllByRole('tab')
const tab = (name: string) => screen.getByRole('tab', { name })
const selected = () => tabs().filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.textContent)

/** The panel a tab claims to control — resolved by id, because hidden panels are not in the a11y tree. */
function panelOf(t: HTMLElement): HTMLElement {
  const id = t.getAttribute('aria-controls')
  expect(id).toBeTruthy()
  const panel = document.getElementById(id as string)
  expect(panel).not.toBeNull()
  return panel as HTMLElement
}

describe('structure', () => {
  it('a named tablist of native buttons, one selected, roving tabindex', () => {
    render(<Tabs aria-label="Backtest sections" items={ITEMS} />)
    expect(screen.getByRole('tablist', { name: 'Backtest sections' })).toBeInTheDocument()
    expect(tabs()).toHaveLength(3)
    for (const t of tabs()) {
      expect(t.tagName).toBe('BUTTON')
      expect(t).toHaveAttribute('type', 'button')
    }
    expect(selected()).toEqual(['Overview'])
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1])
  })

  it('(f) every tab has aria-controls resolving to a role=tabpanel labelled by that tab', () => {
    render(<Tabs aria-label="Backtest sections" items={ITEMS} />)
    for (const t of tabs()) {
      const panel = panelOf(t)
      expect(panel.getAttribute('role')).toBe('tabpanel')
      expect(panel.getAttribute('aria-labelledby')).toBe(t.id)
    }
  })

  it('only the selected panel is shown; inactive panels are empty shells, not mounted content', () => {
    render(<Tabs aria-label="Backtest sections" items={ITEMS} />)
    const [overview, trades] = tabs()
    expect(panelOf(overview)).not.toHaveAttribute('hidden')
    expect(panelOf(overview)).toHaveTextContent('overview body')
    expect(panelOf(trades)).toHaveAttribute('hidden')
    expect(panelOf(trades)).toBeEmptyDOMElement()
    expect(screen.queryByText('trades body')).not.toBeInTheDocument()
  })

  it('an item id with whitespace still yields ONE IDREF that resolves (red-team LOW)', () => {
    // getElementById('a b') finds an element whose id is literally "a b", but
    // aria-controls is an IDREF LIST: "a b" names two elements, neither real.
    const spaced = [
      { id: 'live signals', label: 'Live signals', content: <p>a</p> },
      { id: 'trades', label: 'Trades', content: <p>b</p> },
    ]
    render(<Tabs aria-label="S" items={spaced} />)
    for (const t of tabs()) {
      const ref = t.getAttribute('aria-controls') as string
      expect(ref.split(/\s+/)).toHaveLength(1)
      expect(t.id.split(/\s+/)).toHaveLength(1)
      expect(document.getElementById(ref)?.getAttribute('role')).toBe('tabpanel')
      expect(document.getElementById(ref)?.getAttribute('aria-labelledby')).toBe(t.id)
    }
  })

  it('a hidden panel does not carry panelClassName, so a display utility cannot un-hide it', () => {
    // Tailwind's `flex`/`grid`/`block` out-rank preflight's [hidden] rule.
    render(<Tabs aria-label="S" items={ITEMS} panelClassName="flex gap-2" />)
    const [overview, trades] = tabs()
    expect(panelOf(overview).className).toContain('flex')
    expect(panelOf(trades)).toHaveAttribute('hidden')
    expect(panelOf(trades).className).not.toMatch(/\bflex\b/)
  })

  it('ids are unique across two instances on one page', () => {
    render(<><Tabs aria-label="A" items={ITEMS} /><Tabs aria-label="B" items={ITEMS} /></>)
    const ids = tabs().map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('keyboard — automatic activation (default)', () => {
  it('(f) ArrowRight moves focus AND selection to the next tab', () => {
    render(<Tabs aria-label="Backtest sections" items={ITEMS} />)
    tab('Overview').focus()
    fireEvent.keyDown(tab('Overview'), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(tab('Trades'))
    expect(selected()).toEqual(['Trades'])
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0, -1])
    expect(panelOf(tab('Trades'))).toHaveTextContent('trades body')
    expect(panelOf(tab('Overview'))).toHaveAttribute('hidden')
  })

  it('ArrowLeft wraps from the first tab to the last; ArrowRight wraps back', () => {
    render(<Tabs aria-label="Backtest sections" items={ITEMS} />)
    tab('Overview').focus()
    fireEvent.keyDown(tab('Overview'), { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(tab('Signals'))
    expect(selected()).toEqual(['Signals'])
    fireEvent.keyDown(tab('Signals'), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(tab('Overview'))
  })

  it('Home and End jump to the ends', () => {
    render(<Tabs aria-label="Backtest sections" items={ITEMS} />)
    tab('Overview').focus()
    fireEvent.keyDown(tab('Overview'), { key: 'End' })
    expect(document.activeElement).toBe(tab('Signals'))
    fireEvent.keyDown(tab('Signals'), { key: 'Home' })
    expect(document.activeElement).toBe(tab('Overview'))
    expect(selected()).toEqual(['Overview'])
  })

  it.each(['ArrowRight', 'ArrowLeft', 'Home', 'End'])(
    '%s is consumed: preventDefault, so the page does not also scroll',
    (key) => {
      render(<Tabs aria-label="Backtest sections" items={ITEMS} />)
      tab('Overview').focus()
      // fireEvent returns false when the handler called preventDefault().
      expect(fireEvent.keyDown(tab('Overview'), { key })).toBe(false)
    },
  )

  it.each([['altKey'], ['ctrlKey'], ['metaKey']])(
    'a modified arrow (%s, e.g. Alt+ArrowLeft = browser Back) is left to the browser',
    (mod) => {
      render(<Tabs aria-label="Backtest sections" items={ITEMS} />)
      tab('Overview').focus()
      const notPrevented = fireEvent.keyDown(tab('Overview'), { key: 'ArrowLeft', [mod]: true })
      expect(notPrevented).toBe(true)
      expect(selected()).toEqual(['Overview'])
      expect(document.activeElement).toBe(tab('Overview'))
    },
  )

  it('other keys are left alone (Tab must still leave the tablist)', () => {
    render(<Tabs aria-label="Backtest sections" items={ITEMS} />)
    tab('Overview').focus()
    const notPrevented = fireEvent.keyDown(tab('Overview'), { key: 'Tab' })
    expect(notPrevented).toBe(true)
    expect(selected()).toEqual(['Overview'])
  })
})

describe('keyboard — manual activation', () => {
  it('arrows move focus only; activating the focused tab selects it', () => {
    render(<Tabs aria-label="Backtest sections" items={ITEMS} activation="manual" />)
    tab('Overview').focus()
    fireEvent.keyDown(tab('Overview'), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(tab('Trades'))
    expect(selected()).toEqual(['Overview'])
    // Enter/Space on a native <button> dispatch click; see the header note.
    fireEvent.click(tab('Trades'))
    expect(selected()).toEqual(['Trades'])
    expect(panelOf(tab('Trades'))).toHaveTextContent('trades body')
  })
})

describe('controlled use', () => {
  it('reports the requested tab and renders what the parent says', () => {
    const onValueChange = vi.fn()
    const { rerender } = render(
      <Tabs aria-label="S" items={ITEMS} value="trades" onValueChange={onValueChange} />,
    )
    expect(selected()).toEqual(['Trades'])
    fireEvent.click(tab('Signals'))
    expect(onValueChange).toHaveBeenCalledWith('signals')
    expect(selected()).toEqual(['Trades']) // parent has not moved yet
    rerender(<Tabs aria-label="S" items={ITEMS} value="signals" onValueChange={onValueChange} />)
    expect(selected()).toEqual(['Signals'])
  })

  it('works as a stateful pair with the parent', () => {
    function Harness() {
      const [v, setV] = useState<Id>('overview')
      return <><Tabs aria-label="S" items={ITEMS} value={v} onValueChange={setV} /><output>{v}</output></>
    }
    render(<Harness />)
    tab('Overview').focus()
    fireEvent.keyDown(tab('Overview'), { key: 'End' })
    expect(screen.getByRole('status')).toHaveTextContent('signals')
    expect(document.activeElement).toBe(tab('Signals'))
  })

  it('an unknown value still leaves one tab reachable by Tab', () => {
    render(<Tabs aria-label="S" items={ITEMS} value={'nope' as Id} />)
    expect(tabs().filter((t) => t.tabIndex === 0)).toHaveLength(1)
  })
})
