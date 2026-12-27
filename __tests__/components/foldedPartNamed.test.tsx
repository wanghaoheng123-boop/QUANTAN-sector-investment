// @vitest-environment jsdom
/** Q-279 — a button that opens a part of the page names that part only while it is there. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import ComplianceBanner from '@/components/ComplianceBanner'
import { DashboardGuide } from '@/components/DashboardGuide'
import { FrameworksTab } from '@/components/stock/quantlab/tabs/FrameworksTab'

// jsdom has no storage here; the guide remembers in it whether it was open.
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
afterEach(cleanup)

it.each([
  ['the notice at the foot', <ComplianceBanner key="b" />],
  ['the guide', <DashboardGuide key="g" pageKey="x" title="T" summary="S" sections={[{ title: 'A', body: 'B' }]} />],
  ['the frameworks', <FrameworksTab key="f" />],
])('%s', (_, element) => {
  render(element)
  const [button] = screen.getAllByRole('button')
  expect([button.getAttribute('aria-expanded'), button.getAttribute('aria-controls')]).toEqual(['false', null])
  fireEvent.click(button)
  expect(button.getAttribute('aria-expanded')).toBe('true')
  expect(document.getElementById(button.getAttribute('aria-controls')!)!.textContent).not.toBe('')
})
