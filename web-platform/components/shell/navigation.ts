import { FileText, Globe, Network, Newspaper, Sparkles, type LucideIcon } from 'lucide-react';
import { ROMANIA_ENABLED } from '@/lib/features';

export interface NavItem {
  href: string;
  label: string;
  Icon: LucideIcon;
}

/**
 * Application destinations, used by the navigation and the command palette. `/map` is left out
 * on purpose: the page is a "work in progress" banner.
 */
export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Today', Icon: Newspaper },
  { href: '/stories', label: 'Storylines', Icon: Network },
  { href: '/oracle', label: 'Ask Oracle', Icon: Sparkles },
  { href: '/insights', label: 'Insights', Icon: FileText },
  ...(ROMANIA_ENABLED ? [{ href: '/romania', label: 'Romania', Icon: Globe }] : []),
];
