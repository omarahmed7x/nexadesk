import { cn } from '@/lib/cn';

export function Avatar({
  name,
  size = 'md',
  className
}: {
  name: string;
  size?: 'sm' | 'md';
  className?: string;
}): React.ReactElement {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('')
    .toUpperCase();

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex items-center justify-center rounded-full bg-primary-100 text-primary-700 font-semibold dark:bg-primary-900/50 dark:text-primary-200',
        size === 'sm' ? 'size-7 text-xs' : 'size-9 text-sm',
        className
      )}
    >
      {initials || '?'}
    </span>
  );
}
