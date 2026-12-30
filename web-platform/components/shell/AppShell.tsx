'use client';

import './app.css';
import HoverLink from '@/components/ui/HoverLink';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import Mark from '@/components/ui/Mark';
import CommandPalette from './CommandPalette';
import LookToggle from './LookToggle';
import { NAV_ITEMS } from './navigation';

/**
 * Persistent shell for the application routes (everything that isn't the marketing landing):
 * a top bar with the destinations by name; on phones they move to a tab bar at the bottom.
 */

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

type AppShellProps = {
  children: ReactNode;
  /** Routes that manage their own scrolling (`/oracle`, `/stories`) get exactly the free height. */
  fullBleed?: boolean;
};

export default function AppShell({ children, fullBleed = false }: AppShellProps) {
  const pathname = usePathname();
  const [paletteOpen, setPaletteOpen] = useState(false);

  return (
    <div className="app-shell min-h-dvh">
      <a
        href="#content"
        className="fixed left-4 top-0 z-[210] -translate-y-full rounded-b-lg bg-primary px-4 py-3 text-sm font-semibold text-on-accent focus:translate-y-0"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-50 flex h-[var(--bar-h)] items-center gap-6 bg-chrome px-4 md:px-8">
        <HoverLink href="/" aria-label="MACROINTEL home page" className="group flex items-center gap-2.5 font-bold tracking-[0.04em] text-ink">
          <Mark className="h-7 w-7 transition-transform duration-fast group-hover:scale-110" />
          <span>
            MACRO<span className="text-dot">INTEL</span>
          </span>
        </HoverLink>
        <nav aria-label="Main" className="hidden h-full gap-6 md:flex">
          {NAV_ITEMS.map(({ href, label }) => {
            const active = isActive(pathname, href);
            return (
              <HoverLink
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`flex h-full items-center border-y-[3px] border-t-transparent transition-colors duration-instant hover:text-ink ${
                  active ? 'border-b-dot text-ink' : 'border-b-transparent text-fg-muted hover:border-b-edge'
                }`}
              >
                {label}
              </HoverLink>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2 md:gap-4">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-haspopup="dialog"
            className="flex min-h-9 items-center gap-2 rounded-lg px-2.5 text-sm text-fg-muted transition-colors duration-instant hover:bg-panel-raised hover:text-ink lg:border lg:border-line"
          >
            <Search aria-hidden className="h-4 w-4" strokeWidth={1.8} />
            <span className="sr-only lg:not-sr-only">Search</span>
            <kbd aria-hidden className="ml-3 hidden font-sans text-sm text-fg-subtle lg:inline">
              ⌘K
            </kbd>
          </button>
          <LookToggle />
        </div>
      </header>

      <div
        id="content"
        tabIndex={-1}
        className={`outline-none ${fullBleed ? 'h-[var(--app-h)] overflow-hidden' : 'pb-[var(--tabbar-h)]'}`}
      >
        {children}
      </div>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-50 flex h-[var(--tabbar-h)] items-start gap-1 border-t border-line bg-chrome px-2 pt-1 md:hidden"
      >
        {NAV_ITEMS.map(({ href, label, Icon }) => {
          const active = isActive(pathname, href);
          return (
            <HoverLink
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-lg text-xs font-medium ${
                active ? 'text-ink' : 'text-fg-muted'
              }`}
            >
              <Icon aria-hidden className={`h-5 w-5 ${active ? 'text-dot' : ''}`} strokeWidth={active ? 2.2 : 1.8} />
              {label}
            </HoverLink>
          );
        })}
      </nav>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
