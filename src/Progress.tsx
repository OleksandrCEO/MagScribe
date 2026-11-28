import { XIcon } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';

/** One block above the pill for every long wait; `value` is undefined for stages that have no percentage. */
export type Bar = { label: string; value?: number };

type Props = {
  bar: Bar;
  // The cross beside the percentage: a stop of the job, or the model's download called off. None when neither is.
  cancel?: { label: string; onClick: () => void };
};

/** The label, the percentage and the bar itself, or a short bar crossing the track when there is no percentage. */
export function Progress({ bar, cancel }: Props) {
  return (
    <div className="absolute bottom-23 left-1/2 flex w-110 max-w-[calc(100%-3rem)] -translate-x-1/2 flex-col gap-2">
      <div className="flex items-center justify-between gap-4 text-[12.5px] text-muted-foreground">
        <span>{bar.label}</span>
        <div className="flex items-center gap-2.5">
          {bar.value !== undefined && (
            <b className="font-medium text-foreground tabular-nums">{Math.round(bar.value)} %</b>
          )}
          {cancel && (
            <Button
              variant="ghost"
              size="icon-xs"
              title={cancel.label}
              aria-label={cancel.label}
              className="-my-1 size-5.5 rounded-[6px] text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
              onClick={cancel.onClick}
            >
              <XIcon className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={bar.label}
        {...(bar.value !== undefined && {
          'aria-valuenow': Math.round(bar.value),
          'aria-valuetext': `${Math.round(bar.value)} %`,
        })}
      >
        {bar.value === undefined ? (
          // No percentage to promise: a short bar crossing the track, instead of a full one that looks done.
          <div className="h-full w-2/5 animate-indeterminate rounded-full bg-foreground" />
        ) : (
          <div
            className={cn(
              'relative h-full overflow-hidden rounded-full bg-foreground transition-[width]',
              'after:absolute after:inset-0 after:animate-sheen after:bg-linear-to-r',
              'after:from-transparent after:via-white/35 after:to-transparent',
            )}
            style={{ width: `${bar.value}%` }}
          />
        )}
      </div>
    </div>
  );
}
