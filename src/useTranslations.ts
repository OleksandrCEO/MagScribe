import { useState } from 'react';
import { toast } from 'sonner';
import type { Strings } from '@/i18n';
import { errorText, inPool } from '@/lib/utils';
import { translateTargets, type TranslateMode } from '@/storage';
import { countCues, srtParts, TRANSLATE_AT_ONCE, translateInto } from '@/subtitles';

// One language of the translations screen: waiting for its turn, with the engine, done, or refused.
export type Translation =
  | { state: 'queued' | 'running' }
  | { state: 'done'; srt: string }
  | { state: 'failed'; error: string };

export type Translations = Record<string, Translation>; // keyed by language code

/** What a stopped run leaves: the languages it finished. The rest are forgotten, so «Перекласти» offers them again. */
export const finishedOnly = (translations: Translations): Translations =>
  Object.fromEntries(
    Object.entries(translations).filter(([, each]) => each.state === 'done' || each.state === 'failed'),
  );

type Options = {
  s: Strings;
  // The translations of the file on screen, kept with its other results. The setter stays with that file, so a run
  // goes on writing there after another one is opened.
  translations: Translations;
  setTranslations: (change: (current: Translations) => Translations) => void;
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
 * them all. A stop is the window's (`work`), and `finishedOnly` is what it leaves here.
 */
export function useTranslations(options: Options) {
  const { s, translations, setTranslations, subtitles, original, mode, langs, prompt, baseName, work, onError } = options;
  const [openCode, setOpenCode] = useState<string | null>(null); // the language open on the translations screen

  // The languages the button translates into; the subtitles' own is skipped.
  const targets = translateTargets(mode, langs, original);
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

  /** Every language on its own, a few at a time, on the summary engine; see `translateInto` for one language. */
  const translate = async (codes: string[]): Promise<void> => {
    const parts = srtParts(subtitles);
    if (countCues(subtitles) === 0 || codes.length === 0) return;
    let finished = 0;

    const stopped = work.begin();
    const queued: Translations = Object.fromEntries(codes.map((code) => [code, { state: 'queued' }]));
    setTranslations((current) => ({ ...current, ...queued }));
    work.show(0, codes.length);

    // A stop between two batches sends nothing more: the next request is refused before it goes out.
    const run = (input: string): Promise<string> =>
      stopped() ? Promise.reject(new Error('stopped')) : window.api.runAi('translate', input, prompt);
    const one = async (code: string): Promise<void> => {
      setTranslations((current) => ({ ...current, [code]: { state: 'running' } }));
      let result: Translation;
      try {
        const srt = await translateInto(parts, code, run);
        result = srt === null ? { state: 'failed', error: s.error.translationBroken } : { state: 'done', srt };
      } catch (error) {
        result = { state: 'failed', error: errorText(error) };
      }
      if (stopped()) return; // stopped while the engine was writing: the answer is not wanted any more
      setTranslations((current) => ({ ...current, [code]: result }));
      finished += 1;
      work.show(finished, codes.length);
    };

    try {
      await inPool(codes, TRANSLATE_AT_ONCE, one, stopped);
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
    /** The open translation, edited in the panel. */
    edit: (srt: string): void => {
      if (openCode !== null) setTranslations((current) => ({ ...current, [openCode]: { state: 'done', srt } }));
    },
  };
}
