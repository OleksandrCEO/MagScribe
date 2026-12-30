import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { FileVideoIcon, GripVerticalIcon, XIcon } from 'lucide-react';
import { cn } from 'cn';
import { formatSize, type Strings } from '@/i18n';
import type { SelectedFile } from '@/ipc';

type HoverProps = { label: string; className?: string; onClick: () => void };

/** A grey icon, white under the pointer, shown only while the pointer is on its row (the row carries `group`). */
export const HoverButton = ({ label, className, onClick, children }: HoverProps & { children: ReactNode }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    className={cn(
      'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0',
      'transition-opacity group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100',
      className,
    )}
    onClick={onClick}
  >
    {children}
  </button>
);

export const HoverClose = (props: HoverProps) => (
  <HoverButton {...props}>
    <XIcon className="size-3.5" />
  </HoverButton>
);

const moved = <T,>(list: T[], from: number, to: number): T[] => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

// `step` is one row and the gap under it, `height` the row alone, both measured when the drag starts: every row is
// as tall as the first. `y` is where the pointer is now, and `scroll` where the list was scrolled at the start: the
// wheel may scroll it mid-drag, and the row has to stay under the pointer.
type Drag = {
  from: number;
  to: number;
  dy: number;
  startY: number;
  y: number;
  scroll: number;
  step: number;
  height: number;
};

type Props = { s: Strings; files: SelectedFile[]; onChange: (files: SelectedFile[]) => void };

/**
 * The picked files, in the order a run takes them. With more than one, a row is dragged into place: it follows
 * the pointer, the rows it passes slide out of its way, and a dimmed slot shows where it will land.
 */
export function FileList({ s, files, onChange }: Props) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const refocus = useRef<string | null>(null); // the row Alt+arrow moved: moving its node in the DOM drops focus
  const sortable = files.length > 1;

  useEffect(() => {
    if (refocus.current === null) return;
    list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(refocus.current)}"]`)?.focus();
    refocus.current = null;
  }, [files]);

  const begin = (event: PointerEvent<HTMLDivElement>, index: number): void => {
    // The × is a button of its own; a drag starting on it would swallow its click.
    if (!sortable || event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    const [first, second] = Array.from(list.current?.children ?? []) as HTMLElement[];
    if (first === undefined || second === undefined) return;
    const step = second.offsetTop - first.offsetTop;
    event.currentTarget.setPointerCapture(event.pointerId);
    const [y, scroll] = [event.clientY, scroller.current?.scrollTop ?? 0];
    setDrag({ from: index, to: index, dy: 0, startY: y, y, scroll, step, height: first.offsetHeight });
  };

  /** Moves the dragged row to the pointer at `y`, counting what the list has scrolled since the drag began. */
  const follow = (y: number): void => {
    if (drag === null) return;
    const dy = y - drag.startY + (scroller.current?.scrollTop ?? 0) - drag.scroll;
    const to = Math.min(files.length - 1, Math.max(0, drag.from + Math.round(dy / drag.step)));
    setDrag({ ...drag, y, dy, to });
  };

  // Both at once: the rows are at their new places in the same frame their shifts are dropped, so nothing jumps.
  const end = (): void => {
    if (drag !== null && drag.to !== drag.from) onChange(moved(files, drag.from, drag.to));
    setDrag(null);
  };

  const nudge = (event: KeyboardEvent<HTMLDivElement>, index: number): void => {
    if (!sortable || !event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const to = index + (event.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= files.length) return;
    refocus.current = files[index].path;
    onChange(moved(files, index, to));
  };

  // How far a row that is not dragged moves aside: one step towards the slot the dragged row left behind.
  const shift = (index: number): number => {
    if (drag === null || index === drag.from) return 0;
    if (drag.from < index && index <= drag.to) return -drag.step;
    if (drag.to <= index && index < drag.from) return drag.step;
    return 0;
  };

  return (
    // As tall as the window leaves it (the screen's flex column shrinks it), then it scrolls.
    <div ref={scroller} className="min-h-0 overflow-y-auto scrollbar-inset" onScroll={() => follow(drag?.y ?? 0)}>
      <div ref={list} className="relative flex flex-col gap-1.5">
        {files.map((file, index) => {
          const dragged = drag?.from === index;
          return (
            <div
              key={file.path}
              data-path={file.path}
              tabIndex={sortable ? 0 : undefined}
              title={sortable ? `${file.path}\n${s.ui.reorder}` : file.path}
              className={cn(
                'group relative flex items-center gap-3 rounded-[10px] border bg-background px-3 py-2',
                sortable && 'cursor-grab touch-none select-none',
                dragged
                  ? 'z-10 cursor-grabbing shadow-lg ring-1 ring-border'
                  : drag && 'transition-transform duration-200',
              )}
              style={{ transform: `translateY(${dragged ? drag.dy : shift(index)}px)` }}
              onPointerDown={(event) => begin(event, index)}
              onPointerMove={(event) => follow(event.clientY)}
              onPointerUp={end}
              onPointerCancel={end}
              onKeyDown={(event) => nudge(event, index)}
            >
              {sortable ? (
                <GripVerticalIcon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              ) : (
                <FileVideoIcon className="size-4.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              )}
              <span className="min-w-0 truncate text-[13.5px] font-medium">{file.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{formatSize(file.size, s)}</span>
              <HoverClose
                label={s.ui.unpick}
                className="-mr-1 ml-auto"
                onClick={() => onChange(files.filter(({ path }) => path !== file.path))}
              />
            </div>
          );
        })}
        {drag && (
          // Where the row lands. Absolute, so it takes no room of its own: the rows around it already make room.
          <div
            aria-hidden
            className={cn(
              'pointer-events-none absolute inset-x-0 rounded-[10px] border border-dashed bg-muted/40',
              'transition-[top] duration-200',
            )}
            style={{ top: drag.to * drag.step, height: drag.height }}
          />
        )}
      </div>
    </div>
  );
}
