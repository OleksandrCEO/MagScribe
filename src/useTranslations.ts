import { useState } from 'react';
import { toast } from 'sonner';
import type { Strings } from '@/i18n';
import { errorText } from '@/lib/utils';
import { languageName } from '@/settings';
import { TRANSLATE_LANGS, type TranslateMode } from '@/storage';
import { srtParts, translateSrt } from '@/subtitles';

// One language of the translations screen: waiting for its turn, with the engine, done, or refused.
export type Translation =
  | { state: 'queued' | 'running' }
  | { state: 'done'; srt: string }
  | { state: 'failed'; error: string };

// Languages translated at once. Each goes on its own, so one failure costs one language; more at once
// would only run into the API's rate limits or load the machine with CLI processes.
const TRANSLATE_AT_ONCE = 3;

type Options = {
  s: Strings;
  subtitles: string; // the .srt as it stands in the panel, edits included
  original: string | null; // the subtitles' own language, null when nobody knows it
  mode: TranslateMode;
  langs: string[]; // ticked for `pick`
  prompt: string;
  baseName: string; // what the files are saved as: `<baseName>.<code>.srt`
  // The window's one job: a number from `begin`, whose answer is whether a stop has come since; the progress to
  // show; and the end of it, which this calls only while no stop has come.
  work: { begin: () => () => boolean; show: (done: number, total: number) => void; end: () => void };
  onError: (error: unknown) => void;
};

/**
 * The translations of the subtitles, one per language in the YouTube way: which languages the settings ask for,
 * the run that translates them a few at a time on the summary engine, the one open in the panel, and the save of
 * them all. A stop is the window's (`work`); `dropUnfinished` is its half here.
 */
export function useTranslations({ s, subtitles, original, mode, langs, prompt, baseName, work, onError }: Options) {
  const [translations, setTranslations] = useState<Record<string, Translation>>({}); // keyed by language code
  const [openCode, setOpenCode] = useState<string | null>(null); // the language open on the translations screen

  // The languages the button translates into; the subtitles' own is skipped.
  const targets = (mode === 'all' ? TRANSLATE_LANGS : mode === 'pick' ? langs : []).filter(
    (code) => code !== original,
  );
  // Every row the list shows: the languages the settings ask for, and any finished before the settings changed.
  const rows = [...new Set([...targets, ...Object.keys(translations)])].filter((code) => code !== original);
  // The speech language is the original's own: a translation into it, left from another choice, is not offered.
  const done = Object.entries(translations).flatMap(([code, each]) =>
    each.state === 'done' && code !== original ? [{ code, srt: each.srt }] : [],
  );
  // What the settings ask for and is not done yet: never started, failed, or dropped by a stop.
  const missing = targets.filter((code) => translations[code]?.state !== 'done');
  const open = openCode === null ? undefined : translations[openCode];
  const openSrt = open?.state === 'done' ? open.srt : '';

  /** Every language on its own, a few at a time, on the summary engine; see `translateSrt` for one language. */
  const translate = async (codes: string[]): Promise<void> => {
    const parts = srtParts(subtitles);
    if (parts.flat().length === 0 || codes.length === 0) return;
    const queue = [...codes];
    let finished = 0;

    const stopped = work.begin();
    const queued: Record<string, Translation> = Object.fromEntries(codes.map((code) => [code, { state: 'queued' }]));
    setTranslations((current) => ({ ...current, ...queued }));
    work.show(0, codes.length);

    const worker = async (): Promise<void> => {
      while (!stopped()) {
        const code = queue.shift();
        if (code === undefined) return;
        setTranslations((current) => ({ ...current, [code]: { state: 'running' } }));
        const target = `Target language: ${languageName(code, 'en')} (${code})`;
        // A stop between two batches sends nothing more: the next request is refused before it goes out.
        const ask = (lines: string): Promise<string> =>
          stopped()
            ? Promise.reject(new Error('stopped'))
            : window.api.runAi('translate', `${target}\n\n${lines}`, prompt);
        let result: Translation;
        try {
          const srt = await translateSrt(parts, ask);
          result = srt === null ? { state: 'failed', error: s.error.translationBroken } : { state: 'done', srt };
        } catch (error) {
          result = { state: 'failed', error: errorText(error) };
        }
        if (stopped()) return; // stopped while the engine was writing: the answer is not wanted any more
        setTranslations((current) => ({ ...current, [code]: result }));
        finished += 1;
        work.show(finished, codes.length);
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(TRANSLATE_AT_ONCE, codes.length) }, worker));
    } finally {
      if (!stopped()) work.end(); // a stop has cleared the job and the unfinished languages itself
    }
  };

  /** Every finished language into one folder, named the way YouTube expects a subtitle track: `video.de.srt`. */
  const saveAll = async (): Promise<void> => {
    try {
      // The original goes with them, so one click hands over the whole set; without a known language it has no code.
      const saved = await window.api.saveFiles([
        { name: original === null ? `${baseName}.srt` : `${baseName}.${original}.srt`, text: subtitles },
        ...done.map(({ code, srt }) => ({ name: `${baseName}.${code}.srt`, text: srt })),
      ]);
      if (saved !== null) toast.success(s.toast.savedFiles(saved));
    } catch (error) {
      onError(error);
    }
  };

  return {
    translations,
    targets,
    rows,
    done,
    missing,
    openCode,
    open,
    openSrt,
    // The open one is closed on the way anywhere else, so the list is what comes back.
    setOpenCode,
    translate,
    saveAll,
    /** A stopped run keeps the finished languages and forgets the rest, so «Перекласти» offers them again. */
    dropUnfinished: (): void =>
      setTranslations((current) =>
        Object.fromEntries(
          Object.entries(current).filter(([, each]) => each.state === 'done' || each.state === 'failed'),
        ),
      ),
    /** The open translation, edited in the panel. */
    edit: (srt: string): void => {
      if (openCode !== null) setTranslations((current) => ({ ...current, [openCode]: { state: 'done', srt } }));
    },
    /** Another file, or another run of it: nothing translated is about it any more. */
    reset: (): void => {
      setTranslations({});
      setOpenCode(null);
    },
  };
}
