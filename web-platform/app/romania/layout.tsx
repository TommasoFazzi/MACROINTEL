import { notFound } from 'next/navigation';
import { ROMANIA_ENABLED } from '@/lib/features';

export default function RomaniaLayout({ children }: { children: React.ReactNode }) {
  if (!ROMANIA_ENABLED) notFound();
  return children;
}
