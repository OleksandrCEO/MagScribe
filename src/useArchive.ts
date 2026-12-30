import { useEffect, useRef, useState } from 'react';
import type { Result, Saved } from '@/archive';
import { finishedOnly } from '@/useTranslations';
import type { Language } from '@/transcribe';

const SETTLE_MS = 500; // typing in the panel changes the results on every key

type Options = {
  results: Result[];
  language: Language;
  on: boolean; // whether the settings ask to keep runs
  onError: (error: unknown) => void;
};

/**
 * Keeps the run on screen on disk while it has a history entry (`keepAs`): its texts once a file is done, and every
 * later change — an edit, a summary, the chapters, a translation. `flush` writes what is still waiting; call it before the results
 * are cleared.
 */
export function useArchive({ results, language, on, onError }: Options) {
  // The entry on screen, null for results of no run. `asOpened` are results that came off the disk: they are written
  // only once they change, so opening a file again does not wipe what was made out of it before.
  const [entry, setEntry] = useState<{ key: string; asOpened?: Result[] } | null>(null);
  const waiting = useRef<(() => void) | null>(null);

  const flush = (): void => {
    waiting.current?.();
    waiting.current = null;
  };

  useEffect(() => {
    if (!on || entry === null || results === entry.asOpened || !results.some(({ ready }) => ready)) return;
    const { key } = entry;
    const run: Saved = {
      language,
      results: results.map((each) => ({ ...each, translations: finishedOnly(each.translations) })),
    };
    waiting.current = () => void window.api.saveTranscript(key, run).catch(onError);
    const timer = setTimeout(flush, SETTLE_MS);
    return () => clearTimeout(timer);
    // onError is a new function on every render; only the results and where they go decide a write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results, language, on, entry]);

  // Closing the window right after an edit.
  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);

  return { keepAs: setEntry, flush };
}
