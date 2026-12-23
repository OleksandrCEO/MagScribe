import { cn } from 'cn';
import { languageName, type Strings, type UiLang } from '@/i18n';
import { countCues } from '@/subtitles';
import type { Translation } from '@/useTranslations';

/** The one-line offer: retry a load that failed, ask for the model that is not there, pick the languages. */
export const StatusLink = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button
    type="button"
    className="w-fit text-[11px] underline underline-offset-2 opacity-90 hover:opacity-100"
    onClick={onClick}
  >
    {label}
  </button>
);

type RowProps = { name: string; status: string; failed?: boolean; onClick?: () => void };

/** A row of a list of results — a language, or a file — and where it is. Only a row with somewhere to go is a button. */
export const ListRow = ({ name, status, failed, onClick }: RowProps) => (
  <button
    type="button"
    disabled={onClick === undefined}
    className={cn(
      'flex w-full items-center justify-between gap-4 rounded-lg px-4 py-2.5 text-left text-[14px]',
      'transition-colors enabled:hover:bg-muted',
    )}
    onClick={onClick}
  >
    <span className="min-w-0 truncate" title={name}>
      {name}
    </span>
    <span
      className={cn('max-w-3/5 shrink-0 truncate text-[12.5px]', failed ? 'text-destructive' : 'text-muted-foreground')}
      title={failed ? status : undefined}
    >
      {status}
    </span>
  </button>
);

type ListProps = {
  s: Strings;
  lang: UiLang;
  className: string;
  original: string | null; // the subtitles' own language, null when nobody knows it
  subtitles: string;
  rows: string[];
  translations: Record<string, Translation>;
  onOriginal: () => void;
  onOpen: (code: string) => void;
  onPickLanguages: () => void;
};

/**
 * Like YouTube's own list of a video's languages: the original first, then one row per translation; a finished one
 * opens as its own .srt, the original goes back to the subtitles screen.
 */
export function TranslationList(props: ListProps) {
  const { s, lang, className, original, subtitles, rows, translations, onOriginal, onOpen, onPickLanguages } = props;
  return (
    <div className={className}>
      <ListRow
        name={original === null ? s.translation.original : languageName(original, lang)}
        status={`${s.translation.originalNote} · ${s.cues(countCues(subtitles))}`}
        onClick={onOriginal}
      />
      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 pt-8 text-[13.5px] text-muted-foreground">
          <span>{s.translation.noLanguages}</span>
          <StatusLink label={s.translation.pickLanguages} onClick={onPickLanguages} />
        </div>
      ) : (
        rows.map((code) => {
          const entry = translations[code];
          return (
            <ListRow
              key={code}
              name={languageName(code, lang)}
              status={
                entry === undefined
                  ? s.translation.none
                  : entry.state === 'done'
                    ? s.cues(countCues(entry.srt))
                    : entry.state === 'failed'
                      ? entry.error
                      : s.translation[entry.state]
              }
              failed={entry?.state === 'failed'}
              onClick={entry?.state === 'done' ? () => onOpen(code) : undefined}
            />
          );
        })
      )}
    </div>
  );
}
