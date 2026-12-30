/**
 * What the window keeps in localStorage: the plain settings, the edited prompts, the translation languages and the
 * history. No React and no electron: the window, the command line's hidden one and `storage.test.ts` read it.
 *
 * The command line runs next to the window, in a process of its own whose localStorage starts empty: Chromium keeps
 * the window's locked. So every write hands main the whole set, main keeps it as settings.json, and a command-line
 * run starts from that copy (see headless.ts).
 */
import { kindOf } from './formats.ts';
import type { SelectedFile } from './ipc';
import { DEFAULT_PROMPTS, PROMPT_FIELDS, type Prompts } from './prompts.ts';

// Read by the window and by the command line's hidden one, which starts from a copy of the window's settings.
export const LANG_KEY = 'lang';
export const MODEL_KEY = 'model';
export const SETUP_KEY = 'setup';
export const SPEAKERS_KEY = 'speakers'; // 'on' names the voices in a run's text, see withSpeakers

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
  mirrorSettings();
};

const HISTORY_KEY = 'history';

// What settings.json may hold: a setting is short, a prompt is at most MAX_PROMPT.
const MAX_SETTINGS = 1 << 20;

/** Every setting the window holds, as one map; not the history, which grows and which the command line never reads. */
export const settingsSnapshot = (): Record<string, string> => {
  const all: Record<string, string> = {};
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null && key !== HISTORY_KEY) all[key] = localStorage.getItem(key) ?? '';
    }
  } catch {
    // blocked storage: there is nothing to hand over
  }
  return all;
};

/** Hands main the whole set for settings.json. Without the bridge (the tests) there is no one to hand it to. */
export const mirrorSettings = (): void => {
  try {
    window.api.mirrorSettings(settingsSnapshot());
  } catch {
    // no bridge
  }
};

/** A settings map that crossed a boundary — the bridge, or settings.json from disk; null when it is not one. */
export const parseSettings = (raw: unknown): Record<string, string> | null => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const entries = Object.entries(raw);
  if (!entries.every(([, value]) => typeof value === 'string')) return null;
  const size = entries.reduce((total, [key, value]) => total + key.length + (value as string).length, 0);
  if (size > MAX_SETTINGS) return null;
  return Object.fromEntries(entries) as Record<string, string>;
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

export const readTranslateMode = (): TranslateMode => readSetting(TRANSLATE_MODE_KEY, TRANSLATE_MODES, 'all');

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

/** The languages a translation goes into: what the mode asks for, without `original`, the subtitles' own language. */
export const translateTargets = (mode: TranslateMode, langs: string[], original: string | null): string[] =>
  // `zh-Hans` is Chinese too: a translation's code may carry a script, the speech language's never does.
  (mode === 'all' ? TRANSLATE_LANGS : mode === 'pick' ? langs : []).filter((code) => code.split('-')[0] !== original);

// Shown or hidden; the runs are recorded either way. The stored words stay `on`/`off`, so a saved choice still reads.
export const HISTORY_MODES = ['on', 'off'] as const;
export const HISTORY_MODE_KEY = 'history.mode';

// Whether a run's texts stay on disk (archive.ts), and with it how long the history is: a kept text goes with its
// entry, so everything on disk is on the list. `off` keeps nothing new and leaves what is there alone.
export const KEEP_MODES = ['off', '100', 'all'] as const;
export type KeepMode = (typeof KEEP_MODES)[number];
export const KEEP_KEY = 'transcripts.keep';
const HISTORY_SIZE = 100; // unless everything is kept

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
      .filter((files) => files.length > 0 && files.every((file) => isSelectedFile(file) && kindOf(file.name) !== null));
  } catch {
    return [];
  }
};

/** The run on top of the history, once: the same files again move their entry up instead of adding a row. */
export const withRecent = (history: HistoryEntry[], files: SelectedFile[], keep: KeepMode): HistoryEntry[] =>
  [files, ...history.filter((entry) => entryKey(entry) !== entryKey(files))].slice(
    0,
    keep === 'all' ? undefined : HISTORY_SIZE,
  );

export const writeHistory = (entries: HistoryEntry[]): void => writeSetting(HISTORY_KEY, JSON.stringify(entries));
