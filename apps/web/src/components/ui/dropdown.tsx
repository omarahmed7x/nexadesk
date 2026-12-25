import { useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

/** Small popover: closes on outside click and on Escape, keeps focus visible. */
export function Dropdown({
  trigger,
  children,
  align = 'end',
  className
}: {
  trigger: (props: { open: boolean; toggle: () => void; id: string; panelId: string }) => React.ReactNode;
  children: (props: { close: () => void }) => React.ReactNode;
  align?: 'start' | 'end';
  className?: string;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerId = useId();
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      {trigger({ open, toggle: () => setOpen((value) => !value), id: triggerId, panelId })}
      {open && (
        <div
          id={panelId}
          role="menu"
          className={cn(
            'absolute top-[calc(100%+6px)] z-20 min-w-52 rounded-lg border border-subtle bg-elevated p-1 shadow-lg',
            align === 'end' ? 'end-0' : 'start-0',
            className
          )}
        >
          {children({ close: () => setOpen(false) })}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  children,
  onSelect,
  active = false,
  disabled = false,
  icon
}: {
  children: React.ReactNode;
  onSelect?: () => void;
  active?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
}): React.ReactElement {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={active}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-base transition-colors',
        'hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50',
        active ? 'text-primary-700 dark:text-primary-200 font-medium' : 'text-ink-2'
      )}
    >
      {icon}
      <span className="flex-1">{children}</span>
      {active && <span className="text-primary-500">✓</span>}
    </button>
  );
}

export function MenuLabel({ children }: { children: React.ReactNode }): React.ReactElement {
  return <div className="px-2.5 py-1.5 text-xs font-medium text-ink-muted">{children}</div>;
}
