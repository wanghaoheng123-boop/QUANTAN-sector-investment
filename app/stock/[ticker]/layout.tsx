import { yahooSymbolFromParam } from '@/lib/quant/yahooSymbol'
import { displayTicker } from '@/lib/tickerNormalize'

export async function generateMetadata({ params }: { params: Promise<{ ticker: string }> }) {
  // The spelling the page is headed with. Text that is no symbol is not repeated.
  const symbol = displayTicker((await params).ticker)
  return { title: yahooSymbolFromParam(symbol) ? symbol : 'Unknown symbol' }
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
