// @vitest-environment jsdom
/**
 * Q-265 — on a phone a tap on an "i" opened the explanation and closed it again: the mouseenter and the focus of
 * the tap opened it, and its click toggled it. The events below come in the order in which a browser sends them.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MetricTooltip } from '@/components/MetricTooltip'

const icon = (name = 'Explain Win Rate') => screen.getByRole('button', { name })
const shown = () => screen.queryByRole('tooltip')
const mouse = { pointerType: 'mouse' }, touch = { pointerType: 'touch' }

/** What follows the pointer events of a tap and of a mouse click. Safari gives a pressed button no focus. */
let safari = false
function press(el: Element) {
  fireEvent.mouseDown(el)
  const target = el.closest<HTMLElement>('button, [tabindex]')
  if (!safari) act(() => { if (target) target.focus(); else (document.activeElement as HTMLElement | null)?.blur() })
  fireEvent.mouseUp(el)
  return fireEvent.click(el, { detail: 1 }) // The keyboard's click has 0.
}
function tap(el: Element) {
  fireEvent.pointerOver(el, touch); fireEvent.pointerEnter(el, touch); fireEvent.pointerDown(el, touch)
  fireEvent.pointerUp(el, touch); fireEvent.pointerOut(el, touch); fireEvent.pointerLeave(el, touch)
  fireEvent.mouseOver(el); fireEvent.mouseEnter(el)
  press(el)
}
const enter = (el: Element) => { fireEvent.pointerEnter(el, mouse); fireEvent.mouseEnter(el) }
const leave = (el: Element, to: Element = document.body) => { fireEvent.pointerLeave(el, { ...mouse, relatedTarget: to }); fireEvent.mouseLeave(el, { relatedTarget: to }) }
const click = (el: Element) => { fireEvent.pointerDown(el, mouse); fireEvent.pointerUp(el, mouse); press(el) }

afterEach(() => { cleanup(); vi.restoreAllMocks(); safari = false })

describe('MetricTooltip — how it opens and closes (Q-265)', () => {
  beforeEach(() => { render(<><MetricTooltip metricKey="winRate" /><p>elsewhere</p></>) })

  it.each([['Chrome', false], ['Safari', true]])('a tap opens it, a second tap closes it, a third opens it: %s', (_name, is) => {
    safari = is
    for (const open of [true, false, true]) { tap(icon()); expect(shown() !== null).toBe(open) }
    expect(shown()).toHaveTextContent('Share of closed trades')
  })

  it.each([['Chrome', false], ['Safari', true]])('a tap elsewhere closes it; a tap on the text does not: %s', (_name, is) => {
    safari = is
    tap(icon())
    tap(screen.getByText(/Share of closed trades/))
    expect(shown()).not.toBeNull()
    tap(screen.getByText('elsewhere'))
    expect(shown()).toBeNull()
  })

  it('a mouse opens it by pointing, a click leaves it open, and it closes when the mouse leaves', () => {
    enter(icon())
    expect(shown()).not.toBeNull()
    click(icon())
    expect(shown()).not.toBeNull()
    leave(icon())
    expect(shown()).toBeNull()
  })

  it('the mouse can move onto the text', () => {
    enter(icon())
    leave(icon(), shown()!)
    expect(shown()).not.toBeNull()
    leave(shown()!)
    expect(shown()).toBeNull()
  })

  it('a swipe that starts on the icon opens nothing, and the keyboard still works after it', () => {
    fireEvent.pointerDown(icon(), touch)
    fireEvent.pointerCancel(icon(), touch)
    expect(shown()).toBeNull()
    act(() => { icon().focus() })
    expect(shown()).not.toBeNull()
    fireEvent.click(icon())
    expect(shown()).toBeNull()
  })

  it('a click without a pointer, as some screen readers send it, opens and closes it after a tap too', () => {
    tap(icon())
    for (const open of [false, true, false]) { fireEvent.click(icon(), { detail: 1 }); expect(shown() !== null).toBe(open) }
  })

  it('Enter closes what a tap has opened', () => {
    tap(icon())
    fireEvent.click(icon())
    expect(shown()).toBeNull()
  })

  it('a mouse button that is released elsewhere does not swallow the next Enter', () => {
    enter(icon())
    fireEvent.pointerDown(icon(), mouse)
    leave(icon())
    act(() => { icon().focus() })
    fireEvent.click(icon())
    expect(shown()).toBeNull()
  })

  it.each(['Escape', 'Tab'])('after a click on the text %s goes on from the icon', (key) => {
    tap(icon())
    tap(screen.getByText(/Share of closed trades/))
    expect(shown()).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' }) // Reads on.
    expect(shown()).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key })
    expect(icon()).toHaveFocus()
    // The browser then moves the focus itself, and leaving the icon closes the text.
    expect(shown() === null).toBe(key === 'Escape')
  })

  it('Escape does not take the focus from another place', () => {
    enter(icon())
    act(() => { screen.getByText('elsewhere').focus() })
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect([shown(), document.activeElement === icon()]).toEqual([null, false])
  })

  it('it closes when the keyboard moves on from the text', () => {
    tap(icon())
    tap(screen.getByText(/Share of closed trades/))
    act(() => { (document.activeElement as HTMLElement).blur() })
    expect(shown()).toBeNull()
  })

  it('the keyboard opens it by focus, Enter closes and opens it, Escape closes it, and leaving closes it', () => {
    act(() => { icon().focus() })
    expect(shown()).not.toBeNull()
    expect(icon()).toHaveAccessibleDescription(/Share of closed trades/)
    fireEvent.click(icon())
    expect(shown()).toBeNull()
    fireEvent.click(icon())
    expect(shown()).not.toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(shown()).toBeNull()
    fireEvent.click(icon())
    act(() => { icon().blur() })
    expect(shown()).toBeNull()
  })
})

describe('MetricTooltip — where it stands (Q-265)', () => {
  /** An icon at (x, y), an explanation of 288 by `height`, in a window of 375 by 800. */
  function at(x: number, y: number, height = 300) {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(375)
    vi.stubGlobal('innerHeight', 800)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.matches('button') ? new DOMRect(x, y, 14, 14) : new DOMRect(0, 0, 288, height)
    })
    render(<MetricTooltip metricKey="winRate" />)
    tap(icon())
    const { left, top, maxHeight } = shown()!.style
    return [left, top, maxHeight].map(parseFloat)
  }
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['in the middle: centred, above', 180, 500, 300, [43, 200, 492]],
    ['at the left edge', 4, 500, 300, [8, 200, 492]],
    ['at the right edge', 355, 500, 300, [79, 200, 492]],
    ['no room above: below', 180, 100, 300, [43, 114, 678]],
    ['too high for both sides: the roomier one, cut to it', 180, 300, 700, [43, 314, 478]],
    ['too high, more room above', 180, 600, 700, [43, 8, 592]],
  ])('%s', (_name, x, y, height, place) => expect(at(x, y, height)).toEqual(place))

  it('follows the page when that is scrolled, and stays when its own text is', () => {
    at(180, 500)
    const box = shown()!
    const rect = vi.mocked(Element.prototype.getBoundingClientRect)
    rect.mockImplementation(function (this: Element) { return this.matches('button') ? new DOMRect(180, 450, 14, 14) : new DOMRect(0, 0, 288, 300) })
    fireEvent.scroll(box.firstElementChild!)
    expect(box.style.top).toBe('200px')
    fireEvent.scroll(document)
    expect(box.style.top).toBe('150px')
  })

  it('keeps the place in a long text when the page is scrolled or the window changes', () => {
    at(180, 300, 700)
    const box = shown()!, text = box.firstElementChild!
    // A swipe on the text scrolls the text alone. (That it can be scrolled was tried in a browser: jsdom has no layout.)
    expect(text).toHaveClass('min-h-0', 'overflow-y-auto', 'overscroll-contain')
    // A browser puts the text back to its start when there is nothing to scroll for a moment.
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      if (this === box && !box.style.maxHeight) text.scrollTop = 0
      return this.matches('button') ? new DOMRect(180, 200, 14, 14) : new DOMRect(0, 0, 288, 700)
    })
    for (const [target, event] of [[document, 'scroll'], [window, 'resize']] as const) {
      text.scrollTop = 60
      box.style.top = ''
      fireEvent(target, new Event(event))
      expect([box.style.top, box.style.maxHeight, text.scrollTop]).toEqual(['214px', '578px', 60])
    }
  })

  it('a text that was cut gets its full height again when there is room', () => {
    at(180, 600, 700)
    const box = shown()!
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      return this.matches('button') ? new DOMRect(180, 750, 14, 14) : new DOMRect(0, 0, 288, Math.min(700, parseFloat(box.style.maxHeight) || Infinity))
    })
    fireEvent.scroll(document)
    expect([box.style.top, box.style.maxHeight]).toEqual(['50px', '742px'])
  })

  it('a tap does not follow the link around the icon', () => {
    render(<a href="#there"><MetricTooltip metricKey="winRate" /></a>)
    fireEvent.pointerDown(icon(), touch)
    expect(press(icon())).toBe(false) // preventDefault was called.
    expect(shown()).not.toBeNull()
  })

  it('is not a part of the box around the icon, which would cut it off or give it capitals', () => {
    const { container } = render(<div className="overflow-hidden uppercase"><MetricTooltip metricKey="winRate" /></div>)
    tap(icon())
    expect(container.contains(shown())).toBe(false)
  })

  it('a click on the text does not reach the card or the table header around the icon', () => {
    const outer = vi.fn()
    render(<div onClick={outer}><MetricTooltip metricKey="winRate" /></div>)
    tap(icon())
    tap(screen.getByText(/Share of closed trades/))
    expect(outer).not.toHaveBeenCalled()
  })
})
