/**
 * What the window keeps in localStorage: the plain settings, the edited prompts, the translation languages and the
 * history. No React and no electron: the window, the command line's hidden one (same origin, so the same choices)
 * and `storage.test.ts` read it.
 */
import { kindOf } from './formats.ts';
import type { SelectedFile } from './ipc';
import { DEFAULT_PROMPTS, PROMPT_FIELDS, type Prompts } from './prompts.ts';

// Read by the window and by the command line's hidden one, which shares the origin and so the person's choices.
export const LANG_KEY = 'lang';
export const MODEL_KEY = 'model';
export const SETUP_KEY = 'setup';

// localStorage is keyed per origin and survives restarts. It can still throw (blocked storage), and a setting
// that does not come back is not worth an error on screen.
export const readSetting = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  try {
    const saved = localStorage.getItem(key);
    return allowed.some((value) => value === saved) ? (saved as T) : fallback;
  } catch {
    return fallback;
  }
};

export const writeSetting = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // see above: a setting that does not survive a restart is not an error
  }
};

/** Free text, unlike the settings above it, so there is no list of allowed values to check against. */
const readStored = (key: string, fallback: string): string => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};

export const readPrompts = (): Prompts =>
  Object.fromEntries(
    PROMPT_FIELDS.map(({ task, key }) => [task, readStored(key, DEFAULT_PROMPTS[task])]),
  ) as Prompts;

export const writePrompts = (prompts: Prompts): void => {
  for (const { task, key } of PROMPT_FIELDS) writeSetting(key, prompts[task]);
};

/**
 * What the subtitles can be translated into: the languages of a typical YouTube translation list, codes as YouTube
 * takes them for a subtitle track. More can be added here; a stored choice keeps working, since it is filtered by it.
 */
export const TRANSLATE_LANGS = [
  'en', 'uk', 'ru', 'es', 'pt', 'fr', 'de', 'it', 'pl', 'nl', 'sv', 'no', 'da', 'fi', 'is', 'cs', 'tr', 'ar', 'hi',
  'id', 'ja', 'ko', 'zh-Hans',
];

// Every language on the list, the ones ticked below it, or off. Every language is the default: the button is
// there to save a routine, so the fewest clicks give the fullest result.
export const TRANSLATE_MODES = ['all', 'pick', 'off'] as const;
export type TranslateMode = (typeof TRANSLATE_MODES)[number];
export const TRANSLATE_MODE_KEY = 'translate.mode';
const TRANSLATE_KEY = 'translate.langs';

/** The languages ticked for `pick`, in the list's own order; all of them until something was unticked. */
export const readTranslateLangs = (): string[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(TRANSLATE_KEY) ?? 'null');
    return Array.isArray(saved) ? TRANSLATE_LANGS.filter((code) => saved.includes(code)) : TRANSLATE_LANGS;
  } catch {
    return TRANSLATE_LANGS;
  }
};

export const writeTranslateLangs = (codes: string[]): void => writeSetting(TRANSLATE_KEY, JSON.stringify(codes));

const HISTORY_KEY = 'history';
// Shown or hidden; the runs are recorded either way. The stored words stay `on`/`off`, so a saved choice still reads.
export const HISTORY_MODES = ['on', 'off'] as const;
export const HISTORY_MODE_KEY = 'history.mode';
const HISTORY_SIZE = 5;

const isSelectedFile = (value: unknown): value is SelectedFile => {
  if (typeof value !== 'object' || value === null) return false;
  const { path, name, size } = value as Record<string, unknown>;
  return typeof path === 'string' && typeof name === 'string' && typeof size === 'number';
};

/** One entry of the history: the files of one run, in their order; a single file is a list of one. */
export type HistoryEntry = SelectedFile[];

/** What tells two entries apart: the same files in the same order are the same entry. */
export const entryKey = (files: SelectedFile[]): string => files.map(({ path }) => path).join('\n');

/** The runs «Транскрибувати» was pressed on, newest first. Only what was asked for, not what was dropped. */
export const readHistory = (): HistoryEntry[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    // A single file stored before batches were a thing is a run of one. A file from before the format check could
    // be anything; it would only be refused on a click.
    return saved
      .map((entry: unknown) => (Array.isArray(entry) ? entry : [entry]))
      .filter((files) => files.length > 0 && files.every((file) => isSelectedFile(file) && kindOf(file.name) !== null))
      .slice(0, HISTORY_SIZE);
  } catch {
    return [];
  }
};

/** The run on top of the history, once: the same files again move their entry up instead of adding a row. */
export const withRecent = (history: HistoryEntry[], files: SelectedFile[]): HistoryEntry[] =>
  [files, ...history.filter((entry) => entryKey(entry) !== entryKey(files))].slice(0, HISTORY_SIZE);

export const writeHistory = (entries: HistoryEntry[]): void => writeSetting(HISTORY_KEY, JSON.stringify(entries));
