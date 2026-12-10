/**
 * Isolates a run so it cannot reorder against the Arabic around it.
 *
 * `unicode-bidi: isolate` is the part that matters: it stops the surrounding bidirectional text
 * from reordering what is inside. The direction inside is a separate question, so callers pick it:
 * - `dir="ltr"` (default) for pure Latin/numeric runs such as a ticket number, a phone or a code.
 * - `dir="auto"` for anything Intl formats, because an Arabic date-time carries its own RLM marks
 *   and an Arabic AM/PM marker, and forcing LTR inside would break it apart.
 */
export function Isolate({
  children,
  className,
  dir = 'ltr'
}: {
  children: React.ReactNode;
  className?: string;
  dir?: 'ltr' | 'auto';
}): React.ReactElement {
  return (
    <span dir={dir} className={className} style={{ unicodeBidi: 'isolate' }}>
      {children}
    </span>
  );
}
