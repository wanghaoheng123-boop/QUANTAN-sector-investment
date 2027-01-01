import { getSectorBySlug } from '@/lib/sectors'

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const sector = getSectorBySlug((await params).slug)
  return { title: sector ? `${sector.name} Sector` : 'Page not found' }
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
