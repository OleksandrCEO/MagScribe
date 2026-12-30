import { FileTextIcon, FileVideoIcon, RotateCcwIcon, UploadIcon } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { FileList, HoverButton, HoverClose } from '@/FileList';
import { kindOf } from '@/formats';
import type { Strings } from '@/i18n';
import type { SelectedFile } from '@/ipc';
import { entryKey, type HistoryEntry } from '@/storage';

type ZoneProps = {
  s: Strings;
  dragging: boolean; // a file is over the window: the zone lights up
  onChoose: () => void;
  // The files picked and not run yet, in the order a run takes them; null while the list steps aside.
  list: { files: SelectedFile[]; onChange: (files: SelectedFile[]) => void } | null;
  // How the run treats the files picked, a switch each, top to bottom; none while the list steps aside.
  options: Option[];
};

/** A switch under the file list. `nested` belongs to the one above it, which is what brings it up. */
export type Option = {
  label: string;
  hint: string;
  on: boolean;
  onChange: (on: boolean) => void;
  nested?: boolean;
};

/** Where files come in: the drop zone with its button, and under it the files picked so far. */
export function DropZone({ s, dragging, onChoose, list, options }: ZoneProps) {
  // The list scrolls once it runs out of window; the zone above it keeps its size.
  return (
    <div className={cn('flex w-120 max-w-full flex-col gap-3.5', list ? 'min-h-0' : 'shrink-0')}>
      <div
        className={cn(
          'flex shrink-0 flex-col items-center gap-4 rounded-2xl border border-dashed bg-background px-6 pt-10 pb-9',
          'text-center',
          'transition-colors',
          dragging && 'border-primary bg-primary/5',
        )}
      >
        <div className="flex size-10 items-center justify-center rounded-[10px] bg-muted text-muted-foreground">
          <UploadIcon className="size-5" strokeWidth={1.75} />
        </div>
        <div className="flex flex-col gap-1">
          <span className="font-medium">{s.ui.dropTitle}</span>
          <span className="text-[13px] text-muted-foreground">{s.ui.dropHint}</span>
        </div>
        <Button variant="outline" onClick={onChoose}>
          {s.ui.dropPick}
        </Button>
      </div>

      {list && <FileList s={s} files={list.files} onChange={list.onChange} />}
      {/* A section of its own under the list, every switch level with the first line of its label. */}
      {options.length > 0 && (
        <div className="mt-3.5 flex shrink-0 flex-col gap-4 px-3 text-[13px]">
          {options.map(({ label, hint, on, onChange, nested }) => (
            <label
              key={label}
              className={cn('flex cursor-pointer items-start justify-between gap-4', nested && 'pl-4')}
            >
              <span className="flex flex-col gap-0.5">
                <span>{label}</span>
                <span className="text-xs text-muted-foreground">{hint}</span>
              </span>
              <Switch checked={on} onCheckedChange={onChange} />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

type RecentProps = {
  s: Strings;
  history: HistoryEntry[];
  saved: string[]; // the keys of the entries whose texts are on disk
  current: SelectedFile[]; // the files on screen, whose entry stands out
  onOpen: (entry: HistoryEntry) => void;
  onRerun: (entry: HistoryEntry) => void;
  onForget: (entry: HistoryEntry) => void;
};

/**
 * The runs asked for, in the space between the drop zone and the pill. A run of several files is one row: the first
 * name, how many came with it, and every path in the tooltip. A text icon marks a run whose texts are kept: a click
 * opens those, and the run itself is a button of its own. It sits in a size container, whose height it fits into.
 */
export function RecentList({ s, history, saved, current, onOpen, onRerun, onForget }: RecentProps) {
  const kept = new Set(saved);
  return (
    <div className="flex flex-col gap-1 pt-7">
      <span className="px-3 text-[11.5px] leading-5 text-muted-foreground/70">{s.ui.recent}</span>
      {/* Five rows (h-8 and a gap), or as many whole ones as the container has room for under the heading: 3rem is the
          heading with its padding and gap, less the gap the last row has no use for. A scroll stops at a row, so none
          is ever left cut. The scrollbar shows only under the pointer. */}
      <div
        className={cn(
          'flex max-h-[min(11rem,round(down,100cqh-3rem,2.25rem)-0.25rem)] snap-y snap-mandatory flex-col gap-1',
          'overflow-y-auto scrollbar-inset scrollbar-on-hover',
        )}
      >
        {history.map((entry) => {
          const key = entryKey(entry);
          const media = kindOf(entry[0].name) === 'media';
          const Icon = kept.has(key) || !media ? FileTextIcon : FileVideoIcon;
          return (
            <div
              key={key}
              className="group flex h-8 shrink-0 snap-start items-center rounded-lg transition-colors hover:bg-muted/60"
            >
              <button
                type="button"
                title={entry.map(({ path }) => path).join('\n')}
                className={cn(
                  'flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left text-[13px]',
                  'group-hover:text-foreground',
                  key === entryKey(current) ? 'text-foreground' : 'text-muted-foreground',
                )}
                onClick={() => onOpen(entry)}
              >
                <Icon className={cn('size-3.5 shrink-0', !kept.has(key) && 'opacity-50')} strokeWidth={1.75} />
                <span className="truncate">
                  {entry[0].name}
                  {entry.length > 1 && <span className="text-muted-foreground">{s.ui.andMore(entry.length - 1)}</span>}
                </span>
              </button>
              {kept.has(key) && (
                <HoverButton label={media ? s.ui.rerun : s.ui.reopen} onClick={() => onRerun(entry)}>
                  <RotateCcwIcon className="size-3.5" />
                </HoverButton>
              )}
              <HoverClose label={s.ui.forget} className="mr-1.5" onClick={() => onForget(entry)} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
