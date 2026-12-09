import { cn } from '@/lib/cn';

export function EmptyState({
  icon,
  title,
  body,
  action,
  className
}: {
  icon?: React.ReactNode;
  title: string;
  body?: string;
  action?: React.ReactNode;
  className?: string;
}): React.ReactElement {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 px-6 py-12 text-center', className)}>
      {icon && (
        <span className="mb-1 flex size-11 items-center justify-center rounded-full bg-surface-2 text-ink-muted">
          {icon}
        </span>
      )}
      <h3 className="text-md font-semibold text-ink">{title}</h3>
      {body && <p className="max-w-md text-sm text-ink-muted">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
