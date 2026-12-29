'use client';

import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** `side`: a full-height panel on the right, for settings and lists. */
  variant?: 'center' | 'side';
}

/** Modal window. The browser's own <dialog> handles focus, Escape and the page behind it. */
export default function Dialog({ open, onClose, title, children, variant = 'center' }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current!;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={`border-line bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/60 ${
        variant === 'side'
          ? 'my-0 ml-auto mr-0 h-dvh max-h-none w-full max-w-md border-l'
          : 'm-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl rounded-xl border'
      }`}
    >
      {open && (
        <div className="flex max-h-[inherit] min-h-full flex-col">
          <header className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-line bg-background py-2 pl-6 pr-3">
            <h2 id={titleId} className="text-lg">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="grid h-11 w-11 place-items-center rounded-lg text-fg-muted transition-colors duration-instant hover:bg-panel-raised hover:text-ink"
            >
              <X aria-hidden className="h-5 w-5" strokeWidth={1.8} />
            </button>
          </header>
          <div className="flex-1 px-6 py-6">{children}</div>
        </div>
      )}
    </dialog>
  );
}
