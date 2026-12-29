import { BookOpen, HelpCircle, Plus, SlidersHorizontal, type LucideIcon } from 'lucide-react';

interface OracleHeaderProps {
  onGuide: () => void;
  onFilters: () => void;
  onNewSession: () => void;
  onSources: () => void;
  hasMessages: boolean;
  /** How many filters differ from the default. */
  filterCount: number;
}

function Tool({ Icon, label, onClick, className = '' }: { Icon: LucideIcon; label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-11 items-center gap-2 rounded-lg px-3 text-[0.9375rem] text-fg-muted transition-colors duration-instant hover:bg-panel-raised hover:text-ink ${className}`}
    >
      <Icon aria-hidden className="h-4 w-4" strokeWidth={1.8} />
      {label}
    </button>
  );
}

export function OracleHeader({ onGuide, onFilters, onNewSession, onSources, hasMessages, filterCount }: OracleHeaderProps) {
  return (
    <div role="toolbar" aria-label="Oracle" className="flex shrink-0 items-center overflow-x-auto border-b border-line px-1 py-1 md:px-5">
      <Tool Icon={SlidersHorizontal} label={filterCount ? `Filters (${filterCount})` : 'Filters'} onClick={onFilters} />
      <Tool Icon={HelpCircle} label="Guide" onClick={onGuide} />
      {hasMessages && (
        <>
          <Tool Icon={BookOpen} label="Sources" onClick={onSources} className="lg:hidden" />
          <Tool Icon={Plus} label="New" onClick={onNewSession} className="ml-auto" />
        </>
      )}
    </div>
  );
}
