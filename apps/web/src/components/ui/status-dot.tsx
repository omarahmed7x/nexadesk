import { cn } from '@/lib/cn';

export function StatusDot({
  state,
  className
}: {
  state: 'up' | 'down' | 'checking' | 'unknown';
  className?: string;
}): React.ReactElement {
  const colour =
    state === 'up'
      ? 'bg-success'
      : state === 'down'
        ? 'bg-danger'
        : state === 'checking'
          ? 'bg-warning animate-pulse'
          : 'bg-neutral-400';
  return <span aria-hidden="true" className={cn('inline-block size-2 rounded-full', colour, className)} />;
}
