'use client'

import { memo } from 'react'
import { TabList, tabPanelProps } from '@/components/ui/Tabs'

const TIMEFRAMES = [
  ['1m', '1m'],
  ['5m', '5m'],
  ['15m', '15m'],
  ['1h', '1H'],
  ['4h', '4H'],
  ['1d', '1D'],
  ['1w', '1W'],
  ['1M', '1M'],
] as const

const BTC_TABS = [
  { id: 'chart', label: 'Chart' },
  { id: 'quant', label: 'Quant Lab' },
] as const
/** The panel of a tab. */
export const btcPanel = (id: (typeof BTC_TABS)[number]['id']) => tabPanelProps('page', BTC_TABS, id)

export interface BtcTabBarProps {
  activeTab: 'chart' | 'quant'
  onTabChange: (tab: 'chart' | 'quant') => void
  activeRange: string
  onRangeChange: (range: string) => void
}

function BtcTabBar({ activeTab, onTabChange, activeRange, onRangeChange }: BtcTabBarProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
      <TabList
        aria-label="Page sections"
        base="page"
        items={BTC_TABS}
        value={activeTab}
        onValueChange={onTabChange}
        listClassName="flex flex-wrap gap-1 bg-slate-900 rounded-lg p-1 border border-slate-800"
      />

      {activeTab === 'chart' && (
        <div className="flex flex-wrap gap-1 bg-slate-900 rounded-lg p-1 border border-slate-800">
          {TIMEFRAMES.map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => onRangeChange(val)}
              aria-pressed={activeRange === val}
              className={`px-2.5 py-1 text-[11px] rounded-md transition-all ${
                activeRange === val ? 'bg-slate-600 text-white' : 'text-slate-400 hover:text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default memo(BtcTabBar)
